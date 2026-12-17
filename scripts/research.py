"""Recherche de marché gratuite : fil des maisons suivies, prévisions chiffrées extraites par l'IA,
historique de réussite calculé par nous, reconnaissance StarMine (LSEG).

Données publiées : titres, liens et résumés de notes publiques ; aucune donnée personnelle.
"""
from __future__ import annotations

import hashlib
import html
import json
import re
import time
from datetime import date, datetime, timedelta, timezone
from urllib.parse import quote_plus

import feedparser
import requests

import gnews

UA = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15"}
NOW = datetime.now(timezone.utc)

# Instruments suivis pour les prévisions : symbole Yahoo, écart plausible maximal vs cours (%)
AI_V = 2
ASSETS = {"EURUSD": ("EURUSD=X", 25), "USDJPY": ("JPY=X", 30), "USDCHF": ("CHF=X", 25), "EURCHF": ("EURCHF=X", 20),
          "GBPUSD": ("GBPUSD=X", 25), "EURGBP": ("EURGBP=X", 20), "AUDUSD": ("AUDUSD=X", 30), "USDCAD": ("CAD=X", 25),
          "NZDUSD": ("NZDUSD=X", 30), "USDCNY": ("CNY=X", 20), "EURJPY": ("EURJPY=X", 30), "US10Y": ("^TNX", 60)}

SYSTEM = """Tu es stratégiste FX et taux. Tu reçois une liste JSON de notes de recherche publiques (id, maison, titre, extrait).
Pour chacune :
- "resume" : une phrase en français : la thèse et sa raison principale (ex. « Dollar attendu en baisse : la Fed baisserait plus que la BCE »). N'invente rien : si l'extrait est vide, résume le titre seulement.
- "theme" : fx, taux, banques_centrales, macro, matieres_premieres (pétrole, métaux, agricole) ou autre.
- "vue" : la direction exprimée en quelques mots (ex. « EUR/USD haussier », « Bund 10 ans en baisse ») ; chaîne vide si aucune.
- "previsions" : uniquement les prévisions chiffrées EXPLICITES du titre ou de l'extrait, sur ces instruments : EURUSD, USDJPY, USDCHF, EURCHF, GBPUSD, EURGBP, AUDUSD, USDCAD, NZDUSD, USDCNY, EURJPY, US10Y (rendement du Treasury 10 ans en %).
  Pour chacune : "actif" (identifiant ci-dessus, paire dans le sens indiqué : USD/JPY → USDJPY), "niveau" (nombre), "date_cible" (AAAA-MM-JJ : fin de trimestre ou d'année si « fin 2027 », « Q2 » → 30 juin, etc.) ou chaîne vide, "horizon_mois" (entier : « dans 3 mois » → 3, « 12-month » → 12) ou 0.
  Une prévision sans date ni horizon n'est pas utilisable : mets date_cible "" et horizon_mois 0. Ne convertis pas une paire inversée toi-même si tu n'es pas sûr : omets-la. Ne devine jamais un niveau.
Écris un français normal avec ses accents (é, è, à, ê…).
Réponds uniquement avec {"items": [{"id": ..., "resume": ..., "theme": ..., "vue": ..., "previsions": [{"actif": ..., "niveau": 0, "date_cible": "", "horizon_mois": 0}]}]}."""

SCHEMA = {"type": "object", "properties": {"items": {"type": "array", "items": {"type": "object", "properties": {
    "id": {"type": "string"}, "resume": {"type": "string"},
    "theme": {"type": "string", "enum": ["fx", "taux", "banques_centrales", "macro", "matieres_premieres", "autre"]},
    "vue": {"type": "string"},
    "previsions": {"type": "array", "items": {"type": "object", "properties": {
        "actif": {"type": "string", "enum": list(ASSETS)}, "niveau": {"type": "number"},
        "date_cible": {"type": "string"}, "horizon_mois": {"type": "integer"}},
        "required": ["actif", "niveau", "date_cible", "horizon_mois"], "additionalProperties": False}}},
    "required": ["id", "resume", "theme", "vue", "previsions"], "additionalProperties": False}}},
    "required": ["items"], "additionalProperties": False}


def _clean(s: str, n: int) -> str:
    s = re.sub(r"<[^>]+>", " ", html.unescape(s or ""))
    return re.sub(r"\s+", " ", s).strip()[:n]


