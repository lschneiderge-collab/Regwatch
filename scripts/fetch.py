"""Collecte des flux réglementaires et des données de marché.

Exécuté par GitHub Actions. Écrit trois fichiers lus par l'app :
  docs/data/news.json     publications classées par zone et catégorie
  docs/data/markets.json  cours, variations et mini-historique
  docs/data/funds.json    classement des fonds (rendements, frais, risque)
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
import pandas as pd
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import feedparser
import requests

import gnews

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


MONTHS = "january february march april may june july august september october november december".split()
URL_DATE = re.compile(r"/(20\d\d)[/-](0[1-9]|1[0-2]|" + "|".join(MONTHS) + r")(?:[/-](0[1-9]|[12]\d|3[01]))?[/-]", re.I)


def url_date(url: str) -> datetime | None:
    """Date inscrite dans l'adresse (…/2024/march/…, …/2024/07/15/…) : plus fiable que la date du flux,
    que certains sites remettent à jour quand ils retouchent une ancienne page."""
    m = URL_DATE.search(url)
    if not m:
        return None
    mo = m.group(2).lower()
    mo = MONTHS.index(mo) + 1 if mo in MONTHS else int(mo)
    y = int(m.group(1))
    if m.group(3):
        return datetime(y, mo, int(m.group(3)), tzinfo=timezone.utc)
    # mois seul : dernier jour du mois (les comptes rendus paraissent souvent des semaines après la réunion)
    return datetime(y + mo // 12, mo % 12 + 1, 1, tzinfo=timezone.utc) - timedelta(days=1)


def fix_date(item: dict) -> None:
    ud = url_date(item["u"])
    if ud and (datetime.fromisoformat(item["d"]) - ud).days > 180:  # 6 mois : page ancienne retouchée
        item["d"] = ud.isoformat(timespec="minutes")
        item["old"] = 1


def gn_recent(url: str) -> str:
    """Recherche Google News limitée aux 7 derniers jours : sinon Google renvoie aussi
    d'anciens articles jugés pertinents, qui remontent comme des nouveautés."""
    if not gnews.is_gn(url) or "when%3A" in url or "when:" in url:
        return url
    return re.sub(r"([?&]q=[^&]*)", lambda m: m.group(1) + "+when%3A7d", url, count=1)


def fetch_feed(src: dict, categories: list[dict]):
    started = time.time()
    try:
        r = (gnews.get if gnews.is_gn(src["url"]) else requests.get)(gn_recent(src["url"]), headers={"User-Agent": UA}, timeout=25)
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


