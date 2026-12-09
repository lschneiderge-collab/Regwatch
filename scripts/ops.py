"""Données opérations FX / dérivés : calendrier, taux de référence officiels, alertes.

- calendar() : jours fermés par devise (calendriers de place de la bibliothèque
  `holidays`, hors ligne), dates IMM, rolls CDS, fins de trimestre, jalons
  réglementaires des dossiers. Approximation : le calendrier de règlement
  qui fait foi reste celui de CLS / de la banque.
- rates() : €STR, SOFR, EFFR, SONIA, SARON, taux directeurs BCE / BNS et cours
  de référence BCE, depuis les API publiques des banques centrales (gratuites).
- notify() : alertes « priorité haute » et résumé du matin via ntfy (gratuit),
  si le secret NTFY_TOPIC existe.
"""
from __future__ import annotations

import csv
import re
import io
import os
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import requests

UA = {"User-Agent": "Mozilla/5.0 (compatible; regwatch/1.0; usage personnel)"}
TZ = ZoneInfo("Europe/Zurich")
APP_URL = "https://lschneiderge-collab.github.io/Regwatch/"

# Devise -> (type, code, libellé de la place). "fin" = calendrier de place financière, "pays" = jours fériés nationaux.
CCY = {
    "USD": ("fin", "XFED", "Fedwire"), "EUR": ("fin", "XECB", "TARGET2"), "CHF": ("fin", "XSWX", "SIX"),
    "GBP": ("fin", "XLON", "Londres"), "JPY": ("fin", "XJPX", "Tokyo"), "CAD": ("fin", "XTSE", "Toronto"),
    "AUD": ("fin", "XASX", "Sydney"), "NZD": ("fin", "XNZE", "Wellington"), "SEK": ("fin", "XSTO", "Stockholm"),
    "NOK": ("fin", "XOSL", "Oslo"), "DKK": ("pays", "DK", "Danemark"), "PLN": ("fin", "XWAR", "Varsovie"),
    "CZK": ("fin", "XPRA", "Prague"), "HUF": ("fin", "XBUD", "Budapest"), "CNY": ("fin", "XSHG", "Chine"),
    "HKD": ("fin", "XHKG", "Hong Kong"), "SGD": ("fin", "XSES", "Singapour"), "MXN": ("fin", "XMEX", "Mexico"),
    "ZAR": ("fin", "XJSE", "Johannesburg"), "TRY": ("fin", "XIST", "Istanbul"), "ILS": ("pays", "IL", "Israël"),
    "INR": ("fin", "XNSE", "Inde"), "KRW": ("fin", "XKRX", "Séoul"), "TWD": ("fin", "XTAI", "Taïwan"),
    "IDR": ("fin", "XIDX", "Jakarta"), "PHP": ("pays", "PH", "Philippines"), "MYR": ("pays", "MY", "Malaisie"),
    "VND": ("pays", "VN", "Vietnam"), "BRL": ("fin", "BVMF", "São Paulo"), "CLP": ("pays", "CL", "Chili"),
    "COP": ("fin", "XBOG", "Bogotá"), "PEN": ("pays", "PE", "Pérou"), "ARS": ("fin", "XBUE", "Buenos Aires"),
    "KZT": ("pays", "KZ", "Kazakhstan"), "EGP": ("pays", "EG", "Égypte"), "NGN": ("pays", "NG", "Nigeria"),
}
NDF = {"CNY", "INR", "KRW", "TWD", "IDR", "PHP", "MYR", "VND", "BRL", "CLP", "COP", "PEN", "ARS", "KZT", "EGP", "NGN"}
MAJOR = ["USD", "EUR", "CHF", "GBP", "JPY"]


def _third_wed(y: int, m: int) -> date:
    d = date(y, m, 15)
    return d + timedelta(days=(2 - d.weekday()) % 7)


def _last_bday(y: int, m: int, closed: set[date]) -> date:
    d = (date(y + (m == 12), m % 12 + 1, 1) - timedelta(days=1))
    while d.weekday() >= 5 or d in closed:
        d -= timedelta(days=1)
    return d