def _entries(url: str) -> list:
    r = (gnews.get if gnews.is_gn(url) else requests.get)(url, headers=UA, timeout=25)
    r.raise_for_status()
    f = feedparser.parse(r.content)
    if not f.entries:
        raise ValueError("flux vide ou illisible")
    return f.entries


def _when(e) -> str:
    for k in ("published_parsed", "updated_parsed"):
        if e.get(k):
            return datetime(*e[k][:6], tzinfo=timezone.utc).isoformat(timespec="minutes")
    return NOW.isoformat(timespec="minutes")


def collect(cfg: dict, old: dict) -> tuple[list[dict], dict]:
    kw = [k.lower() for k in cfg["keywords"]]
    since = (NOW - timedelta(days=cfg.get("days", 60))).isoformat()
    prev = {i["id"]: i for i in old.get("items", [])}
    items, health = {}, {}
    for h in cfg["houses"]:
        got, how, err = [], None, []
        for url in h.get("feeds", []):
            try:
                got, how = _entries(url), "rss"
                break
            except Exception as exc:
                err.append(f"{url} : {str(exc)[:60]}")
        if not got and h.get("gn"):
            q = quote_plus(f"{h['gn']} when:30d")
            try:
                got, how = _entries(f"https://news.google.com/rss/search?q={q}&hl=en-US&gl=US&ceid=US:en"), "gn"
            except Exception as exc:
                err.append(f"Google News : {str(exc)[:60]}")
        n, seen = 0, set()
        own = [o.lower() for o in h.get("own", [])]
        for e in got[:60]:
            t, u = _clean(e.get("title", ""), 220), e.get("link", "")
            if not t or not u:
                continue
            src = ""
            if how == "gn":
                src = _clean((e.get("source") or {}).get("title", ""), 60)
                t = re.sub(r"\s+-\s+[^-]{2,60}$", "", t)
                if own and not any(o in src.lower() for o in own):
                    continue  # reprise par un site tiers : pas une publication de la maison
            norm = re.sub(r"[^a-z0-9]+", " ", t.lower()).strip()
            if norm in seen:
                continue
            seen.add(norm)
            x = _clean(e.get("summary", ""), 500)
            if how == "gn" or x.startswith(t[:40]):
                x = ""
            d = _when(e)
            low = f"{t} {x}".lower()
            if d < since or not any(k in low for k in kw):
                continue
            iid = hashlib.sha1(u.encode()).hexdigest()[:12]
            items[iid] = {**prev.get(iid, {}), "id": iid, "h": h["id"], "t": t, "x": x, "u": u, "d": d, "via": how, "src": src}
            n += 1
        health[h["id"]] = {"ok": bool(got), "via": how, "n": n, "err": err[:2]}
    # garde les notes encore récentes qui ne sont plus dans les flux
    ownmap = {h["id"]: [o.lower() for o in h.get("own", [])] for h in cfg["houses"]}
    for iid, i in prev.items():
        if i.get("via") == "gn" and ownmap.get(i["h"]) and not any(o in (i.get("src") or "").lower() for o in ownmap[i["h"]]):
            continue
        if iid not in items and i.get("d", "") >= since:
            items[iid] = i
    return sorted(items.values(), key=lambda i: i["d"], reverse=True), health


