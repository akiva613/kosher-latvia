#!/usr/bin/env python3
import json
import os
import pathlib
import re
import time
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA_FILE = ROOT / "data.js"
REPORT_FILE = ROOT / "kashrut_report.md"
GEMINI_KEY = os.environ.get("GEMINI_API_KEY", "").strip()

ALERTS_PAGES = [
    ("KLBD (לונדון)", "https://kosher.org.uk/kosher-news/"),
    ("Manchester Beth Din (בד\"ץ מנצ'סטר)", "https://www.mbd.org.uk/news-and-alerts"),
    ("OU (או-יו)", "https://oukosher.org/kosher-alerts/"),
    ("OK (או-קיי)", "https://www.ok.org/kosher-alerts/"),
]

# מיפוי סמלים באתר לסוכנויות
def detect_agency(symbols: list[str]) -> list[str]:
    joined = " ".join(s.lower() for s in symbols)
    found = []
    if "ou" in joined:
        found.append("OU")
    if "ok" in joined:
        found.append("OK")
    if "klbd" in joined:
        found.append("KLBD")
    if "mk" in joined or "manchester" in joined:
        found.append("MK")
    return found


def check_product_in_agency(page, agency: str, brand: str, en_name: str) -> str:
    """מחזיר: 'found', 'not_found', או 'error'"""
    query = brand.strip()
    if not query:
        return "error"

    q_enc = urllib.parse.quote(query)
    if agency == "KLBD":
        url = f"https://isitkosher.uk/#{q_enc}"
    elif agency == "OU":
        url = f"https://oukosher.org/product-search/#?q={q_enc}"
    elif agency == "OK":
        url = f"https://www.ok.org/consumers/kosher-product-search/?s={q_enc}"
    elif agency == "MK":
        url = f"https://www.mbd.org.uk/kosher-product-search?q={q_enc}"
    else:
        return "error"

    try:
        page.goto(url, timeout=25000, wait_until="domcontentloaded")
        page.wait_for_timeout(3500)
        text = page.inner_text("body").lower()
        if "cloudflare" in text or "just a moment" in text or "access denied" in text:
            return "error"

        brand_tokens = [t for t in re.sub(r"[^\w\s]", " ", brand.lower()).split() if len(t) >= 2]
        if not brand_tokens:
            return "error"
        pattern = r"\b" + r"\W+".join(re.escape(t) for t in brand_tokens) + r"\b"
        hits = len(re.findall(pattern, text))

        # בודקים שהמותג מופיע בתוצאות מעבר לתיבת החיפוש עצמה
        if "no products found" in text or "no results" in text or "0 results" in text:
            return "not_found"
        return "found" if hits >= 2 else "not_found"
    except Exception:
        return "error"


def fetch_alerts_texts(page) -> tuple[dict[str, str], list[str]]:
    texts = {}
    errors = []
    for name, url in ALERTS_PAGES:
        try:
            page.goto(url, timeout=35000, wait_until="domcontentloaded")
            page.wait_for_timeout(4000)
            body_text = page.inner_text("body")
            cleaned = re.sub(r"\n{3,}", "\n\n", body_text).strip()
            texts[name] = cleaned[:12000]
        except Exception as e:
            errors.append(f"- **{name}**: שגיאה בטעינה ({e})")
    return texts, errors