def calendar(dossiers: list[dict], days: int = 60) -> dict:
    import holidays

    today = datetime.now(TZ).date()
    end = today + timedelta(days=days)
    years = list(range(today.year, end.year + 1))
    closed: dict[str, dict[date, str]] = {}
    errors = []
    for ccy, (kind, code, _) in CCY.items():
        try:
            f = holidays.financial_holidays if kind == "fin" else holidays.country_holidays
            langs = getattr(f(code, years=years[0]), "supported_languages", ()) or ()
            lang = next((l for l in ("fr", "en_US", "en_GB", "en") if l in langs), None)
            h = f(code, years=years, language=lang) if lang else f(code, years=years)
            closed[ccy] = {d: n for d, n in h.items() if today <= d <= end and d.weekday() < 5}
        except Exception as exc:
            errors.append(f"{ccy}: {exc}"[:80])

    ev: dict[str, list[dict]] = {}
    add = lambda d, e: ev.setdefault(d.isoformat(), []).append(e)

    for ccy, hs in closed.items():
        for d, name in hs.items():
            add(d, {"k": "closed", "ccy": ccy, "t": name, "ndf": ccy in NDF, "major": ccy in MAJOR})

    for y in years:
        for m in (3, 6, 9, 12):
            d = _third_wed(y, m)
            if today <= d <= end:
                add(d, {"k": "imm", "t": "Date IMM : échéance des futures et options de change, roll des positions"})
            q = _last_bday(y, m, set(closed.get("USD", {})))
            if today <= q <= end:
                add(q, {"k": "qend", "t": "Fin de trimestre : tensions possibles sur le repo et les swaps de change, bilans arrêtés"})
        for m in (3, 9):
            d = date(y, m, 20)
            if today <= d <= end:
                add(d, {"k": "roll", "t": "Roll semestriel des indices CDS (iTraxx, CDX)"})
        for m in range(1, 13):
            d = _last_bday(y, m, set(closed.get("EUR", {})))
            if today <= d <= end and m not in (3, 6, 9, 12):
                add(d, {"k": "mend", "t": "Fin de mois : pics de règlements et d'appels de marge"})

    try:
        import json as _json
        from pathlib import Path
        evs = _json.loads((Path(__file__).resolve().parent.parent / "config" / "events.json").read_text(encoding="utf-8"))["events"]
        last = max(e["d"] for e in evs)
        if (date.fromisoformat(last) - today).days < 45:
            errors.append(f"calendrier banques centrales / stats : dernière date {last}, à compléter dans config/events.json")
        for e in evs:
            d = date.fromisoformat(e["d"])
            if today <= d <= end:
                add(d, {**{k: v for k, v in e.items() if k != "d"}, "major": True})
    except Exception as exc:
        errors.append(f"events.json : {exc}"[:80])

    for dos in dossiers:
        for m in dos.get("milestones", []):
            if len(m["d"]) == 10:
                d = date.fromisoformat(m["d"])
                if today <= d <= today + timedelta(days=400):
                    add(d, {"k": "reg", "t": m["t"], "dossier": dos["title"]})

    out = [{"d": d, "ev": sorted(e, key=lambda x: (x["k"] != "closed", not x.get("major"), x.get("ccy", "")))}
           for d, e in sorted(ev.items())]
    return {"updated": datetime.now(timezone.utc).isoformat(timespec="minutes"), "from": today.isoformat(),
            "days": out, "places": {c: v[2] for c, v in CCY.items()}, "errors": errors}


# ---------- taux de référence officiels ----------
def _get(url: str, **kw) -> requests.Response:
    r = requests.get(url, timeout=30, headers={**UA, **kw.pop("headers", {})}, **kw)
    r.raise_for_status()
    return r


def _ecb(key: str, n: int = 70) -> list[tuple[str, float]]:
    r = _get(f"https://data-api.ecb.europa.eu/service/data/{key}?lastNObservations={n}&format=csvdata")
    rows = list(csv.DictReader(io.StringIO(r.text)))
    return [(x["TIME_PERIOD"], float(x["OBS_VALUE"])) for x in rows if x.get("OBS_VALUE")]


def _nyfed(path: str) -> list[tuple[str, float]]:
    j = _get(f"https://markets.newyorkfed.org/api/rates/{path}/last/70.json").json()
    return sorted((x["effectiveDate"], float(x["percentRate"])) for x in j["refRates"])


def _boe(code: str) -> list[tuple[str, float]]:
    start = (date.today() - timedelta(days=110)).strftime("%d/%b/%Y")
    r = _get("https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp", params={
        "csv.x": "yes", "Datefrom": start, "Dateto": "now", "SeriesCodes": code, "CSVF": "TN", "UsingCodes": "Y", "VPD": "Y", "VFD": "N"})
    out = []
    for row in csv.reader(io.StringIO(r.text)):
        try:
            out.append((datetime.strptime(row[0].strip(), "%d %b %Y").date().isoformat(), float(row[1])))
        except (ValueError, IndexError):
            continue
    return sorted(out)


def _snb(cube: str, want: str) -> list[tuple[str, float]]:
    """Cube du portail de données de la BNS ; `want` = valeur de la colonne de dimension recherchée."""
    r = _get(f"https://data.snb.ch/api/cube/{cube}/data/csv/en")
    lines = [l for l in r.text.splitlines() if l.count(";") >= 2]
    out, dims = [], set()
    for row in csv.reader(lines, delimiter=";"):
        if len(row) < 3:
            continue
        dims.add(row[1].strip('"'))
        if row[1].strip('"') == want and row[2].strip('"'):
            try:
                out.append((row[0].strip('"'), float(row[2].strip('"'))))
            except ValueError:
                continue
    if not out:
        raise ValueError(f"{cube}/{want} introuvable, dimensions : {sorted(dims)[:15]}")
    return sorted(out)[-70:]


RATES = [
    # id, libellé, groupe, fonction
    ("estr", "€STR (taux au jour le jour en euro)", "ref", lambda: _ecb("EST/B.EU000A2X2A25.WT")),
    ("sofr", "SOFR (repo au jour le jour en dollar)", "ref", lambda: _nyfed("secured/sofr")),
    ("effr", "Fed funds effectif (EFFR)", "ref", lambda: _nyfed("unsecured/effr")),
    ("sonia", "SONIA (au jour le jour en livre)", "ref", lambda: _boe("IUDSOIA")),
    ("saron", "SARON (repo au jour le jour en franc)", "ref", lambda: _snb("snbgwdzid", "SARON")),
    ("dfr", "BCE – taux de la facilité de dépôt", "policy", lambda: _ecb("FM/D.U2.EUR.4F.KR.DFR.LEV")),
    ("snb", "BNS – taux directeur", "policy", lambda: _snb("snbgwdzid", "LZ")),
]
ECB_FX = ["USD", "CHF", "GBP", "JPY", "CNY", "SEK", "NOK", "PLN"]


