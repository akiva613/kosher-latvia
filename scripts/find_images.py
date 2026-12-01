#!/usr/bin/env python3
import io
import json
import os
import pathlib
import urllib.parse
import urllib.request
from PIL import Image, ImageOps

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
    payload = json.dumps({"q": query, "num": 8}).encode("utf-8")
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


def download_and_save(img_url: str, out_path: pathlib.Path) -> bool:
    req = urllib.request.Request(
        img_url,
        headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"},
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        raw = resp.read()
    img = Image.open(io.BytesIO(raw))
    w, h = img.size
    if w < 180 or h < 180:
        return False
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
    canvas.save(out_path, format="JPEG", quality=88)
    return True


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
            queries.append(f"{brand} {en_name}")
        if brand and he_name:
            queries.append(f"{brand} {he_name}")
        if not queries and en_name:
            queries.append(en_name)
        if not queries:
            queries.append(he_name)

        pid = prod["id"]
        out_path = IMG_DIR / f"{pid}.jpg"
        saved_url = None

        for q in queries:
            try:
                candidates = search_images(q)
            except Exception as e:
                print(f"[{pid}] search error for '{q}': {e}")
                continue
            for img_url in candidates:
                try:
                    if download_and_save(img_url, out_path):
                        saved_url = img_url
                        break
                except Exception:
                    continue
            if saved_url:
                break

        if saved_url:
            domain = urllib.parse.urlparse(saved_url).netloc.removeprefix("www.")
            prod["img"] = f"img/p/{pid}.jpg"
            prod["imgSrc"] = domain
            prod["imgIllustrative"] = False
            updated += 1
            print(f"[{pid}] saved image from {domain}")
        else:
            print(f"[{pid}] no suitable image found")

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
