#!/usr/bin/env python3
"""Weekly popularity refresh for kosher-latvia.

Rule: a product with at least 5 opens in the last 90 days gets
60% site usage (percentile) + 40% research score.
Everything else keeps the research score. Manually set values (popManual) are never touched.
"""
import json, os, pathlib, urllib.request

SITE = os.environ.get("SITE_URL", "https://kosher-latvia.pages.dev").rstrip("/")
ROOT = pathlib.Path(__file__).resolve().parent.parent


def main():
    req = urllib.request.Request(SITE + "/api/popularity", headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        usage = json.loads(r.read().decode("utf-8"))
    if not usage.get("ok"):
        print("usage endpoint unavailable:", usage)
        return 0

    p = ROOT / "data.js"
    raw = p.read_text(encoding="utf-8")
    data = json.loads(raw.split("=", 1)[1].rstrip().rstrip(";"))

    by_id = {u["id"]: u for u in usage.get("products", [])}
    changed = 0
    for prod in data.get("products", []):
        if "popResearch" not in prod:
            prod["popResearch"] = prod.get("popularity", 50)
        research = prod["popResearch"]
        if prod.get("popManual"):
            continue
        u = by_id.get(prod["id"])
        new = round(0.6 * u["usagePct"] + 0.4 * research) if u and u.get("opens", 0) >= usage.get("minOpens", 5) else research
        new = max(1, min(100, new))
        if new != prod.get("popularity"):
            prod["popularity"] = new
            changed += 1

    data["popMeta"] = {
        "updatedAt": usage["range"]["to"],
        "changed": changed,
        "rule": "60% usage percentile + 40% research, min 5 opens in 90 days, manual values kept",
    }
    p.write_text("window.KOSHER_DATA = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";", encoding="utf-8")
    print(f"popularity updated: {changed} products changed, {len(by_id)} products with enough usage")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