def rates() -> tuple[dict, dict]:
    items, failed = [], []
    for rid, label, grp, fn in RATES:
        try:
            obs = [((d + "-01")[:10] if len(d) == 7 else d[:10], v) for d, v in fn()]
            if not obs:
                raise ValueError("aucune observation")
            last_d, last = obs[-1]
            prev = obs[-2][1] if len(obs) > 1 else None
            ref = (date.fromisoformat(last_d) - timedelta(days=30)).isoformat()
            m1 = next((v for d, v in reversed(obs) if d <= ref), None)
            items.append({"id": rid, "n": label, "g": grp, "v": last, "at": last_d,
                          "d1": None if prev is None else round((last - prev) * 100, 1),
                          "m1": None if m1 is None else round((last - m1) * 100, 1),
                          "h": [v for _, v in obs[-60:]]})
        except Exception as exc:
            failed.append(f"{rid}: {str(exc)[:90]}")
    fx = []
    try:
        r = _get(f"https://data-api.ecb.europa.eu/service/data/EXR/D.{'+'.join(ECB_FX)}.EUR.SP00.A?lastNObservations=2&format=csvdata")
        by = {}
        for x in csv.DictReader(io.StringIO(r.text)):
            by.setdefault(x["CURRENCY"], []).append((x["TIME_PERIOD"], float(x["OBS_VALUE"])))
        for c in ECB_FX:
            o = sorted(by.get(c, []))
            if o:
                fx.append({"c": c, "v": o[-1][1], "at": o[-1][0],
                           "d1": round((o[-1][1] / o[-2][1] - 1) * 100, 3) if len(o) > 1 else None})
    except Exception as exc:
        failed.append(f"ecb-fx: {str(exc)[:90]}")
    data = {"updated": datetime.now(timezone.utc).isoformat(timespec="minutes"), "items": items, "fx": fx}
    return data, {"ok": bool(items), "n": len(items), "failed": failed}


# ---------- alertes ntfy ----------
def _push(topic: str, title: str, msg: str, prio: int = 3, click: str = APP_URL, tags: list | None = None) -> bool:
    try:
        r = requests.post("https://ntfy.sh/", timeout=20, json={
            "topic": topic, "title": title[:120], "message": msg[:3800], "priority": prio,
            "click": click, "tags": tags or []})
        return r.ok
    except requests.RequestException:
        return False


def notify(news: list[dict], cal: dict, rt: dict, state: dict) -> tuple[dict, dict]:
    """Alertes priorité haute (une par publication) et résumé du matin (jours ouvrés, 6 h – 9 h, heure suisse)."""
    topic = os.environ.get("NTFY_TOPIC", "").strip()
    if not topic:
        return state, {"active": False, "reason": "secret NTFY_TOPIC absent"}
    now = datetime.now(TZ)
    sent = set(state.get("sent", []))
    first_run = "sent" not in state  # premier passage : on n'envoie pas tout l'historique
    recent = (datetime.now(timezone.utc) - timedelta(hours=48)).isoformat()
    hot = [i for i in news if (i.get("ai") or {}).get("p") == 3 and i["d"] >= recent and i["id"] not in sent]
    n_alert = 0
    if not state.get("welcome"):  # message de test à la première activation
        nhot = sum(1 for i in news if (i.get("ai") or {}).get("p") == 3 and i["d"] >= recent)
        if _push(topic, "RegWatch connecté ✅", f"Les alertes fonctionnent.\n\n• Alerte immédiate pour chaque publication en priorité haute ({nhot} sur les dernières 48 h, déjà vues : pas renvoyées).\n• Résumé chaque jour ouvré vers 7–8 h : veille, places fermées, échéances, taux.", 3, APP_URL, ["white_check_mark"]):
            state["welcome"] = now.isoformat(timespec="minutes")
    if first_run:
        sent.update(i["id"] for i in hot)
    else:
        for i in hot[:5]:
            ai = i["ai"]
            body = ai["s"] + (f"\n→ {ai['a']}" if ai.get("a") else "") + (f"\nDate d'effet : {ai['e']}" if ai.get("e") else "")
            if _push(topic, f"🔴 {ai.get('w') or i['t']}", f"{i['t']}\n\n{body}\n\n{i['sn']}", 4, i["u"], ["rotating_light"]):
                sent.add(i["id"]); n_alert += 1
        if len(hot) > 5:
            _push(topic, f"{len(hot) - 5} autres publications en priorité haute", "Ouvre la Veille, filtre Priorité.", 3)
            sent.update(i["id"] for i in hot[5:])

    digest = False
    today = now.date().isoformat()
    if 6 <= now.hour < 9 and now.weekday() < 5 and state.get("digest") != today:
        since = (datetime.now(timezone.utc) - timedelta(hours=72 if now.weekday() == 0 else 24)).isoformat()
        top = sorted([i for i in news if i["d"] >= since and (i.get("ai") or {}).get("p", 0) >= 2],
                     key=lambda i: i["d"], reverse=True)
        top = sorted(top, key=lambda i: -i["ai"]["p"])[:5]
        lines = ["📰 Veille (" + ("depuis vendredi" if now.weekday() == 0 else "24 h") + ")"]
        lines += [f"{'🔴' if i['ai']['p'] == 3 else '🟠'} {i['ai'].get('w') or i['t'][:90]}" for i in top] or ["Rien de prioritaire."]
        lines.append("\n📅 Opérations (7 jours)")
        horizon = (now.date() + timedelta(days=7)).isoformat()
        evs = []
        for dday in cal.get("days", []):
            if dday["d"] > horizon:
                break
            ccys = [e["ccy"] for e in dday["ev"] if e["k"] == "closed"]
            other = [(f"🏦 {e['who']} {e['h']} " if e["k"] == "cb" else f"📈 {e['h']} " if e["k"] == "eco" else "") + e["t"]
                     for e in dday["ev"] if e["k"] in ("cb", "eco", "imm", "qend", "reg", "roll")]
            lab = date.fromisoformat(dday["d"]).strftime("%d.%m")
            if ccys:
                evs.append(f"{lab} fermé : {', '.join(ccys[:12])}{'…' if len(ccys) > 12 else ''}")
            evs += [f"{lab} {t[:90]}" for t in other]
        lines += evs or ["Aucune fermeture ni échéance."]
        if rt.get("items"):
            lines.append("\n📈 Taux")
            for r in rt["items"]:
                d1 = f" ({r['d1']:+.1f} pb)" if r.get("d1") not in (None, 0) else ""
                lines.append(f"{r['id'].upper()} {r['v']:.3f} %{d1}")
        digest = _push(topic, f"RegWatch – {now.strftime('%d.%m')}", "\n".join(lines), 3)
        if digest:
            state["digest"] = today
    state["sent"] = sorted(sent)[-800:]
    return state, {"active": True, "alerts": n_alert, "digest": digest, "last_digest": state.get("digest"), "welcome": state.get("welcome")}


