#!/usr/bin/env python3
import base64
import datetime
import io
import json
import os
import pathlib
import re
import time
import urllib.parse
import urllib.request
from PIL import Image, ImageOps

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA_FILE = ROOT / "data.js"
IMG_DIR = ROOT / "img" / "p"

BOT_TOKEN = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
ALLOWED_CHAT_ID = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
GEMINI_KEY = os.environ.get("GEMINI_API_KEY", "").strip()


def tg_api(method: str, params: dict | None = None) -> dict:
    url = f"https://api.telegram.org/bot{BOT_TOKEN}/{method}"
    data = json.dumps(params).encode("utf-8") if params else None
    headers = {"Content-Type": "application/json"} if params else {}
    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if data else "GET")
    with urllib.request.urlopen(req, timeout=25) as resp:
        return json.loads(resp.read().decode("utf-8"))


def tg_send(chat_id: str, text: str) -> None:
    try:
        tg_api("sendMessage", {"chat_id": chat_id, "text": text})
    except Exception as e:
        print(f"Telegram send error: {e}")


def download_tg_photo(file_id: str) -> bytes | None:
    info = tg_api("getFile", {"file_id": file_id})
    file_path = (info.get("result") or {}).get("file_path")
    if not file_path:
        return None
    url = f"https://api.telegram.org/file/bot{BOT_TOKEN}/{file_path}"
    with urllib.request.urlopen(url, timeout=25) as resp:
        return resp.read()


