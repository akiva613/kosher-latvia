#!/usr/bin/env python3
import io
import json
import os
import pathlib
import urllib.parse
import urllib.request
from PIL import Image, ImageFilter, ImageOps, ImageStat

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA_FILE = ROOT / "data.js"
IMG_DIR = ROOT / "img" / "p"
API_KEY = os.environ.get("SERPER_API_KEY", "").strip()
LIMIT = int(os.environ.get("MAX_IMAGES", "10"))

BLOCKED_DOMAINS = (
    "shutterstock", "istockphoto", "alamy", "dreamstime",
    "123rf", "depositphotos", "vecteezy", "freepik",
    "facebook.com", "fbcdn.net", "instagram.com", "youtube.com", "tiktok.com"
)


def search_images(query: str) -> list[str]:
    url = "https://google.serper.dev/images"
    payload = json.dumps({"q": query, "num": 10}).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={
            "X-API-KEY": API_KEY,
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

    # בדיקת חדות בסיסית כדי לסנן תמונות מטושטשות או ריקות
    edges = img.convert("L").filter(ImageFilter.FIND_EDGES)
    sharpness = ImageStat.Stat(edges).mean[0]
    if sharpness < 4.0:
        return None

    # בדיקה האם הרקע בפינות התמונה לבן ונקי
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
    resolution_score = min(w, h)
    return (has_white_bg, resolution_score, img)


def save_clean_400(img: Image.Image, out_path: pathlib.Path) -> None:
    fitted = ImageOps.contain(img, (380, 380), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (400, 400), (255, 255, 255))
    offset = ((400 - fitted.width) // 2, (400 - fitted.height) // 2)
    canvas.paste(fitted, offset)
    canvas.save(out_path, format="JPEG", quality=92, subsampling=0)


def main() -> int:
    if not API_KEY:
        print("Missing SERPER_API_KEY")
        return 1

    IMG_DIR.mkdir(parents=True, exist_ok=True)
    raw = DATA_FILE.read_text(encoding="utf-8")
    data = json.loads(raw.split("=", 1)[1].rstrip().rstrip(";"))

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

        if not he_name or he_name == "מוצר חדש":
            continue

        queries = []
        if brand and en_name:
            queries.append(f"{brand} {en_name} product")
        if brand and he_name:
            queries.append(f"{brand} {he_name}")
        if not queries and en_name:
            queries.append(f"{en_name} product")
        if not queries:
            queries.append(he_name)

        pid = prod["id"]
        out_path = IMG_DIR / f"{pid}.jpg"

        best = None  # (has_white_bg, resolution_score, img, url)
        for q in queries:
            try:
                candidates = search_images(q)
            except Exception as e:
                print(f"[{pid}] search error for '{q}': {e}")
                continue
            for img_url in candidates:
                try:
                    res = evaluate_image(img_url)
                    if not res:
                        continue
                    has_white_bg, res_score, img = res
                    if best is None or (has_white_bg, res_score) > (best[0], best[1]):
                        best = (has_white_bg, res_score, img, img_url)
                    if has_white_bg and res_score >= 400:
                        break
                except Exception:
                    continue
            if best and best[0]:
                break

        if best:
            _, _, best_img, saved_url = best
            save_clean_400(best_img, out_path)
            domain = urllib.parse.urlparse(saved_url).netloc.removeprefix("www.")
            prod["img"] = f"img/p/{pid}.jpg"
            prod["imgSrc"] = domain
            prod["imgIllustrative"] = False
            updated += 1
            print(f"[{pid}] saved crisp image from {domain} (white_bg={best[0]})")
        else:
            print(f"[{pid}] no clear image found")

    if updated > 0:
        DATA_FILE.write_text(
            "window.KOSHER_DATA = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";",
            encoding="utf-8",
        )
        print(f"Done. Updated {updated} products.")
    else:
        print("No products updated.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