# ---------- carte crypto (CoinGecko, API publique gratuite) ----------
STABLE = {"usdt", "usdc", "dai", "usde", "usds", "fdusd", "pyusd", "tusd", "usdd", "rlusd", "usd1", "frax", "gusd",
          "usdp", "eurc", "susde", "usdtb", "usd0", "bfusd", "usdg", "lusd", "crvusd", "gho", "usdx", "eurs", "usdf", "usdai"}
RWA = {"figr_heloc", "xaut", "paxg", "buidl", "ousg", "usyc", "benji", "syrupusdc", "usdy", "kau", "kag"}  # actifs réels tokenisés (or, crédit, T-bills)
DUP_SYM = {"wbtc", "weth", "steth", "wsteth", "weeth", "cbbtc", "reth", "wbeth", "lbtc", "solvbtc", "jitosol", "msol",
           "bnsol", "cbeth", "ezeth", "rseth", "meth", "tbtc", "clbtc", "bbtc", "btcb", "lseth", "oseth", "wbnb", "jupsol"}


def crypto() -> tuple[dict, dict]:
    r = _get("https://api.coingecko.com/api/v3/coins/markets", params={
        "vs_currency": "usd", "order": "market_cap_desc", "per_page": 120, "page": 1,
        "price_change_percentage": "24h,7d,30d,1y"})
    rows = []
    for c in r.json():
        sym, name, px = (c.get("symbol") or "").lower(), c.get("name") or "", c.get("current_price") or 0
        p = lambda k: None if c.get(k) is None else round(float(c[k]), 2)
        m30, y1 = p("price_change_percentage_30d_in_currency"), p("price_change_percentage_1y_in_currency")
        stable = sym in STABLE or sym in RWA or (0.97 <= px <= 1.03 and abs(m30 or 0) < 1.5 and abs(y1 or 0) < 4)
        dup = sym in DUP_SYM or any(w in name.lower() for w in ("wrapped", "staked", "bridged", "restaked"))
        if not c.get("market_cap"):
            continue
        rows.append({"id": c["id"], "s": sym.upper(), "n": name, "p": px, "mc": c["market_cap"],
                     "d1": p("price_change_percentage_24h_in_currency"), "w1": p("price_change_percentage_7d_in_currency"),
                     "m1": m30, "y1": y1, "st": stable, "dup": dup})
    data = {"updated": datetime.now(timezone.utc).isoformat(timespec="minutes"), "items": rows,
            "source": "CoinGecko (API publique, usage personnel)"}
    return data, {"ok": bool(rows), "n": len(rows), "stable": sum(r["st"] for r in rows), "dup": sum(r["dup"] for r in rows)}


# ---------- composants des indices majeurs (cartes) ----------
WIKI = "https://en.wikipedia.org/wiki/"
COMP = [
    # id, libellé, zone, page, colonne ticker, colonne secteur, conversion ticker -> symbole Yahoo
    ("sp500", "S&P 500", "US", "List_of_S%26P_500_companies", "Symbol", "GICS Sector", lambda t: t.replace(".", "-")),
    ("sx5e", "Euro Stoxx 50", "EU", "EURO_STOXX_50", "Ticker", "Sector", lambda t: t),
    ("dax", "DAX 40", "EU", "DAX", "Ticker", "Prime Standard Sector", lambda t: t),
    ("cac", "CAC 40", "FR", "CAC_40", "Ticker", "Sector", lambda t: t),
    ("smi", "SMI", "CH", "Swiss_Market_Index", "Ticker", "Sector", lambda t: t + ".SW"),
    ("ftse", "FTSE 100", "UK", "FTSE_100_Index", "Ticker", "FTSE industry", lambda t: t.rstrip(".").replace(".", "-") + ".L"),
    ("hsi", "Hang Seng", "ASIA", "Hang_Seng_Index", "Ticker", "Sub-index", lambda t: t.split(":")[-1].strip().zfill(4) + ".HK"),
]
SECT_FR = {
    "information technology": "Technologie", "technology": "Technologie", "health care": "Santé", "healthcare": "Santé",
    "financials": "Finance", "finance": "Finance", "financial services": "Finance", "banks": "Banques",
    "consumer discretionary": "Consommation cyclique", "consumer staples": "Consommation de base",
    "communication services": "Communication", "industrials": "Industrie", "energy": "Énergie", "utilities": "Services publics",
    "real estate": "Immobilier", "materials": "Matériaux", "properties": "Immobilier", "commerce & industry": "Commerce et industrie",
    "insurance": "Assurance", "consumer services": "Consommation cyclique", "basic materials": "Matériaux",
    "telecommunications": "Communication", "consumer goods": "Consommation de base",
}


