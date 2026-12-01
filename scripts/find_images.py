#!/usr/bin/env python3
import base64
import io
import json
import os
import pathlib
import time
import urllib.parse
import urllib.request
from PIL import Image, ImageFilter, ImageOps, ImageStat

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA_FILE = ROOT / "data.js"
IMG_DIR = ROOT / "img" / "p"
SERPER_KEY = os.environ.get("SERPER_API_KEY", "").strip()
GEMINI_KEY = os.environ.get("GEMINI_API_KEY", "").strip()
LIMIT = int(os.environ.get("MAX_IMAGES", "10"))
CLEAR_IDS_RAW = os.environ.get("CLEAR_IDS", "").strip()

BLOCKED_DOMAINS = (
    "shutterstock", "istockphoto", "alamy", "dreamstime",
    "123rf", "depositphotos", "vecteezy", "freepik",
    "facebook.com", "fbcdn.net", "instagram.com", "youtube.com", "tiktok.com"
)


def search_images(query: str) -> list[str]:
    url = "https://google.serper.dev/images"
    payload = json.dumps({"q": query, "num": 8}).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={
            "X-API-KEY": SERPER_KEY,
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    urls = []
    for item in data.get("images", []):
        img_url = item.get("imageUrl", "")
        if not img_url.startswith("http"):
            continue
        if any(bad in img_url.lower() for bad in BLOCKED_DOMAINS):
            continue
        urls.append(img_url)
    return urls


def evaluate_image(img_url: str):
    req = urllib.request.Request(
        img_url,
        headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"},
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        raw = resp.read()

    if len(raw) < 8000:
        return None

    img = Image.open(io.BytesIO(raw))
    w, h = img.size
    if w < 300 or h < 300:
        return None

    if img.mode in ("RGBA", "LA", "P"):
        bg = Image.new("RGBA", img.size, (255, 255, 255, 255))
        img_rgba = img.convert("RGBA")
        bg.paste(img_rgba, mask=img_rgba.split()[3])
        img = bg.convert("RGB")
    else:
        img = img.convert("RGB")

    edges = img.convert("L").filter(ImageFilter.FIND_EDGES)
    sharpness = ImageStat.Stat(edges).mean[0]
    if sharpness < 4.0:
        return None

    corners = [
        img.crop((0, 0, 12, 12)),
        img.crop((w - 12, 0, w, 12)),
        img.crop((0, h - 12, 12, h)),
        img.crop((w - 12, h - 12, w, h)),
    ]
    white_corners = 0
    for c in corners:
        r_m, g_m, b_m = ImageStat.Stat(c).mean
        if r_m >= 235 and g_m >= 235 and b_m >= 235:
            white_corners += 1

    has_white_bg = white_corners >= 3
    return (has_white_bg, min(w, h), img)


def gemini_verify(img: Image.Image, brand: str, he_name: str, en_name: str, details: str) -> bool:
    if not GEMINI_KEY:
        return False

    buf = io.BytesIO()
    preview = ImageOps.contain(img, (512, 512), Image.Resampling.LANCZOS)
    preview.save(buf, format="JPEG", quality=85)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")

    prompt = (
        "You are a strict kosher product photo verifier for a kosher food website.\n"
        f"Target product:\n"
        f"- Brand: {brand or 'Not specified'}\n"
        f"- Hebrew name: {he_name}\n"
        f"- English name: {en_name}\n"
        f"- Details: {details}\n\n"
        "Look carefully at this image. Reply YES ONLY if ALL of the following are true:\n"
        "1. It shows THIS EXACT product (for example: if target is Kippot/yarmulke, a pomegranate fruit is NO; if target is Makabi cheese triangles, another brand or wrong cheese is NO).\n"
        "2. If a brand is specified, the product matches that brand (never a different brand).\n"
        "3. It looks kosher and appropriate for a kosher store (NEVER non-kosher meat/seafood, non-kosher ramen, or unrelated items).\n"
        "4. It is a clear, real product photo (not a logo-only banner or blurry image).\n\n"
        "If you have ANY doubt, reply NO. Reply with ONE word only: YES or NO."
    )

    body = json.dumps({
        "contents": [{
            "parts": [
                {"text": prompt},
                {"inline_data": {"mime_type": "image/jpeg", "data": b64}},
            ]
        }],
        "generationConfig": {"temperature": 0.0, "maxOutputTokens": 5},
    }).encode("utf-8")

    for model in ("gemini-3.5-flash-lite", "gemini-3.8-flash"):
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        req = urllib.request.Request(
            url,
            data=body,
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": GEMINI_KEY,
            },
            method="POST",
        )
        try:
            time.sleep(1.5)
            with urllib.request.urlopen(req, timeout=25) as resp:
                res = json.loads(resp.read().decode("utf-8"))
            text = (
                res.get("candidates", [{}])[0]
                .get("content", {})
                .get("parts", [{}])[0]
                .get("text", "")
                .strip()
                .upper()
            )
            return text.startswith("YES")
        except Exception as e:
            print(f"Gemini ({model}) error: {e}")
            time.sleep(2)
    return False


def save_clean_400(img: Image.Image, out_path: pathlib.Path) -> None:
    fitted = ImageOps.contain(img, (380, 380), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (400, 400), (255, 255, 255))
    offset = ((400 - fitted.width) // 2, (400 - fitted.height) // 2)
    canvas.paste(fitted, offset)
    canvas.save(out_path, format="JPEG", quality=92, subsampling=0)


def main() -> int:
    if not SERPER_KEY:
        print("Missing SERPER_API_KEY")
        return 1
    if not GEMINI_KEY:
        print("Missing GEMINI_API_KEY")
        return 1

    IMG_DIR.mkdir(parents=True, exist_ok=True)
    raw = DATA_FILE.read_text(encoding="utf-8")
    data = json.loads(raw.split("=", 1)[1].rstrip().rstrip(";"))
    changed = False

    if CLEAR_IDS_RAW:
        to_clear = {x.strip() for x in CLEAR_IDS_RAW.replace(",", " ").split() if x.strip()}
        for prod in data.get("products", []):
            if prod.get("id") in to_clear:
                prod["img"] = ""
                prod.pop("imgSrc", None)
                prod["imgIllustrative"] = False
                old_file = IMG_DIR / f"{prod['id']}.jpg"
                if old_file.exists():
                    old_file.unlink()
                print(f"[{prod['id']}] cleared wrong image")
                changed = True

    updated = 0
    for prod in data.get("products", []):
        if updated >= LIMIT:
            break
        if prod.get("archivedAt"):
            continue
        if prod.get("img"):
            continue

        brand = (prod.get("brand") or "").strip()
        en_name = ((prod.get("en") or {}).get("name") or "").strip()
        he_name = ((prod.get("he") or {}).get("name") or "").strip()
        details = ((prod.get("he") or {}).get("details") or "").strip()

        if not he_name or he_name == "מוצר חדש":
            continue

        queries = []
        if brand and he_name:
            queries.append(f"{brand} {he_name} כשר")
        if brand and en_name:
            queries.append(f"{brand} {en_name} kosher")
        if not brand and he_name:
            queries.append(f"{he_name} כשר")

        pid = prod["id"]
        out_path = IMG_DIR / f"{pid}.jpg"

        chosen = None
        for q in queries:
            try:
                candidates = search_images(q)
            except Exception as e:
                print(f"[{pid}] search error for '{q}': {e}")
                continue

            valid_imgs = []
            for img_url in candidates:
                try:
                    res = evaluate_image(img_url)
                    if res:
                        valid_imgs.append((res[0], res[1], res[2], img_url))
                except Exception:
                    continue

            # בדיקה קודם של תמונות עם רקע לבן
            valid_imgs.sort(key=lambda x: (x[0], x[1]), reverse=True)
            for has_white_bg, res_score, img, img_url in valid_imgs[:4]:
                if gemini_verify(img, brand, he_name, en_name, details):
                    chosen = (has_white_bg, img, img_url)
                    break
            if chosen:
                break

        if chosen:
            has_white_bg, best_img, saved_url = chosen
            save_clean_400(best_img, out_path)
            domain = urllib.parse.urlparse(saved_url).netloc.removeprefix("www.")
            prod["img"] = f"img/p/{pid}.jpg"
            prod["imgSrc"] = domain
            prod["imgIllustrative"] = False
            updated += 1
            changed = True
            print(f"[{pid}] verified & saved from {domain} (white_bg={has_white_bg})")
        else:
            print(f"[{pid}] skipped (no verified kosher image found)")

    if changed:
        DATA_FILE.write_text(
            "window.KOSHER_DATA = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";",
            encoding="utf-8",
        )
        print(f"Done. Updated {updated} products.")
    else:
        print("No changes made.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