def analyse(items: list[dict], houses: dict, ai_cfg: dict, cap: int) -> dict:
    import ai
    prov = ai.Gemini(ai_cfg) if ai_cfg.get("provider", "gemini") == "gemini" else None
    if not prov or prov.available():
        return {"active": False, "reason": "IA indisponible (clé Gemini absente)"}
    need = lambda i: (i.get("ai") or {}).get("v") != AI_V
    todo = [i for i in items if need(i)][:cap]
    done, errors, bad = 0, [], 0
    for k in range(0, len(todo), 15):
        batch = todo[k:k + 15]
        payload = [{"id": i["id"], "maison": houses[i["h"]]["n"], "titre": i["t"], "extrait": i["x"][:500]} for i in batch]
        try:
            res, _ = prov.ask(SYSTEM, json.dumps(payload, ensure_ascii=False), SCHEMA)
        except ai.StopRun as exc:
            errors.append(str(exc)[:160])
            break
        except Exception as exc:
            errors.append(str(exc)[:160])
            continue
        by = {i["id"]: i for i in batch}
        for r in res:
            it = by.get(str(r.get("id")))
            if not it:
                continue
            if re.search(r"[\x80-\x9f\ufffd]", json.dumps(r, ensure_ascii=False)):
                bad += 1  # caractères corrompus renvoyés par le modèle : on réessaiera
                continue
            fc = []
            for p in r.get("previsions") or []:
                if p.get("actif") in ASSETS and isinstance(p.get("niveau"), (int, float)) and p["niveau"] > 0:
                    dc = str(p.get("date_cible") or "")
                    hm = int(p.get("horizon_mois") or 0)
                    if not re.fullmatch(r"20\d\d-[01]\d-[0-3]\d", dc):
                        dc = ""
                    if dc or 0 < hm <= 36:
                        fc.append({"a": p["actif"], "lv": float(p["niveau"]), "dc": dc, "hm": hm})
            it["ai"] = {"s": str(r.get("resume", ""))[:300], "th": r.get("theme", "autre"), "vu": str(r.get("vue", ""))[:80], "fc": fc[:6], "v": AI_V}
            done += 1
        time.sleep(ai_cfg.get("pause_seconds", 8))
    for i in items:
        if i.get("ai") and re.search(r"[\x80-\x9f\ufffd]", i["ai"].get("s", "")):
            del i["ai"]
    return {"active": True, "done": done, "corrupted": bad, "pending": sum(1 for i in items if need(i)), "errors": errors[:3]}


def _hist(sym: str):
    import yfinance as yf
    h = yf.Ticker(sym).history(period="3y", interval="1d", auto_adjust=False)["Close"].dropna()
    return {i.date().isoformat(): float(v) for i, v in h.items()}


def _on(hist: dict, d: str):
    ks = [k for k in hist if k <= d]
    return hist[max(ks)] if ks else None


def ledger(items: list[dict], old: dict) -> tuple[dict, list]:
    """Registre des prévisions : ajoute les nouvelles, solde celles arrivées à échéance."""
    fc, sig = {}, set()
    for f in old.get("fc", []):
        g = (f["h"], f["a"], f["lv"], f["due"][:7])
        if g not in sig:
            sig.add(g)
            fc[f["k"]] = f
    errors, hist = [], {}

    def H(a):
        if a not in hist:
            try:
                hist[a] = _hist(ASSETS[a][0])
            except Exception as exc:
                hist[a] = {}
                errors.append(f"{a} : {str(exc)[:60]}")
        return hist[a]

    for i in items:
        for p in (i.get("ai") or {}).get("fc", []):
            d0 = i["d"][:10]
            due = p["dc"] or (date.fromisoformat(d0) + timedelta(days=round(p["hm"] * 30.44))).isoformat()
            g = (i["h"], p["a"], p["lv"], due[:7])
            k = hashlib.sha1("|".join(map(str, g)).encode()).hexdigest()[:12]
            if k in fc or g in sig:
                continue  # même prévision reprise par plusieurs articles
            sig.add(g)
            if due <= d0:
                continue
            h = H(p["a"])
            s0 = _on(h, d0)
            if s0 is None:
                continue
            lv = p["lv"]
            if abs(lv / s0 - 1) * 100 > ASSETS[p["a"]][1]:
                continue  # niveau invraisemblable : erreur d'extraction probable
            fc[k] = {"k": k, "h": i["h"], "a": p["a"], "lv": lv, "s0": round(s0, 5), "d0": d0, "due": due,
                     "u": i["u"], "t": i["t"][:160], "st": "open"}
    today = date.today().isoformat()
    for f in fc.values():
        h = H(f["a"]) if f["st"] == "open" else {}
        if f["st"] == "open" and h:
            last = max(h)
            f["now"], f["at"] = round(h[last], 5), last
            if f["due"] <= today and f["due"] <= last:
                s1 = _on(h, f["due"])
                f.update({"st": "done", "s1": round(s1, 5),
                          "ok": (f["lv"] - f["s0"]) * (s1 - f["s0"]) > 0,
                          "err": round(abs(s1 / f["lv"] - 1) * 100, 2)})
    return {"fc": sorted(fc.values(), key=lambda f: f["due"])}, errors