SECT_KW = [  # regroupement en grands secteurs quand la classification source est trop fine (ICB, Yahoo)
    ("Santé", ("pharma", "biotech", "health", "medical")), ("Finance", ("investment", "brokerage", "asset manag", "closed end")), ("Banques", ("bank",)), ("Assurance", ("insur", "reinsur")),
    ("Énergie", ("oil", "gas producer", "energy", "renewable", "coal")), ("Immobilier", ("real estate", "reit", "propert")),
    ("Services publics", ("utilit", "electricity", "water", "gas, water")),
    ("Technologie", ("software", "technolog", "semiconductor", "computer", "electronic equipment")),
    ("Communication", ("telecom", "media", "communication", "publishing", "broadcast")),
    ("Matériaux", ("mining", "metal", "chemical", "material", "paper", "steel", "precious")),
    ("Consommation de base", ("food", "beverage", "tobacco", "personal", "household", "staples", "defensive", "drug retail", "grocer")),
    ("Consommation cyclique", ("travel", "leisure", "auto", "apparel", "luxury", "cyclical", "consumer services", "homebuild", "retail", "house", "e-commerce", "apparel")),
    ("Industrie", ("industrial", "aerospace", "defense", "construction", "transport", "engineering", "support services", "machinery", "airline", "logistic")),
    ("Finance", ("investment", "financial", "asset", "brokerage", "exchange", "finance", "closed end")),
]


def _sector(v: str) -> str:
    v = str(v or "").strip()
    if not v or v.lower() == "nan":
        return "Autres"
    if v.lower() in SECT_FR:
        return SECT_FR[v.lower()]
    low = v.lower()
    return next((fr for fr, kws in SECT_KW if any(k in low for k in kws)), v)


def _constituents(page: str, tcol: str, scol: str, conv) -> list[tuple[str, str, str]]:
    import pandas as pd
    r = _get(WIKI + page)
    for t in pd.read_html(io.StringIO(r.text)):
        cols = [str(c) for c in t.columns]
        tc = next((c for c in cols if c.startswith(tcol)), None)
        sc = next((c for c in cols if c.startswith(scol)), None)
        nc = next((c for c in cols if c.split("[")[0] in ("Security", "Company", "Name")), None)
        if tc and sc and len(t) >= 15:
            t.columns = cols
            out, seen = [], set()
            for _, row in t.iterrows():
                tk = str(row[tc]).replace("\xa0", " ").strip()
                name = str(row[nc]) if nc else tk
                base = re.sub(r"\s*\((class|series)[^)]*\)", "", name, flags=re.I).strip().lower()
                if tk and tk.lower() != "nan" and base not in seen:  # une seule ligne par société (actions A / C…)
                    seen.add(base)
                    out.append((conv(tk), name, _sector(row[sc])))
            return out
    raise ValueError("tableau de composition introuvable")


def components(meta: dict, max_new: int = 900) -> tuple[dict, dict, dict]:
    """Composants, capitalisations (nombre d'actions × cours) et variations. meta = cache des nombres d'actions."""
    import yfinance as yf
    from concurrent.futures import ThreadPoolExecutor

    lists, errors = {}, []
    for cid, label, zone, page, tcol, scol, conv in COMP:
        try:
            lists[cid] = _constituents(page, tcol, scol, conv)
        except Exception as exc:
            errors.append(f"{cid}: {str(exc)[:80]}")
    symbols = sorted({s for l in lists.values() for s, _, _ in l})
    week = (date.today() - timedelta(days=7)).isoformat()
    stale = [s for s in symbols if meta.get(s, {}).get("at", "") < week][:max_new]

    def shares(s):
        try:
            fi = yf.Ticker(s).fast_info
            sh = fi.get("shares") or ((fi.get("marketCap") or 0) / (fi.get("lastPrice") or 1)) or None
            return s, sh
        except Exception:
            return s, None
    with ThreadPoolExecutor(8) as ex:
        for s, sh in ex.map(shares, stale):
            meta[s] = {"sh": sh, "at": date.today().isoformat()} if sh else {**meta.get(s, {}), "at": date.today().isoformat()}

    px = yf.download(symbols, period="13mo", interval="1d", group_by="ticker", auto_adjust=True, progress=False, threads=True)
    out, missing = [], 0
    for cid, label, zone, page, tcol, scol, conv in COMP:
        if cid not in lists:
            continue
        items = []
        for s, name, sec in lists[cid]:
            try:
                c = px[s]["Close"].dropna()
            except KeyError:
                c = []
            sh = (meta.get(s) or {}).get("sh")
            if len(c) < 5 or not sh:
                missing += 1
                continue
            last, end = float(c.iloc[-1]), c.index[-1]
            chg = lambda base: None if base is None or base == 0 else round((last / base - 1) * 100, 2)
            at = lambda d: float(c[c.index <= d].iloc[-1]) if (c.index <= d).any() else None
            prev_year = c[c.index.year < end.year]
            mc = last * sh / (100 if s.endswith(".L") else 1)  # Londres : cours en pence
            items.append({"s": s, "n": name[:40], "sec": sec, "mc": round(mc), "p": round(last, 2),
                          "d1": chg(float(c.iloc[-2])), "w1": chg(at(end - timedelta(days=7))),
                          "m1": chg(at(end - timedelta(days=30))), "ytd": chg(float(prev_year.iloc[-1]) if len(prev_year) else None),
                          "y1": chg(at(end - timedelta(days=365))), "at": end.strftime("%Y-%m-%d")})
        items.sort(key=lambda i: -i["mc"])
        cur = {"sp500": "USD", "smi": "CHF", "ftse": "GBP", "hsi": "HKD"}.get(cid, "EUR")
        out.append({"id": cid, "n": label, "zone": zone, "cur": cur, "items": items, "total": len(lists[cid])})
    data = {"updated": datetime.now(timezone.utc).isoformat(timespec="minutes"), "indices": out}
    return data, meta, {"ok": bool(out), "n": sum(len(i["items"]) for i in out), "missing": missing, "errors": errors}


