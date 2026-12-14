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
REPORT_FILE = ROOT / "store_report.md"

PROMO_EMAIL = os.environ.get("PROMO_EMAIL", "").strip()
PROMO_PASSWORD = os.environ.get("PROMO_PASSWORD", "").strip()
MAX_PRODUCTS = int(os.environ.get("MAX_PRODUCTS", "0"))  # 0 = check all

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    "Accept-Language": "lv,en;q=0.9",
}

GENERAL_STORES = {
    "Rimi": "https://www.rimi.lv/e-veikals/lv/meklesana?query={q}",
    "Maxima": "https://www.barbora.lv/meklet?q={q}",
    "Gemoss": "https://gemoss.lv/catalogsearch/result/?q={q}",
}

ALCOHOL_STORES = {
    "Alkoutlet": "https://alkoutlet.lv/catalogsearch/result/?q={q}",
    "Spirits & Wine": "https://www.spiritsandwine.lv/lv/meklet?q={q}",
    "Vynoteka": "https://vynoteka.lv/lv/search?q={q}",
    "SuperAlko": "https://www.superalko.lv/catalogsearch/result/?q={q}",
}

NO_RESULTS_MARKERS = (
    "nekas netika atrasts",
    "nav atrasts",
    "nothing found",
    "no results",
    "0 rezultāt",
    "jūsu meklēšanai neatbilst",
    "neizdevās atrast",
    "nav produktu",
)


def fetch_html(url: str) -> str:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=15) as resp:
        return resp.read().decode("utf-8", errors="ignore").lower()


def normalize_tokens(text: str) -> list[str]:
    clean = re.sub(r"[^\w\s]", " ", text.lower())
    return [t for t in clean.split() if len(t) >= 2]


def brand_found_in_html(html: str, brand: str, en_name: str) -> bool:
    if any(m in html for m in NO_RESULTS_MARKERS):
        return False
    brand_tokens = normalize_tokens(brand)
    if brand_tokens:
        pattern = r"\b" + r"\W+".join(re.escape(t) for t in brand_tokens) + r"\b"
        matches = re.findall(pattern, html)
        # אם המותג הוא מילה אחת, צריך שיופיע לפחות פעמיים (לא רק בתיבת החיפוש)
        if len(brand_tokens) == 1:
            return len(matches) >= 2
        return len(matches) >= 1
    name_tokens = normalize_tokens(en_name)
    return bool(name_tokens) and all(t in html for t in name_tokens)


def check_store_http(url_tpl: str, brand: str, en_name: str):
    query = f"{brand} {en_name}".strip() if brand else en_name
    url = url_tpl.format(q=urllib.parse.quote(query))
    try:
        html = fetch_html(url)
    except Exception:
        return None
    return brand_found_in_html(html, brand, en_name)


def check_promo_playwright(products_to_check: list[dict]) -> tuple[str, dict]:
    if not PROMO_EMAIL or not PROMO_PASSWORD:
        return ("לא הוגדרו פרטי התחברות לפרומו (PROMO_EMAIL / PROMO_PASSWORD).", {})

    results = {}
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        return ("חסרה ספריית דפדפן לבדיקת פרומו.", {})

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(user_agent=HEADERS["User-Agent"], locale="lv-LV")
            page = context.new_page()
            page.goto("https://epromo.lv/lv/login", timeout=30000)
            page.wait_for_timeout(3000)

            content = page.content().lower()
            if "cloudflare" in content or "cf-turnstile" in content or "just a moment" in content:
                browser.close()
                return ("אתר פרומו חסם את הכניסה האוטומטית בהגנת אבטחה (Cloudflare).", {})

            email_input = page.locator("input[type='email'], input[name*='email'], input[name*='login']").first
            pass_input = page.locator("input[type='password']").first
            if email_input.count() == 0 or pass_input.count() == 0:
                browser.close()
                return ("לא נמצא טופס התחברות אוטומטי בדף של פרומו.", {})

            email_input.fill(PROMO_EMAIL)
            pass_input.fill(PROMO_PASSWORD)
            page.locator("button[type='submit']").first.click()
            page.wait_for_timeout(4000)

            if "login" in page.url.lower():
                browser.close()
                return ("ההתחברות לחשבון פרומו נכשלה (בדוק מייל/סיסמה או אימות נוסף).", {})

            for prod in products_to_check:
                brand = (prod.get("brand") or "").strip()
                en_name = ((prod.get("en") or {}).get("name") or "").strip()
                q = f"{brand} {en_name}".strip()
                page.goto(f"https://epromo.lv/lv/search?q={urllib.parse.quote(q)}", timeout=20000)
                page.wait_for_timeout(1500)
                html = page.content().lower()
                results[prod["id"]] = brand_found_in_html(html, brand, en_name)

            browser.close()
            return ("החיבור לפרומו הצליח ונבדק מלאי.", results)
    except Exception as e:
        return (f"שגיאה בבדיקת פרומו: {e}", {})