def scores(book: dict, houses: dict) -> list[dict]:
    out = []
    for hid, h in houses.items():
        mine = [f for f in book["fc"] if f["h"] == hid]
        done = [f for f in mine if f["st"] == "done"]
        if not mine:
            continue
        errs = sorted(f["err"] for f in done)
        out.append({"h": hid, "open": len(mine) - len(done), "n": len(done),
                    "hit": round(sum(f["ok"] for f in done) / len(done) * 100) if done else None,
                    "med": errs[len(errs) // 2] if errs else None})
    return sorted(out, key=lambda s: (-(s["n"] or 0), -(s["hit"] or 0)))


STARMINE = "https://www.lseg.com/en/data-analytics/starmine-forecaster-awards/annual-award-winners"
WANT = ("Major FX", "Money Markets|Major", "Bond Yields|Euro", "Bond Yields|US", "Economics|Switzerland", "Economics|Euro Zone", "Economics|United States")


def starmine(houses_cfg: list[dict]) -> tuple[list[dict], dict]:
    """Lauréats StarMine (sondages Reuters) lus sur la page publique de LSEG."""
    r = requests.get(STARMINE, headers=UA, timeout=40)
    r.raise_for_status()
    txt = html.unescape(r.text)
    rows = []
    # 1) objets JSON éventuels
    for m in re.finditer(r'\{[^{}]*?"(?:year|Year)"[^{}]*?\}', txt):
        try:
            o = {k.lower(): v for k, v in json.loads(m.group(0)).items()}
        except Exception:
            continue
        c = o.get("contributor") or o.get("countributor")
        if c and o.get("rank"):
            rows.append((str(o.get("year")), str(o.get("type") or o.get("country") or o.get("category") or ""), int(o["rank"]), str(c), str(o.get("score", ""))))
    # 2) cellules de tableaux HTML
    if not rows:
        for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", txt, re.S):
            cells = [_clean(c, 80) for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", tr, re.S)]
            if len(cells) >= 5 and re.fullmatch(r"20\d\d", cells[0]) and cells[2].isdigit():
                rows.append((cells[0], cells[1], int(cells[2]), cells[3], cells[4]))
    if not rows:
        raise ValueError("structure de la page LSEG non reconnue")
    years = sorted({y for y, *_ in rows}, reverse=True)[:2]
    alias = {a.lower(): h["id"] for h in houses_cfg for a in h.get("aliases", [])}
    out = []
    for y, typ, rk, c, sc in rows:
        if y not in years or rk > 10 or "FX" not in typ:  # les autres catégories portent des noms de pays ambigus
            continue
        out.append({"y": y, "ty": typ, "r": rk, "c": c, "sc": sc, "h": alias.get(c.lower())})
    return out, {"ok": True, "rows": len(rows), "kept": len(out), "years": years, "types": sorted({t for _, t, *_ in rows})[:40]}


def run(cfg_path, out_dir, ai_cfg: dict) -> dict:
    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    houses = {h["id"]: h for h in cfg["houses"]}
    def load(name, default):
        try:
            return json.loads((out_dir / name).read_text(encoding="utf-8"))
        except Exception:
            return default
    old = load("research.json", {})
    status = {}
    items, health = collect(cfg, old)
    status["feeds"] = health
    try:
        status["ai"] = analyse(items, houses, ai_cfg, cfg.get("max_ai_per_run", 45))
    except Exception as exc:
        status["ai"] = {"active": False, "reason": str(exc)[:160]}
    book, errs = ledger(items, load("forecasts.json", {}))
    status["ledger"] = {"n": len(book["fc"]), "open": sum(f["st"] == "open" for f in book["fc"]), "errors": errs[:4]}
    recog = old.get("recog", [])
    if not recog or old.get("recog_v") != 2 or old.get("recog_at", "") < (NOW - timedelta(days=7)).isoformat():
        try:
            recog, st = starmine(cfg["houses"])
            status["starmine"] = st
            old["recog_at"] = NOW.isoformat(timespec="minutes")
            old["recog_v"] = 2
        except Exception as exc:
            status["starmine"] = {"ok": False, "err": str(exc)[:160]}
    data = {"updated": NOW.isoformat(timespec="minutes"),
            "houses": [{k: h[k] for k in ("id", "n", "site")} for h in cfg["houses"]],
            "items": items, "scores": scores(book, houses), "recog": recog, "recog_at": old.get("recog_at"), "recog_v": old.get("recog_v"),
            "recog_src": STARMINE}
    (out_dir / "research.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (out_dir / "forecasts.json").write_text(json.dumps({"updated": data["updated"], **book}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    status.update({"ok": True, "items": len(items), "analysed": sum("ai" in i for i in items), "recog": len(recog)})
    return status