# ---------- taux, liquidité, positionnement (vue macro) ----------
def _fred(sid: str, days: int = 800) -> list[tuple[str, float]]:
    start = (date.today() - timedelta(days=days)).isoformat()
    r = requests.get("https://fred.stlouisfed.org/graph/fredgraph.csv", params={"id": sid, "cosd": start}, timeout=60, headers={
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
        "Accept": "text/csv,*/*"})
    r.raise_for_status()
    out = []
    for row in csv.reader(io.StringIO(r.text)):
        try:
            out.append((row[0], float(row[1])))
        except (ValueError, IndexError):
            continue
    if not out:
        raise ValueError(f"FRED {sid} vide : {r.text[:80]!r}")
    return out


def _at(obs: list[tuple[str, float]], days: int) -> float | None:
    ref = (date.fromisoformat(obs[-1][0]) - timedelta(days=days)).isoformat()
    return next((v for d, v in reversed(obs) if d <= ref), None)


TENORS = [("3M", 0.25), ("1A", 1), ("2A", 2), ("5A", 5), ("10A", 10), ("30A", 30)]
US_IDS = {"3M": "DGS3MO", "1A": "DGS1", "2A": "DGS2", "5A": "DGS5", "10A": "DGS10", "30A": "DGS30"}
EU_IDS = {"3M": "SR_3M", "1A": "SR_1Y", "2A": "SR_2Y", "5A": "SR_5Y", "10A": "SR_10Y", "30A": "SR_30Y"}
CH_IDS = {"1A": "1J", "2A": "2J", "5A": "5J", "10A": "10J", "30A": "30J"}

LIQ = [
    # id FRED, libellé, unité, diviseur, explication
    ("RRPONTSYD", "Reverse repo de la Fed (ON RRP)", "Md$", 1, "Liquidité excédentaire placée à la Fed ; proche de zéro = coussin de liquidité épuisé"),
    ("RPONTSYD", "Repo de la Fed (facilité permanente)", "Md$", 1, "Recours des banques au financement de la Fed ; un pic signale une tension sur le repo"),
    ("WRESBAL", "Réserves des banques à la Fed", "Md$", 1000, "Baisse durable = liquidité en dollar plus rare"),
    ("WALCL", "Bilan de la Fed", "Md$", 1000, "Réduction du bilan (QT) ou expansion"),
    ("STLFSI4", "Indice de stress financier (Fed de St. Louis)", "", 1, "0 = normal ; au-dessus de 0 = stress supérieur à la moyenne"),
    ("BAMLH0A0HYM2", "Écart de crédit haut rendement US", "%", 1, "Prime de risque des obligations à haut rendement ; hausse rapide = aversion au risque"),
    ("DTWEXBGS", "Dollar pondéré par les échanges (Fed)", "", 1, "Indice large du dollar"),
]

COT = {"EUR": "099741", "JPY": "097741", "CHF": "092741", "GBP": "096742", "CAD": "090741", "AUD": "232741", "MXN": "095741", "NZD": "112741"}


UST = {"3M": "3 Mo", "1A": "1 Yr", "2A": "2 Yr", "5A": "5 Yr", "10A": "10 Yr", "30A": "30 Yr"}


def _treasury() -> dict:
    """Courbe US (par yields) publiée par le Trésor américain, sans FRED."""
    out = {t: [] for t in UST}
    y = date.today().year
    for yr in (y - 1, y):
        r = _get(f"https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/{yr}/all",
                 params={"type": "daily_treasury_yield_curve", "field_tdr_date_value": yr, "page": "", "_format": "csv"})
        for x in csv.DictReader(io.StringIO(r.text)):
            try:
                d = datetime.strptime(x["Date"], "%m/%d/%Y").date().isoformat()
            except Exception:
                continue
            for t, col in UST.items():
                if x.get(col) not in (None, "", "N/A"):
                    out[t].append((d, float(x[col])))
    out = {t: sorted(v) for t, v in out.items() if v}
    if not out:
        raise ValueError("CSV du Trésor vide")
    return out


def _nyfed_rp(kind: str) -> list:
    """Montants quotidiens acceptés aux opérations de pension de la Fed de New York (milliards USD)."""
    r = _get(f"https://markets.newyorkfed.org/api/rp/{kind}/all/results/last/400.json")
    j = r.json()
    ops = (j.get("repo") or {}).get("operations") or []
    if not ops:
        raise ValueError(f"réponse inattendue : {str(j)[:120]}")
    by = {}
    for o in ops:
        by[o["operationDate"]] = by.get(o["operationDate"], 0) + float(o.get("totalAmtAccepted") or 0) / 1e9
    return sorted(by.items())


