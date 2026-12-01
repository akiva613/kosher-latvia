#!/usr/bin/env python3
import json
import os
import pathlib
import re
import time
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA_FILE = ROOT / "data.js"
REPORT_FILE = ROOT / "kashrut_report.md"
GEMINI_KEY = os.environ.get("GEMINI_API_KEY", "").strip()

AGENCIES = [
    ("KLBD (לונדון)", "https://kosher.org.uk/kosher-news/"),
    ("Manchester Beth Din (בד\"ץ מנצ'סטר)", "https://www.mbd.org.uk/news-and-alerts"),
    ("OU (או-יו)", "https://oukosher.org/kosher-alerts/"),
    ("OK (או-קיי)", "https://www.ok.org/kosher-alerts/"),
]


def fetch_agency_texts() -> tuple[dict[str, str], list[str]]:
    texts = {}
    errors = []
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            locale="en-GB",
        )
        page = context.new_page()
        for name, url in AGENCIES:
            try:
                page.goto(url, timeout=35000, wait_until="domcontentloaded")
                page.wait_for_timeout(4000)
                body_text = page.inner_text("body")
                cleaned = re.sub(r"\n{3,}", "\n\n", body_text).strip()
                texts[name] = cleaned[:12000]
            except Exception as e:
                errors.append(f"- **{name}**: שגיאה בטעינה ({e})")
        browser.close()
    return texts, errors


def find_brand_matches(products: list[dict], agency_texts: dict[str, str]) -> list[str]:
    matches = []
    seen = set()
    for prod in products:
        if prod.get("archivedAt"):
            continue
        brand = (prod.get("brand") or "").strip()
        if not brand or len(brand) < 3:
            continue
        he_name = ((prod.get("he") or {}).get("name") or "").strip()
        symbols = ", ".join(prod.get("symbols") or []) or "ללא סמל רשום"
        pattern = r"\b" + re.escape(brand.lower()) + r"\b"
        hit_agencies = []
        for agency_name, text in agency_texts.items():
            if re.search(pattern, text.lower()):
                hit_agencies.append(agency_name)
        if hit_agencies:
            key = (brand.lower(), tuple(hit_agencies))
            if key not in seen:
                seen.add(key)
                matches.append(
                    f"- מותג: {brand} | מוצר: {he_name} [{prod['id']}] | כשרות באתר: {symbols} | הוזכר אצל: {', '.join(hit_agencies)}"
                )
    return matches


def summarize_with_gemini(agency_texts: dict[str, str], brand_matches: list[str]) -> str:
    if not GEMINI_KEY:
        return "חסר מפתח GEMINI_API_KEY לסיכום בעברית."

    agencies_block = ""
    for name, txt in agency_texts.items():
        agencies_block += f"\n\n=== {name} ===\n{txt}\n"

    matches_block = "\n".join(brand_matches) if brand_matches else "לא נמצאה התאמת מותג אוטומטית."

    prompt = (
        "אתה עוזר מחקר כשרות עבור אתר כשרות בלטביה.\n"
        "להלן הטקסטים העדכניים שנמשכו היום מעמודי ההתראות והעדכונים של 4 סוכנויות כשרות (KLBD, בד\"ץ מנצ'סטר, OU, OK),\n"
        "וכן רשימת מוצרים ומותגים מהאתר שהופיעו בטקסטים האלה.\n\n"
        "אנא כתוב דו\"ח מסודר וברור בעברית (מימין לשמאל) המחולק ל-2 חלקים:\n"
        "1. **התראות ועדכונים שנוגעים ישירות למוצרים באתר שלנו**: בדוק את המוצרים שברשימת ההתאמות למטה. ציין רק התראות רלוונטיות אמיתיות (הסרת כשרות, שינוי מחלבי לפרווה או להפך, בעיית רכיבים/ארץ ייצור, או מוצר חדש של אותו מותג). אם ההתאמה היא מקרית ואינה קשורה למוצר שבאתר – התעלם ממנה.\n"
        "2. **תקציר עדכוני הכשרות האחרונים מכל סוכנות**: סכם בנקודות קצרות וברורות בעברית את העדכונים וההתראות החשובים ביותר שמופיעים בכל אחת מ-4 הסוכנויות (ציין תאריך אם מופיע).\n\n"
        "אל תמציא שום מידע שאינו מופיע בטקסטים.\n\n"
        f"התאמות מותגים מהאתר:\n{matches_block}\n\n"
        f"הטקסטים מהסוכנויות:{agencies_block}"
    )

    body = json.dumps({
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.1, "maxOutputTokens": 2500},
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
    return "לא ניתן היה ליצור סיכום אוטומטי מ-Gemini הפעם."


def main() -> int:
    raw = DATA_FILE.read_text(encoding="utf-8")
    data = json.loads(raw.split("=", 1)[1].rstrip().rstrip(";"))
    products = data.get("products", [])

    agency_texts, errors = fetch_agency_texts()
    brand_matches = find_brand_matches(products, agency_texts)
    summary = summarize_with_gemini(agency_texts, brand_matches)

    lines = [
        "# דו\"ח עדכוני כשרות רבעוני",
        f"**סוכנויות שנסרקו בהצלחה:** {len(agency_texts)} מתוך {len(AGENCIES)}",
        "",
        summary,
    ]
    if errors:
        lines.extend(["", "## תקלות טכניות בסריקה"] + errors)

    REPORT_FILE.write_text("\n".join(lines), encoding="utf-8")
    print("Kashrut report generated.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
