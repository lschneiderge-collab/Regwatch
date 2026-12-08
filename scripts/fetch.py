"""Collecte des flux réglementaires et des données de marché.

Exécuté par GitHub Actions. Écrit trois fichiers lus par l'app :
  docs/data/news.json     publications classées par zone et catégorie
  docs/data/markets.json  cours, variations et mini-historique
  docs/data/status.json   état de chaque source (pour repérer les flux morts)
"""
from __future__ import annotations

import calendar
import hashlib
import html
import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import feedparser
import requests

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / "config"
OUT = ROOT / "docs" / "data"
KEEP_DAYS = 90
MAX_ITEMS = 2000
PER_FEED = 40
UA = "Mozilla/5.0 (compatible; RegWatch personal monitor)"
NOW = datetime.now(timezone.utc)


def load(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def save(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def clean(text: str, limit: int) -> str:
    text = re.sub(r"<[^>]+>", " ", text or "")
    text = re.sub(r"\s+", " ", html.unescape(text)).strip()
    return text[: limit - 1] + "…" if len(text) > limit else text


def classify(text: str, categories: list[dict]) -> list[str]:
    hay = f" {text.lower()} "
    hits = [c["id"] for c in categories if any(k in hay for k in c["keywords"])]
    return hits or ["other"]


def entry_date(e) -> datetime | None:
    for key in ("published_parsed", "updated_parsed", "created_parsed"):
        t = e.get(key)
        if t:
            return datetime.fromtimestamp(calendar.timegm(t), tz=timezone.utc)
    return None


def fetch_feed(src: dict, categories: list[dict]):
    started = time.time()
    try:
        r = requests.get(src["url"], headers={"User-Agent": UA}, timeout=25)
        r.raise_for_status()
        feed = feedparser.parse(r.content)
        if feed.bozo and not feed.entries:
            raise ValueError(f"flux illisible: {feed.bozo_exception}")
        items = []
        for e in feed.entries[:PER_FEED]:
            title = clean(e.get("title", ""), 220)
            link = e.get("link", "")
            if not title or not link:
                continue
            summary = clean(e.get("summary", "") or e.get("description", ""), 400)
            if src["type"] == "press" and summary.startswith(title[:40]):
                summary = ""
            when = entry_date(e) or NOW
            items.append({
                "id": hashlib.sha1(link.encode()).hexdigest()[:12],
                "t": title,
                "s": summary,
                "u": link,
                "d": when.isoformat(timespec="minutes"),
                "src": src["id"],
                "sn": src["name"],
                "z": src["zone"],
                "ty": src["type"],
                "c": classify(f"{title} {summary}", categories),
            })
        status = {"ok": True, "n": len(items)}
    except Exception as exc:  # une source en panne ne doit pas bloquer les autres
        items, status = [], {"ok": False, "err": str(exc)[:160]}
    status.update(id=src["id"], name=src["name"], zone=src["zone"], url=src["url"],
                  ms=int((time.time() - started) * 1000))
    return items, status


def norm_title(t: str) -> str:
    t = re.sub(r"\s+-\s+[^-]{2,40}$", "", t)  # suffixe « - Reuters » de Google News
    return re.sub(r"[^a-z0-9]", "", t.lower())[:80]


def update_news() -> list[dict]:
    cfg = load(CONFIG / "sources.json", {})
    categories = cfg["categories"]
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda s: fetch_feed(s, categories), cfg["sources"]))

    old = load(OUT / "news.json", {}).get("items", [])
    merged: dict[str, dict] = {}
    seen_titles: set[str] = set()
    fresh = [i for items, _ in results for i in items]
    # Les sources officielles passent avant la presse en cas de doublon.
    fresh.sort(key=lambda i: i["ty"] != "official")
    for item in fresh + old:
        key = norm_title(item["t"])
        if item["id"] in merged or key in seen_titles:
            continue
        merged[item["id"]] = item
        seen_titles.add(key)

    cutoff = (NOW - timedelta(days=KEEP_DAYS)).isoformat()
    future = (NOW + timedelta(days=2)).isoformat()
    items = sorted((i for i in merged.values() if cutoff <= i["d"] <= future),
                   key=lambda i: i["d"], reverse=True)[:MAX_ITEMS]
    save(OUT / "news.json", {
        "updated": NOW.isoformat(timespec="minutes"),
        "zones": cfg["zones"],
        "categories": [{"id": c["id"], "label": c["label"]} for c in categories]
                      + [{"id": "other", "label": "Autres"}],
        "items": items,
    })
    return [s for _, s in results]


def update_markets() -> dict:
    import yfinance as yf  # import tardif : la veille fonctionne même si yfinance casse

    cfg = load(CONFIG / "markets.json", {})
    inst = cfg["instruments"]
    try:
        df = yf.download([i["s"] for i in inst], period="1y", interval="1d",
                         group_by="ticker", auto_adjust=False, progress=False, threads=True)
    except Exception as exc:
        return {"ok": False, "err": str(exc)[:160]}

    rows, failed = [], []
    for i in inst:
        try:
            closes = df[i["s"]]["Close"].dropna()
        except KeyError:
            closes = []
        if len(closes) < 2:
            failed.append(i["s"])
            continue
        vals = [float(v) for v in closes.tolist()]
        last = vals[-1]

        def chg(n):
            return round((last / vals[-1 - n] - 1) * 100, 2) if len(vals) > n and vals[-1 - n] else None

        ytd_base = [float(v) for d, v in closes.items() if d.year < closes.index[-1].year]
        rows.append({
            **i,
            "p": round(last, 4),
            "d1": chg(1), "w1": chg(5), "m1": chg(21), "y1": chg(len(vals) - 1),
            "ytd": round((last / ytd_base[-1] - 1) * 100, 2) if ytd_base else None,
            "at": closes.index[-1].strftime("%Y-%m-%d"),
            "h": [round(v, 4) for v in vals[-130:]],
        })

    if not rows:  # Yahoo indisponible : on garde les données précédentes
        return {"ok": False, "err": "aucun cours reçu", "failed": failed}
    save(OUT / "markets.json", {
        "updated": NOW.isoformat(timespec="minutes"),
        "categories": cfg["categories"],
        "items": rows,
    })
    return {"ok": True, "n": len(rows), "failed": failed}


def main() -> int:
    feeds = update_news()
    try:
        markets = update_markets()
    except Exception as exc:
        markets = {"ok": False, "err": str(exc)[:160]}
    save(OUT / "status.json", {"updated": NOW.isoformat(timespec="minutes"),
                               "feeds": feeds, "markets": markets})
    ok = sum(f["ok"] for f in feeds)
    print(f"Flux: {ok}/{len(feeds)} OK · Marchés: {markets}")
    for f in feeds:
        if not f["ok"]:
            print(f"  ✗ {f['id']}: {f['err']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