YH = [("^VIX", "VIX (volatilité actions US)", "pts", "Peur sur les actions : > 25 = stress, < 15 = calme."),
      ("^MOVE", "MOVE (volatilité taux US)", "pts", "Volatilité implicite des Treasuries : > 120 = tension sur les taux, marges et collatéral."),
      ("DX-Y.NYB", "Indice dollar (DXY)", "pts", "Dollar fort = financement USD plus cher, pression sur les bases cross-currency."),
      ("HYG", "Obligations high yield (HYG)", "USD", "Prix de l'ETF high yield : une baisse marquée signale un écartement des spreads de crédit.")]


def _yahoo(sym: str) -> list:
    import yfinance as yf
    h = yf.Ticker(sym).history(period="2y", interval="1d", auto_adjust=False)["Close"].dropna()
    if h.empty:
        raise ValueError("aucune donnée")
    return [(i.date().isoformat(), float(v)) for i, v in h.items()]


def macro() -> tuple[dict, dict]:
    failed, curves, liq, cot = [], {}, [], []
    # Courbes
    try:
        _fred("DGS10", 30)  # test rapide : si FRED ne répond pas, on n'insiste pas
        fred_ok = True
    except Exception as exc:
        fred_ok = False
        failed.append(f"FRED indisponible : {str(exc)[:90]}")
    try:
        curves["USD"] = _treasury()
    except Exception as exc:
        failed.append(f"courbe USD (Trésor) : {str(exc)[:90]}")
        try:
            if not fred_ok:
                raise ValueError("FRED indisponible")
            curves["USD"] = {t: _fred(sid, 400) for t, sid in US_IDS.items()}
        except Exception as exc2:
            failed.append(f"courbe USD (FRED) : {str(exc2)[:90]}")
    try:
        key = "YC/B.U2.EUR.4F.G_N_A.SV_C_YM." + "+".join(EU_IDS.values())
        r = _get(f"https://data-api.ecb.europa.eu/service/data/{key}?lastNObservations=300&format=csvdata")
        by = {}
        for x in csv.DictReader(io.StringIO(r.text)):
            by.setdefault(x["DATA_TYPE_FM"], []).append((x["TIME_PERIOD"], float(x["OBS_VALUE"])))
        curves["EUR"] = {t: sorted(by[k]) for t, k in EU_IDS.items() if by.get(k)}
    except Exception as exc:
        failed.append(f"courbe EUR : {str(exc)[:90]}")
    try:
        # Taux au comptant (zéro-coupon) des emprunts de la Confédération ; l'ancien cube rendoblid s'arrête en juillet 2025
        r = _get("https://data.snb.ch/api/cube/rendeiduebd/data/csv/en",
                 params={"dimSel": "D0(CHF),D1(" + ",".join(CH_IDS.values()) + ")",
                         "fromDate": (date.today() - timedelta(days=420)).isoformat()})
        ch, seen = {}, set()
        for row in csv.reader([l for l in r.text.splitlines() if l.count(";") >= 3], delimiter=";"):
            row = [c.strip('"') for c in row]
            seen.add(row[1] + "/" + row[2])
            if row[1] == "CHF" and row[3]:
                try:
                    ch.setdefault(row[2], []).append((row[0], float(row[3])))
                except ValueError:
                    pass
        ch = {t: sorted(ch[k]) for t, k in CH_IDS.items() if ch.get(k)}
        if not ch:
            raise ValueError(f"aucune donnée, dimensions vues : {sorted(seen)[:12]}")
        curves["CHF"] = ch
    except Exception as exc:
        failed.append(f"courbe CHF : {str(exc)[:160]}")

    cv = {}
    for ccy, pts in curves.items():
        pts = {t: o for t, o in pts.items() if o}
        if not pts:
            continue
        cv[ccy] = {"at": max(o[-1][0] for o in pts.values()),
                   "pts": [{"t": t, "x": x, "v": pts[t][-1][1], "m1": _at(pts[t], 30), "y1": _at(pts[t], 365)} for t, x in TENORS if t in pts],
                   "h2": [v for _, v in pts.get("2A", [])[-260:]], "h10": [v for _, v in pts.get("10A", [])[-260:]]}

    def tenor(ccy, t, k="v"):
        return next((p[k] for p in cv.get(ccy, {}).get("pts", []) if p["t"] == t), None)
    spreads = []
    for a, b in (("USD", "EUR"), ("USD", "CHF"), ("EUR", "CHF")):
        v, m = tenor(a, "2A"), tenor(b, "2A")
        v1, m1 = tenor(a, "2A", "m1"), tenor(b, "2A", "m1")
        if v is not None and m is not None:
            spreads.append({"n": f"Écart 2 ans {a} – {b}", "v": round((v - m) * 100), "m1": None if v1 is None or m1 is None else round(((v - m) - (v1 - m1)) * 100)})
    for ccy in cv:
        v2, v10 = tenor(ccy, "2A"), tenor(ccy, "10A")
        a2, a10 = tenor(ccy, "2A", "m1"), tenor(ccy, "10A", "m1")
        if v2 is not None and v10 is not None:
            cv[ccy]["s210"] = round((v10 - v2) * 100)
            cv[ccy]["s210m1"] = None if a2 is None or a10 is None else round(((v10 - v2) - (a10 - a2)) * 100)

    # Liquidité et stress : FRED si joignable, sinon Fed de New York + Yahoo
    src = []
    if fred_ok:
        src += [(sid, label, unit, why, (lambda sid=sid, div=div: [(d, v / div) for d, v in _fred(sid, 800)])) for sid, label, unit, div, why in LIQ]
    else:
        src += [("RRP", "Reverse repo de la Fed (ON RRP)", "Md USD", "Liquidité excédentaire parquée à la Fed. Proche de 0 = coussin épuisé, les tensions repo deviennent plus probables.", lambda: _nyfed_rp("reverserepo")),
                ("SRF", "Repo permanent de la Fed (SRF)", "Md USD", "Recours au guichet repo de la Fed. Un montant élevé (fins de mois, de trimestre) = repo sous tension.", lambda: _nyfed_rp("repo"))]
    src += [(sym, label, unit, why, (lambda sym=sym: _yahoo(sym))) for sym, label, unit, why in YH]
    for sid, label, unit, why, fn in src:
        try:
            o = fn()
            last = o[-1][1]
            w1, m1, y1 = _at(o, 7), _at(o, 30), _at(o, 365)
            liq.append({"id": sid, "n": label, "u": unit, "why": why, "v": round(last, 2), "at": o[-1][0],
                        "w1": None if w1 is None else round(last - w1, 2), "m1": None if m1 is None else round(last - m1, 2),
                        "y1": None if y1 is None else round(last - y1, 2), "h": [round(v, 2) for _, v in o[-260:]]})
        except Exception as exc:
            failed.append(f"{sid} : {str(exc)[:80]}")

    # Positionnement CFTC (Traders in Financial Futures, futures seuls)
    try:
        codes = ",".join(f"'{c}'" for c in COT.values())
        since = (date.today() - timedelta(days=3 * 366)).isoformat()
        r = _get("https://publicreporting.cftc.gov/resource/gpe5-46if.json", params={
            "$where": f"cftc_contract_market_code in({codes}) AND report_date_as_yyyy_mm_dd >= '{since}'",
            "$order": "report_date_as_yyyy_mm_dd ASC", "$limit": 5000})
        rows = r.json()
        if not rows or "lev_money_positions_long" not in rows[0]:
            raise ValueError(f"champs inattendus : {sorted(rows[0])[:20] if rows else 'aucune ligne'}")
        by = {}
        for x in rows:
            by.setdefault(x["cftc_contract_market_code"], []).append(x)
        n = lambda x, k: float(x.get(k) or 0)
        for ccy, code in COT.items():
            h = by.get(code, [])
            if len(h) < 10:
                continue
            lev = [n(x, "lev_money_positions_long") - n(x, "lev_money_positions_short") for x in h]
            am = [n(x, "asset_mgr_positions_long") - n(x, "asset_mgr_positions_short") for x in h]
            lo, hi = min(lev), max(lev)
            cot.append({"c": ccy, "at": h[-1]["report_date_as_yyyy_mm_dd"][:10], "lev": round(lev[-1]), "levw": round(lev[-1] - lev[-2]),
                        "am": round(am[-1]), "oi": round(n(h[-1], "open_interest_all")),
                        "idx": round((lev[-1] - lo) / (hi - lo) * 100) if hi > lo else 50, "h": [round(v) for v in lev[-156:]]})
    except Exception as exc:
        failed.append(f"COT CFTC : {str(exc)[:160]}")

    # Baromètre de volatilité : structure par terme du VIX + volatilité réalisée des majeures FX
    vol = {"term": [], "fx": []}
    try:
        import math
        term = {}
        for sym, lab in (("^VIX9D", "9 j"), ("^VIX", "1 mois"), ("^VIX3M", "3 mois")):
            try:
                o = _yahoo(sym)
                term[lab] = o
                vol["term"].append({"t": lab, "v": round(o[-1][1], 2), "at": o[-1][0]})
            except Exception as exc:
                failed.append(f"{sym} : {str(exc)[:60]}")
        if "1 mois" in term and "3 mois" in term:
            m3 = dict(term["3 mois"])
            r = [(d, v / m3[d]) for d, v in term["1 mois"] if d in m3 and m3[d]]
            vol["ratio"] = round(r[-1][1], 3)
            vol["ratio_h"] = [round(v, 3) for _, v in r[-260:]]
        for sym, lab in (("EURUSD=X", "EUR/USD"), ("USDJPY=X", "USD/JPY"), ("USDCHF=X", "USD/CHF"), ("EURCHF=X", "EUR/CHF"),
                         ("GBPUSD=X", "GBP/USD"), ("AUDUSD=X", "AUD/USD"), ("USDCAD=X", "USD/CAD"), ("USDCNY=X", "USD/CNY")):
            try:
                o = _yahoo(sym)
                px = [v for _, v in o]
                ret = [math.log(px[i] / px[i - 1]) for i in range(1, len(px)) if px[i - 1] > 0 and px[i] > 0]
                def rv(seg):
                    m = sum(seg) / len(seg)
                    return math.sqrt(sum((x - m) ** 2 for x in seg) / (len(seg) - 1)) * math.sqrt(252) * 100
                roll = [rv(ret[i - 20:i]) for i in range(20, len(ret) + 1)]
                yr = roll[-252:]
                cur = roll[-1]
                vol["fx"].append({"c": lab, "at": o[-1][0], "v1m": round(cur, 2), "v3m": round(rv(ret[-63:]), 2),
                                  "pct": round(sum(1 for x in yr if x <= cur) / len(yr) * 100), "lo": round(min(yr), 2), "hi": round(max(yr), 2),
                                  "h": [round(x, 2) for x in yr]})
            except Exception as exc:
                failed.append(f"vol {sym} : {str(exc)[:60]}")
    except Exception as exc:
        failed.append(f"baromètre vol : {str(exc)[:80]}")

    data = {"updated": datetime.now(timezone.utc).isoformat(timespec="minutes"), "curves": cv, "spreads": spreads, "liq": liq, "cot": cot, "vol": vol}
    return data, {"ok": bool(cv or liq or cot), "curves": list(cv), "liq": len(liq), "cot": len(cot), "vol": len(vol["fx"]), "failed": failed}