def main() -> int:
    raw = DATA_FILE.read_text(encoding="utf-8")
    data = json.loads(raw.split("=", 1)[1].rstrip().rstrip(";"))

    candidates = []
    for prod in data.get("products", []):
        if prod.get("archivedAt"):
            continue
        if prod.get("cat") == "kosherstore":
            continue
        brand = (prod.get("brand") or "").strip()
        if not brand:
            continue
        candidates.append(prod)

    if MAX_PRODUCTS > 0:
        candidates = candidates[:MAX_PRODUCTS]

    promo_status, promo_results = check_promo_playwright(candidates)

    added_lines = []
    missing_lines = []
    changed_count = 0

    for prod in candidates:
        pid = prod["id"]
        brand = (prod.get("brand") or "").strip()
        he_name = ((prod.get("he") or {}).get("name") or "").strip()
        en_name = ((prod.get("en") or {}).get("name") or "").strip()

        stores_to_check = dict(GENERAL_STORES)
        if prod.get("cat") == "alcohol":
            stores_to_check.update(ALCOHOL_STORES)

        current_stores = list(prod.get("stores") or [])
        current_lower = {s.lower(): s for s in current_stores}

        found_new = []
        not_found_existing = []

        for store_name, url_tpl in stores_to_check.items():
            time.sleep(0.4)
            res = check_store_http(url_tpl, brand, en_name)
            if res is True and store_name.lower() not in current_lower:
                current_stores.append(store_name)
                found_new.append(store_name)
            elif res is False and store_name.lower() in current_lower:
                not_found_existing.append(current_lower[store_name.lower()])

        if pid in promo_results:
            if promo_results[pid] and "promo" not in current_lower:
                current_stores.append("Promo")
                found_new.append("Promo")
            elif not promo_results[pid] and "promo" in current_lower:
                not_found_existing.append(current_lower["promo"])

        if found_new:
            prod["stores"] = current_stores
            changed_count += 1
            added_lines.append(f"- **{he_name} ({brand})** `[{pid}]`: נמצא גם ב- **{', '.join(found_new)}**")

        if not_found_existing:
            missing_lines.append(f"- **{he_name} ({brand})** `[{pid}]`: לא הופיע החודש באתר של **{', '.join(not_found_existing)}** (ייתכן שאזל זמנית)")

    report_parts = [
        "# דו\"ח בדיקת חנויות חודשי",
        f"**סטטוס פרומו:** {promo_status}",
        f"**נבדקו:** {len(candidates)} מוצרים ממותגים.",
        "",
        "## מוצרים שנמצאו בחנויות חדשות (הוצעו לעדכון)",
    ]
    report_parts.extend(added_lines if added_lines else ["לא נמצאו חנויות חדשות."])
    report_parts.append("")
    report_parts.append("## מוצרים שלא הופיעו בחלק מהחנויות (לבדיקה לפני הסרה)")
    report_parts.extend(missing_lines if missing_lines else ["כל המוצרים הקיימים הופיעו כרגיל."])

    REPORT_FILE.write_text("\n".join(report_parts), encoding="utf-8")

    if changed_count > 0:
        DATA_FILE.write_text(
            "window.KOSHER_DATA = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";",
            encoding="utf-8",
        )
    print(f"Done. Checked {len(candidates)} products, {changed_count} proposed additions.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