def update_news() -> tuple[list[dict], dict]:
    cfg = load(CONFIG / "sources.json", {})
    categories = cfg["categories"]
    with ThreadPoolExecutor(max_workers=8) as pool:
        # sources directes d'abord (en parallèle) ; Google News passe une requête à la fois (voir gnews.py)
        order = sorted(cfg["sources"], key=lambda x: gnews.is_gn(x["url"]))
        results = list(pool.map(lambda s: fetch_feed(s, categories), order))

    old = load(OUT / "news.json", {}).get("items", [])
    # Analyses IA déjà payées : on les garde même si l'article revient sous un autre id.
    old_ai = {}
    for o in old:
        if o.get("ai"):
            old_ai[o["id"]] = o["ai"]
            old_ai[norm_title(o["t"])] = o["ai"]
    merged: dict[str, dict] = {}
    seen_titles: set[str] = set()
    fresh = [i for items, _ in results for i in items]
    # Les sources officielles passent avant la presse en cas de doublon.
    fresh.sort(key=lambda i: i["ty"] != "official")
    for item in fresh + old:
        key = norm_title(item["t"])
        if item["id"] in merged or key in seen_titles:
            continue
        if not item.get("ai") and (old_ai.get(item["id"]) or old_ai.get(key)):
            item["ai"] = old_ai.get(item["id"]) or old_ai.get(key)
        fix_date(item)
        # reclassement à chaque passage : un changement de mots-clés s'applique aussi à l'historique
        item["c"] = classify(f"{item['t']} {item['s']}", categories)
        merged[item["id"]] = item
        seen_titles.add(key)

    cutoff = (NOW - timedelta(days=KEEP_DAYS)).isoformat()
    future = (NOW + timedelta(days=2)).isoformat()
    items = sorted((i for i in merged.values() if cutoff <= i["d"] <= future),
                   key=lambda i: i["d"], reverse=True)[:MAX_ITEMS]

    try:
        from ai import enrich
        ai_status = enrich(items, categories, load(CONFIG / "ai.json", {}))
    except Exception as exc:  # l'IA ne doit jamais bloquer la collecte
        ai_status = {"active": False, "reason": f"erreur : {str(exc)[:160]}"}
    try:
        from ai import group
        dup, dup_status = group(items, load(CONFIG / "ai.json", {}), load(OUT / "news.json", {}).get("dups", {}))
    except Exception as exc:  # le regroupement ne doit jamais bloquer la collecte
        dup, dup_status = load(OUT / "news.json", {}).get("dups", {}), {"error": str(exc)[:160]}
    ai_status["dups"] = dup_status
    valid = {c["id"] for c in categories} | {"other"}
    for i in items:  # l'analyse IA, quand elle existe, remplace le classement par mots-clés
        if i.get("ai"):
            i["c"] = [c for c in i["ai"]["c"] if c in valid] or i["c"]

    save(OUT / "news.json", {
        "updated": NOW.isoformat(timespec="minutes"),
        "zones": cfg["zones"],
        "categories": [{"id": c["id"], "label": c["label"]} for c in categories]
                      + [{"id": "other", "label": "Autres"}],
        "dossiers": cfg.get("dossiers", []),
        "dups": dup,
        "items": items,
    })
    return [s for _, s in results], ai_status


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
            "ld": NOW.isoformat(timespec="minutes"),  # heure du chargement de ce cours
            "h": [round(v, 4) for v in vals[-130:]],
        })

    # cours non reçu ce passage : on garde le précédent, avec son heure de chargement d'origine
    prev = {r["s"]: r for r in load(OUT / "markets.json", {}).get("items", [])}
    order = {i["s"]: k for k, i in enumerate(inst)}
    for sym in failed:
        if sym in prev and rows:
            rows.append({**prev[sym], **next(i for i in inst if i["s"] == sym)})
    rows.sort(key=lambda r: order[r["s"]])

    if not rows:  # Yahoo indisponible : on garde les données précédentes
        return {"ok": False, "err": "aucun cours reçu", "failed": failed}
    save(OUT / "markets.json", {
        "updated": NOW.isoformat(timespec="minutes"),
        "categories": cfg["categories"],
        "items": rows,
    })
    return {"ok": True, "n": len(rows), "failed": failed}


def fund_ter(symbol: str) -> float | None:
    """Frais courants publiés par Yahoo (fraction, ex. 0.0007 = 0,07 %)."""
    import yfinance as yf
    try:
        ops = yf.Ticker(symbol).funds_data.fund_operations
        raw = float(ops.loc["Annual Report Expense Ratio", symbol])
    except Exception:
        return None
    pct = raw * 100
    return round(pct, 3) if 0 < pct < 5 else None


def check_link(url: str) -> int | None:
    """Code HTTP de la fiche produit (403 = site qui refuse les robots, souvent valide dans un navigateur)."""
    try:
        r = requests.get(url, timeout=20, allow_redirects=True, headers={
            "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1",
            "Accept-Language": "fr-CH,fr;q=0.9,en;q=0.8"})
        if r.status_code == 200 and "isin=" in url and url.split("isin=")[-1] not in r.text:
            return 0  # page servie mais fonds introuvable : ISIN à corriger
        return r.status_code
    except requests.RequestException:
        return None