def download_url_bytes(img_url: str) -> bytes | None:
    req = urllib.request.Request(img_url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return resp.read()


def save_image_400(raw_bytes: bytes, out_path: pathlib.Path) -> bool:
    img = Image.open(io.BytesIO(raw_bytes))
    if img.mode in ("RGBA", "LA", "P"):
        bg = Image.new("RGBA", img.size, (255, 255, 255, 255))
        img_rgba = img.convert("RGBA")
        bg.paste(img_rgba, mask=img_rgba.split()[3])
        img = bg.convert("RGB")
    else:
        img = img.convert("RGB")
    fitted = ImageOps.contain(img, (380, 380), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (400, 400), (255, 255, 255))
    offset = ((400 - fitted.width) // 2, (400 - fitted.height) // 2)
    canvas.paste(fitted, offset)
    canvas.save(out_path, format="JPEG", quality=92, subsampling=0)
    return True


def next_product_id(products: list[dict]) -> str:
    max_num = 700
    for p in products:
        m = re.match(r"^p(\d+)$", str(p.get("id", "")))
        if m:
            max_num = max(max_num, int(m.group(1)))
    return f"p{max_num + 1}"


def ask_gemini_product(user_text: str, photo_bytes: bytes | None, data: dict) -> dict | None:
    cats = [c["id"] for c in data.get("categories", [])]
    syms = [s["key"] for s in data.get("symDefs", [])]
    stores = [s["name"] for s in data.get("stores", [])]

    prompt = (
        "אתה עוזר עדכון מוצרים לאתר כשרות בלטביה (data.js).\n"
        f"הודעת המנהל בטלגרם: {user_text}\n\n"
        f"קטגוריות אפשריות (cat): {', '.join(cats)}\n"
        f"סמלי כשרות אפשריים (symbols): {', '.join(syms)}\n"
        f"שמות חנויות קיימים (stores): {', '.join(stores)}\n\n"
        "החזר אובייקט JSON תקין בלבד (בלי טקסט מסביב!) במבנה הבא:\n"
        "{\n"
        '  "action": "add",\n'
        '  "target_id": "",\n'
        '  "image_url": "",\n'
        '  "product": {\n'
        '    "cat": "sweets",\n'
        '    "brand": "שם המותג באנגלית",\n'
        '    "symbols": [],\n'
        '    "notMehadrin": false,\n'
        '    "outOfStock": false,\n'
        '    "natural": false,\n'
        '    "stores": [],\n'
        '    "condApply": false,\n'
        '    "he": {"name": "שם קצר בעברית", "details": "פרטים בעברית"},\n'
        '    "en": {"name": "Short name", "details": "Details in English"},\n'
        '    "ru": {"name": "Короткое название", "details": "Детали на русском"},\n'
        '    "searchKeywords": ["מילת חיפוש עברית", "english keyword", "русское слово"]\n'
        "  },\n"
        '  "reply_he": "הודעת אישור קצרה בעברית למשתמש"\n'
        "}\n\n"
        "כללים:\n"
        "1. אם המשתמש ביקש לעדכן מוצר קיים וציין מזהה (כמו p728), שים action='update' ו-target_id='p728'.\n"
        "2. אם הכשרות תלויה במדינת ייצור, אותיות/חותמת, קוד מפעל או טעם מסוים – חובה לשים condApply=true, וגם להוסיף שדה card קצר בתוך he, en, ru.\n"
        "3. אם המשתמש שלח קישור לתמונה בהודעה, חלץ אותו ל-image_url.\n"
        "4. אם צורפה תמונה להודעה, קרא ממנה את שם המוצר, המותג, המשקל וסמל הכשרות אם רואים."
    )

    parts = [{"text": prompt}]
    if photo_bytes:
        b64 = base64.b64encode(photo_bytes).decode("ascii")
        parts.append({"inline_data": {"mime_type": "image/jpeg", "data": b64}})

    body = json.dumps({
        "contents": [{"parts": parts}],
        "generationConfig": {"temperature": 0.1, "maxOutputTokens": 2000},
    }).encode("utf-8")

    for model in ("gemini-3.5-flash-lite", "gemini-3.8-flash"):
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        req = urllib.request.Request(
            url,
            data=body,
            headers={"Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                res = json.loads(resp.read().decode("utf-8"))
            raw_txt = (
                res.get("candidates", [{}])[0]
                .get("content", {})
                .get("parts", [{}])[0]
                .get("text", "")
                .strip()
            )
            raw_txt = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_txt, flags=re.MULTILINE).strip()
            return json.loads(raw_txt)
        except Exception as e:
            print(f"Gemini ({model}) error: {e}")
            time.sleep(2)
    return None


def main() -> int:
    if not BOT_TOKEN or not ALLOWED_CHAT_ID or not GEMINI_KEY:
        print("Missing TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, or GEMINI_API_KEY")
        return 0

    updates_resp = tg_api("getUpdates")
    updates = updates_resp.get("result", [])
    if not updates:
        print("No new Telegram messages.")
        return 0

    IMG_DIR.mkdir(parents=True, exist_ok=True)
    raw = DATA_FILE.read_text(encoding="utf-8")
    data = json.loads(raw.split("=", 1)[1].rstrip().rstrip(";"))
    products = data.get("products", [])

    changed = False
    max_update_id = 0

    for upd in updates:
        max_update_id = max(max_update_id, upd.get("update_id", 0))
        msg = upd.get("message") or upd.get("edited_message")
        if not msg:
            continue

        sender_id = str((msg.get("from") or {}).get("id", ""))
        chat_id = str((msg.get("chat") or {}).get("id", ""))
        if sender_id != ALLOWED_CHAT_ID:
            print(f"Ignored unauthorized sender: {sender_id}")
            continue

        text = (msg.get("text") or msg.get("caption") or "").strip()
        photos = msg.get("photo") or []
        if not text and not photos:
            continue

        if text.startswith("/start"):
            tg_send(chat_id, "שלום! אני מחובר לאתר הכשרות. שלח לי שם מוצר (ואם תרצה גם תמונה או קישור) ואעדכן את האתר.")
            continue

        photo_bytes = None
        if photos:
            try:
                photo_bytes = download_tg_photo(photos[-1]["file_id"])
            except Exception as e:
                print(f"Photo download error: {e}")

        parsed = ask_gemini_product(text or "הוסף את המוצר שבתמונה", photo_bytes, data)
        if not parsed or not parsed.get("product"):
            tg_send(chat_id, "לא הצלחתי להבין את פרטי המוצר מההודעה. נסה לכתוב בצורה ברורה יותר.")
            continue

        prod_obj = parsed["product"]
        action = parsed.get("action", "add")
        target_id = parsed.get("target_id", "").strip()
        image_url = parsed.get("image_url", "").strip()

        saved_pid = None
        if action == "update" and target_id:
            for existing in products:
                if existing.get("id") == target_id:
                    for k, v in prod_obj.items():
                        if v is not None and v != "":
                            existing[k] = v
                    saved_pid = target_id
                    break

        if not saved_pid:
            saved_pid = next_product_id(products)
            prod_obj["id"] = saved_pid
            prod_obj.setdefault("img", "")
            prod_obj.setdefault("img2", "")
            prod_obj.setdefault("imgIllustrative", False)
            prod_obj.setdefault("review", [])
            products.insert(0, prod_obj)

        img_bytes_to_save = photo_bytes
        img_src = "telegram"
        if not img_bytes_to_save and image_url.startswith("http"):
            try:
                img_bytes_to_save = download_url_bytes(image_url)
                img_src = urllib.parse.urlparse(image_url).netloc.removeprefix("www.")
            except Exception:
                img_bytes_to_save = None

        if img_bytes_to_save:
            try:
                out_path = IMG_DIR / f"{saved_pid}.jpg"
                save_image_400(img_bytes_to_save, out_path)
                for p in products:
                    if p.get("id") == saved_pid:
                        p["img"] = f"img/p/{saved_pid}.jpg"
                        p["imgSrc"] = img_src
                        p["imgIllustrative"] = False
                        break
            except Exception as e:
                print(f"Image save error: {e}")

        data["updated"] = datetime.date.today().isoformat()
        changed = True
        reply = parsed.get("reply_he") or f"המוצר נשמר באתר בהצלחה [{saved_pid}]!"
        tg_send(chat_id, f"✅ {reply}\nמזהה מוצר: {saved_pid}\nהאתר יתעדכן תוך כדקה.")

    if changed:
        DATA_FILE.write_text(
            "window.KOSHER_DATA = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";",
            encoding="utf-8",
        )

    if max_update_id > 0:
        tg_api("getUpdates", {"offset": max_update_id + 1})

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