def summarize_relevant_alerts(products: list[dict], agency_texts: dict[str, str]) -> str:
    if not GEMINI_KEY:
        return "חסר מפתח GEMINI_API_KEY לסיכום בעברית."

    product_list_lines = []
    for p in products:
        if p.get("archivedAt") or not p.get("brand"):
            continue
        he_name = ((p.get("he") or {}).get("name") or "").strip()
        syms = ", ".join(p.get("symbols") or [])
        product_list_lines.append(f"- {p['brand']} | {he_name} [{p['id']}] | כשרות: {syms}")

    agencies_block = ""
    for name, txt in agency_texts.items():
        agencies_block += f"\n\n=== {name} ===\n{txt}\n"

    prompt = (
        "אתה מומחה כשרות עבור אתר כשרות בריגה, לטביה.\n"
        "למטה יש רשימת המוצרים והמותגים שבאתר שלנו, ואחריה הטקסטים מעמודי ההתראות של 4 סוכנויות כשרות.\n\n"
        "כללים מחייבים לדו\"ח:\n"
        "1. **אל תסכם התראות כלליות שלא קשורות אלינו!** (למשל מסעדות בארה\"ב, מוצרים אמריקאיים מקומיים שלא ברשימה, או הודעות מנהלתיות).\n"
        "2. הצג **רק** התראות ועדכונים שנוגעים ישירות לאחד המותגים/המוצרים שברשימה שלנו למטה, או למותגים בינלאומיים מוכרים שנמכרים באירופה/לטביה.\n"
        "3. אם אין שום התראה שקשורה לאתר שלנו – כתוב משפט אחד בלבד: \"לא נמצאו התראות כשרות חדשות הקשורות למוצרי האתר.\"\n"
        "4. כתוב בעברית ברורה ומתומצתת (מימין לשמאל).\n\n"
        "רשימת המוצרים באתר שלנו:\n"
        + "\n".join(product_list_lines[:150])
        + "\n\nעמודי ההתראות של הסוכנויות:"
        + agencies_block
    )

    body = json.dumps({
        "contents": [{"parts": [{"text": prompt}]}],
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
            text = (
                res.get("candidates", [{}])[0]
                .get("content", {})
                .get("parts", [{}])[0]
                .get("text", "")
                .strip()
            )
            if text:
                return text
        except Exception as e:
            print(f"Gemini ({model}) error: {e}")
            time.sleep(2)
    return "לא ניתן היה ליצור סיכום התראות מ-Gemini."


def main() -> int:
    raw = DATA_FILE.read_text(encoding="utf-8")
    data = json.loads(raw.split("=", 1)[1].rstrip().rstrip(";"))
    products = data.get("products", [])

    from playwright.sync_api import sync_playwright

    verified_ok = []
    not_found_list = []
    blocked_list = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            locale="en-GB",
        )
        page = context.new_page()

        # שלב 1: בדיקת מוצרים מסומנים מול מאגר הסוכנות שלהם
        for prod in products:
            if prod.get("archivedAt"):
                continue
            brand = (prod.get("brand") or "").strip()
            if not brand:
                continue
            agencies = detect_agency(prod.get("symbols") or [])
            if not agencies:
                continue

            he_name = ((prod.get("he") or {}).get("name") or "").strip()
            en_name = ((prod.get("en") or {}).get("name") or "").strip()

            for ag in agencies:
                status = check_product_in_agency(page, ag, brand, en_name)
                label = f"**{he_name} ({brand})** `[{prod['id']}]` – כשרות: **{ag}**"
                if status == "found":
                    verified_ok.append(f"- {label}: נמצא במאגר הרשמי ✅")
                elif status == "not_found":
                    not_found_list.append(f"- {label}: **לא נמצא בחיפוש באתר הסוכנות (לבדיקה!)** ⚠️")
                else:
                    blocked_list.append(f"- {label}: האתר של {ag} חסם גישה אוטומטית")

        # שלב 2: סריקת התראות רלוונטיות בלבד
        agency_texts, alert_errors = fetch_alerts_texts(page)
        browser.close()

    alerts_summary = summarize_relevant_alerts(products, agency_texts)

    report = [
        "# דו\"ח בדיקת כשרות ממוקד",
        f"**מוצרים שאומתו במאגר הסוכנות:** {len(verified_ok)}",
        f"**מוצרים שלא נמצאו במאגר (דורשים בדיקה):** {len(not_found_list)}",
        "",
        "## 1. מוצרים שדורשים בדיקה (לא נמצאו בחיפוש באתר הסוכנות)",
    ]
    report.extend(not_found_list if not_found_list else ["כל המוצרים שנבדקו נמצאו במאגרי הסוכנויות."])
    report.append("")
    report.append("## 2. התראות ועדכונים שקשורים ישירות לאתר שלנו")
    report.append(alerts_summary)
    report.append("")
    report.append(f"## 3. מוצרים שאומתו בהצלחה ({len(verified_ok)})")
    report.extend(verified_ok[:40] if verified_ok else ["אין."])
    if blocked_list:
        report.extend(["", "## סוכנויות שחסמו בדיקה אוטומטית"] + blocked_list[:15])
    if alert_errors:
        report.extend(["", "## תקלות בטעינת עמודי התראות"] + alert_errors)

    REPORT_FILE.write_text("\n".join(report), encoding="utf-8")
    print(f"Done. Verified: {len(verified_ok)}, Not found: {len(not_found_list)}, Blocked: {len(blocked_list)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