def update_funds() -> dict:
    import numpy as np
    import yfinance as yf

    cfg = load(CONFIG / "funds.json", {})
    funds = cfg["funds"]
    previous = {f["s"]: f for f in load(OUT / "funds.json", {}).get("items", [])}
    try:
        # auto_adjust : cours ajustés des dividendes, donc proches du rendement total
        df = yf.download([f["s"] for f in funds], period="6y", interval="1d",
                         group_by="ticker", auto_adjust=True, progress=False, threads=True)
    except Exception as exc:
        return {"ok": False, "err": str(exc)[:160]}

    rows, failed = [], []
    for f in funds:
        try:
            px = df[f["s"]]["Close"].dropna()
        except KeyError:
            px = []
        if len(px) < 30:
            failed.append(f["s"])
            continue
        end, last = px.index[-1], float(px.iloc[-1])

        def back(**delta):
            """Rendement cumulé depuis la date d'il y a N (None si l'historique est trop court)."""
            start = end - pd.DateOffset(**delta)
            if px.index[0] > start + timedelta(days=7):
                return None
            base = float(px[px.index <= start].iloc[-1]) if (px.index <= start).any() else float(px.iloc[0])
            return last / base - 1

        def ann(cum, years):
            return None if cum is None else round(((1 + cum) ** (1 / years) - 1) * 100, 2)

        prev_year = px[px.index.year < end.year]
        cum = {k: back(years=k) for k in (1, 2, 3, 5)}
        r3 = px[px.index >= end - pd.DateOffset(years=3)]
        daily = np.log(r3 / r3.shift(1)).dropna()
        vol3 = float(daily.std() * np.sqrt(252) * 100) if len(daily) > 500 else None
        dd = float((r3 / r3.cummax() - 1).min() * 100) if len(r3) > 500 else None
        y3 = ann(cum[3], 3)

        ter, ter_src = f.get("ter"), "émetteur"
        if ter is None:
            old = previous.get(f["s"], {})
            fresh_enough = old.get("ter_at", "") >= (NOW - timedelta(days=7)).date().isoformat()
            if fresh_enough:  # une requête Yahoo par fonds et par semaine, succès ou échec
                ter, ter_at = old.get("ter"), old["ter_at"]
            else:
                ter, ter_at = fund_ter(f["s"]), NOW.date().isoformat()
            ter_src = "Yahoo" if ter is not None else None
        else:
            ter_at = None

        old = previous.get(f["s"], {})
        if f.get("doc") and old.get("doc") == f["doc"] and old.get("doc_v") == 2 and old.get("doc_at", "") >= (NOW - timedelta(days=7)).date().isoformat():
            doc_ok, doc_at = old.get("doc_ok"), old["doc_at"]
        else:
            doc_ok, doc_at = (check_link(f["doc"]) if f.get("doc") else None), NOW.date().isoformat()

        rows.append({
            **f,
            "doc_ok": doc_ok, "doc_at": doc_at, "doc_v": 2,
            "ter": ter, "ter_src": ter_src, "ter_at": ter_at,
            "p": round(last, 4), "at": end.strftime("%Y-%m-%d"),
            "m1": round(back(months=1) * 100, 2) if back(months=1) is not None else None,
            "ytd": round((last / float(prev_year.iloc[-1]) - 1) * 100, 2) if len(prev_year) else None,
            "y1": round(cum[1] * 100, 2) if cum[1] is not None else None,
            "y2": ann(cum[2], 2), "y3": y3, "y5": ann(cum[5], 5),
            "c3": round(cum[3] * 100, 1) if cum[3] is not None else None,
            "c5": round(cum[5] * 100, 1) if cum[5] is not None else None,
            "vol3": round(vol3, 2) if vol3 else None,
            "dd3": round(dd, 1) if dd is not None else None,
            "rr3": round(y3 / vol3, 2) if y3 is not None and vol3 else None,
            "h": [round(float(v), 3) for v in px.iloc[::5].tolist()[-260:]],
        })

    if not rows:
        return {"ok": False, "err": "aucun cours de fonds reçu", "failed": failed}
    save(OUT / "funds.json", {
        "updated": NOW.isoformat(timespec="minutes"),
        "categories": cfg["categories"],
        "items": rows,
    })
    bad_docs = [r["s"] for r in rows if r.get("doc") and r.get("doc_ok") not in (200, 403, 406)]
    return {"ok": True, "n": len(rows), "failed": failed, "bad_docs": bad_docs}


def main() -> int:
    feeds, ai_status = update_news()
    try:
        markets = update_markets()
    except Exception as exc:
        markets = {"ok": False, "err": str(exc)[:160]}
    try:
        funds = update_funds()
    except Exception as exc:
        funds = {"ok": False, "err": str(exc)[:160]}
    import ops
    try:
        cal = ops.calendar(load(CONFIG / "sources.json", {}).get("dossiers", []))
        save(OUT / "calendar.json", cal)
        cal_status = {"ok": True, "n": len(cal["days"]), "errors": cal["errors"]}
    except Exception as exc:
        cal, cal_status = {}, {"ok": False, "err": str(exc)[:160]}
    try:
        rt, rates_status = ops.rates()
        if rt["items"] or rt["fx"]:
            save(OUT / "rates.json", rt)
    except Exception as exc:
        rt, rates_status = {}, {"ok": False, "err": str(exc)[:160]}
    try:
        cr, crypto_status = ops.crypto()
        if cr["items"]:
            save(OUT / "crypto.json", cr)
    except Exception as exc:
        crypto_status = {"ok": False, "err": str(exc)[:160]}
    try:
        mac, macro_status = ops.macro()
        if macro_status["ok"]:
            save(OUT / "macro.json", mac)
    except Exception as exc:
        macro_status = {"ok": False, "err": str(exc)[:160]}
    try:
        import research
        research_status = research.run(CONFIG / "research.json", OUT, load(CONFIG / "ai.json", {}))
    except Exception as exc:
        research_status = {"ok": False, "err": str(exc)[:160]}
    comp_status = {"ok": True, "skipped": "à jour (actualisation toutes les 4 h)"}
    old_comp = load(OUT / "components.json", {})
    if old_comp.get("v") != 2 or old_comp.get("updated", "") < (datetime.now(timezone.utc) - timedelta(hours=4)).isoformat(timespec="minutes"):
        try:
            comp, meta, comp_status = ops.components(load(OUT / "components_meta.json", {}))
            save(OUT / "components_meta.json", meta)
            if comp["indices"]:
                save(OUT / "components.json", {**comp, "v": 2})
        except Exception as exc:
            comp_status = {"ok": False, "err": str(exc)[:160]}
    try:
        state = load(OUT / "notify_state.json", {})
        state, notify_status = ops.notify(load(OUT / "news.json", {}).get("items", []), cal, rt, state)
        save(OUT / "notify_state.json", state)
    except Exception as exc:
        notify_status = {"active": False, "reason": f"erreur : {str(exc)[:140]}"}
    # nombre d'échecs d'affilée et dernier succès : distinguer un raté passager d'une source morte
    prev = {f["id"]: f for f in load(OUT / "status.json", {}).get("feeds", [])}
    prev_upd = load(OUT / "status.json", {}).get("updated")
    for f in feeds:
        p = prev.get(f["id"], {})
        if f["ok"]:
            f["last_ok"], f["fails"] = NOW.isoformat(timespec="minutes"), 0
        else:
            f["fails"] = p.get("fails", 0 if p.get("ok", True) else 1) + 1
            last = p.get("last_ok") or (prev_upd if p.get("ok") else None)
            if last:
                f["last_ok"] = last
    save(OUT / "status.json", {"updated": NOW.isoformat(timespec="minutes"),
                               "feeds": feeds, "markets": markets, "funds": funds,
                               "ai": ai_status, "calendar": cal_status, "rates": rates_status, "crypto": crypto_status, "components": comp_status, "macro": macro_status, "research": research_status,
                               "notify": notify_status})
    print(f"Calendrier: {cal_status} · Taux: {rates_status} · Alertes: {notify_status}")
    ok = sum(f["ok"] for f in feeds)
    print(f"Flux: {ok}/{len(feeds)} OK · Marchés: {markets} · Fonds: {funds}")
    print(f"IA: {ai_status}")
    for f in feeds:
        if not f["ok"]:
            print(f"  ✗ {f['id']}: {f['err']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
