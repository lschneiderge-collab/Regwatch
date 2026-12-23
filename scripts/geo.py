"""Collecte OSINT géopolitique (application GeoIntel, docs/geo/).

Sources ouvertes, sans clé :
  GDELT 2.0       articles de presse en anglais, géolocalisés (fichiers toutes les 15 min)
  USGS            séismes de magnitude 5 et plus
  GDACS           alertes catastrophes (ONU / Commission européenne)
  NASA EONET      volcans et tempêtes
  State Dept.     conseils aux voyageurs américains (niveau 1 à 4 par pays)

Écrit docs/data/geo.json. Collecte incrémentale : chaque passage reprend là où
le précédent s'est arrêté. GEO_BACKFILL_H force la profondeur du premier passage.
"""
from __future__ import annotations

import calendar
import email.utils
import hashlib
import html
import io
import json
import math
import os
import re
import sys
import zipfile
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse

import requests

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "data" / "geo.json"
CFG = json.loads((ROOT / "config" / "geo.json").read_text(encoding="utf-8"))
GDELT = "https://storage.googleapis.com/data.gdeltproject.org/gdeltv2/"
UA = {"User-Agent": "Mozilla/5.0 (compatible; GeoIntel personal monitor)"}
NOW = datetime.now(timezone.utc)
STEP = timedelta(minutes=15)
MAX_CATCHUP_H = 24      # après une longue panne, on ne reprend pas plus loin
TREND_DAYS = 30
SAMPLES = 4
CAP = 12                # au-delà, l'app affiche « 12+ médias »


def rx(words: str) -> re.Pattern:
    return re.compile(r"\b(?:" + words + r")\b", re.I)


# Le titre décide de la catégorie, le premier motif qui correspond l'emporte.
# Le code CAMEO de GDELT seul est trop bruité (faits divers, sport, histoire).
LEXICON = [
    ("cyber", rx(r"cyber[- ]?(?:attacks?|espionage|warfare|operations?)|hackers?|ransomware|ddos|spyware")),
    ("sanctions", rx(r"sanctions?|sanctioned|embargo(?:es)?|export (?:controls?|bans?)|blacklist(?:s|ed)?|asset freeze|frozen assets|shadow fleet")),
    ("terror", rx(r"terror(?:ism|ists?)?|suicide (?:bomb\w*|attack)|jihadis?ts?|islamic state|isis|isil|al[- ]qaeda|boko haram|al[- ]shabaab|car bomb\w*|ied")),
    ("conflict", rx(r"air ?strikes?|drone (?:attacks?|strikes?)|drones?|missiles?|shelling|shelled|artillery|ceasefires?|cease-fire|truce|frontlines?|front lines?"
                    r"|offensive|invasion|insurgents?|rebels?|militants?|militias?|war|warfare|hostages?|gunmen|troops killed|soldiers? killed|bombardment|bombing|bombings|clashes|genocide|houthis?|hezbollah|hamas|m23|rsf")),
    ("unrest", rx(r"protests?|protesters?|protestors?|riots?|rioters?|demonstrators?|unrest|uprising|coup|martial law|curfew|general strike|tear gas")),
    ("posture", rx(r"troops|warships?|navy|naval|military|fighter jets?|aircraft carrier|nuclear (?:weapons?|test|deal|program\w*|sites?|submarine)|submarines?|airspace|army|armed forces|nato|mobili[sz]ation|blockade")),
]
NOISE = rx(r"star wars|box office|movie|film|films|trailer|nfl|nba|nhl|mlb|football|soccer|cricket|rugby|basketball|hockey|quarterback|coach|playoffs?|bowl|fantasy|video game|gaming"
           r"|world war|wwi|wwii|ww2|civil war era|anniversary|memorial|veterans?|museum|history|historic|obituary|review|recap|episode|season|concert|album|novel|book"
           r"|trade war|price war|bidding war|culture wars?|war of words|tug of war|war chest|war on (?:drugs|christmas|waste)|salvation army|horoscope|quiz|crossword|lottery"
           r"|army corps|navy federal|coupons?|recipes?|santa|dog|cat|show|drone show|photos?|stocks? to|shares of|market (?:size|report)|scholarship|graduates?"
           r"|podcasts?|home invasion|old navy|navy blue|medals?|lineage|hacks/hackers|editorial|opinion|letters? to the editor|winter storm|holiday storm|snow ?storm|fangirls"
           r"|heart attack|shark attack|cancer|tumou?r|nursing|teachers?|farm(?:ers)? sugar\w*|hall of fame|fraud crackdown|air show|airshow|christmas (?:lights?|gifts?|parade)")


def get(url: str, timeout: int = 40, tries: int = 3) -> requests.Response:
    err: Exception | None = None
    for _ in range(tries):
        try:
            r = requests.get(url, headers=UA, timeout=timeout)
            if r.status_code == 404:
                r.raise_for_status()
            r.raise_for_status()
            return r
        except requests.HTTPError as exc:
            if exc.response is not None and exc.response.status_code == 404:
                raise
            err = exc
        except requests.RequestException as exc:
            err = exc
    raise err  # type: ignore[misc]


def rows(content: bytes) -> list[list[str]]:
    with zipfile.ZipFile(io.BytesIO(content)) as z:
        text = z.read(z.namelist()[0]).decode("utf-8", "replace")
    return [line.split("\t") for line in text.split("\n") if line]


def categorize(title: str) -> str | None:
    if NOISE.search(title):
        return None
    return next((cat for cat, pat in LEXICON if pat.search(title)), None)


def norm(t: str) -> str:
    return re.sub(r"[^a-z0-9]", "", t.lower())[:70]


def short(s: str, n: int = 8) -> str:
    return hashlib.sha1(s.encode()).hexdigest()[:n]


def clean_title(t: str) -> str:
    t = re.sub(r"\s+", " ", html.unescape(html.unescape(t))).strip()
    t = re.sub(r"\s+[|–—-]\s+[^|–—]{2,40}$", "", t) if len(t) > 50 else t
    return t[:219] + "…" if len(t) > 220 else t


def best_place(events: list[list[str]], title: str, need_hostile: bool):
    """Choisit le lieu le plus plausible parmi ceux que GDELT a tirés de l'article.

    Renvoie (événement, vrai si le titre cite le lieu ou le pays)."""
    low = title.lower()
    best, top = None, -1.0
    for e in events:
        if not e[56] or not e[57] or e[53] not in CFG["fips"]:
            continue
        hostile = e[29] in ("3", "4")
        if need_hostile and not hostile:
            continue
        parts = [p.strip().lower() for p in e[52].split(",")]
        city = len(parts) > 1 and len(parts[0]) > 3 and parts[0] in low
        country = parts[-1] in low
        score = 6 * city + 4 * country + 2 * hostile + (e[51] in ("3", "4")) + min(int(e[31] or 0), 20) / 20
        if score > top:
            best, top = (e, city or country), score
    return best


def parse_slot(stamp: str) -> list[dict]:
    """Articles retenus dans un fichier de 15 minutes."""
    with ThreadPoolExecutor(max_workers=2) as pool:
        ev_raw, gkg_raw = pool.map(lambda k: get(f"{GDELT}{stamp}.{k}.zip").content, ("export.CSV", "gkg.csv"))
    seen_at = datetime.strptime(stamp, "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc)
    oldest = (seen_at - timedelta(days=3)).strftime("%Y%m%d")
    by_url: dict[str, list[list[str]]] = defaultdict(list)
    for r in rows(ev_raw):
        if len(r) >= 61 and r[1] >= oldest:   # écarte les faits anciens simplement rappelés
            by_url[r[60].strip()].append(r)
    out = []
    for g in rows(gkg_raw):
        url = g[4] if len(g) > 26 else ""
        if url not in by_url or not url.startswith(("https://", "http://")):
            continue
        m = re.search(r"<PAGE_TITLE>(.*?)</PAGE_TITLE>", g[-1])
        title = clean_title(m[1]) if m else ""
        cat = categorize(title) if len(title) > 20 else None
        if not cat:
            continue
        hit = best_place(by_url[url], title, cat in ("conflict", "terror", "unrest"))
        if not hit:
            continue
        e, sure = hit
        out.append({"t": title, "u": url, "dom": (urlparse(url).hostname or "").removeprefix("www."),
                    "d": seen_at.isoformat(timespec="minutes"), "cat": cat, "cc": CFG["fips"][e[53]][0],
                    "place": e[52].split(",")[0].strip(), "gt": int(e[51]),
                    "lat": round(float(e[56]), 3), "lon": round(float(e[57]), 3), "sure": sure})
    return out


def slots(last: str | None) -> list[str]:
    end = datetime.strptime(re.search(r"(\d{14})\.export", get(GDELT + "lastupdate.txt").text)[1],
                            "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc)
    hours = int(os.environ.get("GEO_BACKFILL_H") or 0)
    if last and not hours:
        start = max(datetime.fromisoformat(last) + STEP, end - timedelta(hours=MAX_CATCHUP_H))
    else:
        start = end - timedelta(hours=hours or CFG["backfill_hours"]) + STEP
    out = []
    while start <= end:
        out.append(start.strftime("%Y%m%d%H%M%S"))
        start += STEP
    return out


def update_news(old: dict) -> tuple[list[dict], dict, str | None, dict]:
    """Regroupe les articles par lieu, catégorie et jour UTC."""
    fresh_start = bool(os.environ.get("GEO_BACKFILL_H"))
    last = None if fresh_start else old.get("last")
    inc = {} if fresh_start else {i["id"]: i for i in old.get("incidents", [])}
    trend = {} if fresh_start else old.get("trend", {})
    todo = slots(last)
    arts, failed = [], 0

    def one(stamp):
        try:
            return parse_slot(stamp)
        except Exception as exc:  # un fichier manquant ne bloque pas les autres
            print(f"  GDELT {stamp}: {str(exc)[:120]}")
            return None

    with ThreadPoolExecutor(max_workers=4) as pool:
        for res in pool.map(one, todo):
            if res is None:
                failed += 1
            else:
                arts += res
    if todo and failed == len(todo):
        raise RuntimeError("aucun fichier GDELT lisible")

    for a in arts:
        day = a["d"][:10]
        key = short(f"{a['cat']}|{a['cc']}|{a['place']}|{round(a['lat'], 1)}|{round(a['lon'], 1)}|{day}", 10)
        i = inc.setdefault(key, {"id": key, "cat": a["cat"], "cc": a["cc"], "place": a["place"], "gt": a["gt"],
                                 "lat": a["lat"], "lon": a["lon"], "d0": a["d"], "d": a["d"], "n": 0,
                                 "sure": False, "dom": [], "ti": [], "a": []})
        h = short(norm(a["t"]))
        if any(x["u"] == a["u"] for x in i["a"]):
            continue
        i["n"] += 1
        i["d"], i["d0"] = max(i["d"], a["d"]), min(i["d0"], a["d"])
        i["sure"] = i["sure"] or a["sure"]
        if a["dom"] not in i["dom"] and len(i["dom"]) < CAP:
            i["dom"].append(a["dom"])
        if h not in i["ti"]:   # une même dépêche reprise partout ne compte qu'une fois
            if len(i["ti"]) < CAP:
                i["ti"].append(h)
            # titres citant le lieu d'abord, puis les plus récents
            i["a"].append({k: a[k] for k in ("t", "u", "dom", "d", "sure")})
            i["a"].sort(key=lambda x: (x["sure"], x["d"]), reverse=True)
            del i["a"][SAMPLES:]
        c = trend.setdefault(day, {})
        c[a["cc"]] = c.get(a["cc"], 0) + 1

    cutoff = (NOW - timedelta(days=CFG["keep_days"])).isoformat()
    items = [i for i in inc.values() if i["d"] >= cutoff]
    for i in items:
        i["src"] = min(len(i["dom"]), len(i["ti"]))
    # au-delà du plafond, on sacrifie d'abord les articles isolés dont le lieu n'est pas cité
    items.sort(key=lambda i: (i["src"] > 1 or i["sure"], i["d"]), reverse=True)
    items = sorted(items[:CFG["max_incidents"]], key=lambda i: i["d"], reverse=True)
    trend = {d: trend[d] for d in sorted(trend)[-TREND_DAYS:]}
    done = datetime.strptime(todo[-1], "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc).isoformat() if todo else last
    st = {"ok": True, "n": len(arts), "files": len(todo), "failed": failed}
    return items, trend, done, st


def country_risk(trend: dict) -> dict:
    """Part de chaque pays dans l'actualité retenue : dernier jour complet contre les jours précédents.

    Rapporté au volume mondial pour ne pas confondre une alerte et un creux de week-end."""
    today = NOW.date().isoformat()
    # le plus ancien jour est en général incomplet (collecte commencée en cours de journée)
    days = [d for d in sorted(trend) if d < today][1:]
    if len(days) < 4:
        return {}
    ref, base = days[-1], days[-8:-1]
    tot = {d: sum(trend[d].values()) or 1 for d in days}
    out = {}
    for cc in {c for d in days for c in trend[d]}:
        n = trend[ref].get(cc, 0)
        mean = sum(trend[d].get(cc, 0) / tot[d] for d in base) / len(base)
        expected = mean * tot[ref]
        if n + expected < 10:   # trop peu d'articles pour parler de tendance
            continue
        out[cc] = {"n": n, "x": round((n + 2) / (expected + 2), 2), "day": ref}
    return out


def quakes() -> list[dict]:
    data = get("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson").json()
    out = []
    for f in data["features"]:
        p, (lon, lat, depth) = f["properties"], f["geometry"]["coordinates"][:3]
        if (p.get("mag") or 0) < 5:
            continue
        lvl = {"red": 3, "orange": 3, "yellow": 2}.get(p.get("alert") or "", 2 if p["mag"] >= 6 else 1)
        out.append({"id": "q" + f["id"], "k": "Séisme", "t": f"Séisme M{p['mag']:.1f} – {p.get('place') or ''}", "lvl": lvl,
                    "d": datetime.fromtimestamp(p["time"] / 1000, timezone.utc).isoformat(timespec="minutes"),
                    "lat": round(lat, 3), "lon": round(lon, 3), "u": p["url"], "s": f"Profondeur {depth:.0f} km", "src": "USGS"})
    return out


GDACS_TYPES = {"EQ": "Séisme", "TC": "Cyclone", "FL": "Inondation", "VO": "Volcan", "DR": "Sécheresse", "WF": "Feu"}


def gdacs() -> list[dict]:
    import feedparser
    feed = feedparser.parse(get("https://www.gdacs.org/xml/rss.xml").content)
    if not feed.entries:
        raise ValueError("flux vide")
    out = []
    for e in feed.entries:
        lvl = {"green": 1, "orange": 2, "red": 3}.get((e.get("gdacs_alertlevel") or "").lower(), 1)
        kind = e.get("gdacs_eventtype", "")
        if kind == "EQ" or lvl < 2:   # séismes : USGS ; alertes vertes : sans portée
            continue
        lat, lon = e.get("geo_lat"), e.get("geo_long")
        if not lat or not lon:
            coords = (e.get("where") or {}).get("coordinates")
            if not coords:
                continue
            lon, lat = coords[:2]
        # une crise en cours garde sa date de début dans pubDate : on prend la dernière mise à jour
        mod = e.get("gdacs_datemodified")
        when = email.utils.parsedate(mod) if mod else e.get("published_parsed")
        out.append({"id": "g" + short(e.get("id") or e.link), "k": GDACS_TYPES.get(kind, "Alerte"),
                    "t": re.sub(r"\s+", " ", e.title)[:220], "lvl": lvl,
                    "d": datetime.fromtimestamp(calendar.timegm(when), timezone.utc).isoformat(timespec="minutes") if when else NOW.isoformat(timespec="minutes"),
                    "lat": round(float(lat), 3), "lon": round(float(lon), 3), "u": e.link, "s": "", "src": "GDACS"})
    return out


def eonet() -> list[dict]:
    data = get("https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=14&category=volcanoes,severeStorms").json()
    out = []
    for e in data["events"]:
        pts = [g for g in e.get("geometry", []) if g.get("type") == "Point"]
        if not pts:
            continue
        g = max(pts, key=lambda x: x["date"])
        kind = "Volcan" if e["categories"][0]["id"] == "volcanoes" else "Tempête"
        url = (e.get("sources") or [{}])[0].get("url") or e.get("link", "")
        out.append({"id": "e" + e["id"], "k": kind, "t": e["title"][:220], "lvl": 1,
                    "d": datetime.fromisoformat(g["date"].replace("Z", "+00:00")).isoformat(timespec="minutes"),
                    "lat": round(g["coordinates"][1], 3), "lon": round(g["coordinates"][0], 3), "u": url, "s": "", "src": "NASA EONET"})
    return out


ALIASES = {"burma": "MM", "north korea": "KP", "south korea": "KR", "russia": "RU", "democratic republic of the congo": "CD",
           "republic of the congo": "CG", "cote d ivoire": "CI", "ivory coast": "CI", "turkey": "TR", "turkiye": "TR", "czech republic": "CZ", "czechia": "CZ",
           "the bahamas": "BS", "the gambia": "GM", "the kyrgyz republic": "KG", "kyrgyz republic": "KG", "timor leste": "TL", "cabo verde": "CV",
           "eswatini": "SZ", "north macedonia": "MK", "micronesia": "FM", "israel": "IL", "vietnam": "VN", "laos": "LA", "brunei": "BN", "syria": "SY",
           "united kingdom": "GB", "sao tome and principe": "ST", "macau": "MO", "hong kong": "HK", "mainland china": "CN", "china": "CN"}


def fold(s: str) -> str:
    import unicodedata
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z]+", " ", s).strip()


def advisories() -> dict:
    import feedparser
    feed = feedparser.parse(get("https://travel.state.gov/_res/rss/TAsTWs.xml").content)
    names = {fold(v[2]): v[0] for v in CFG["fips"].values()} | ALIASES
    out = {}
    for e in feed.entries:
        m = re.match(r"(.+?)\s*(?:Travel Advisory)?\s*[-–:]\s*Level\s*([1-4])", e.title, re.I)
        if not m:
            continue
        cc = names.get(fold(re.sub(r"\(.*?\)|Travel Advisory", "", m[1])))
        if cc:
            out[cc] = {"l": int(m[2]), "u": e.link}
    if len(out) < 50:
        raise ValueError(f"format inattendu : {len(out)} pays reconnus sur {len(feed.entries)}")
    return out


def km(a, b, c, d) -> float:
    a, b, c, d = map(math.radians, (a, b, c, d))
    h = math.sin((c - a) / 2) ** 2 + math.cos(a) * math.cos(c) * math.sin((d - b) / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


def main() -> int:
    try:
        old = json.loads(OUT.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        old = {}
    prev = {s["id"]: s for s in old.get("status", [])}
    status = []

    def run(sid, name, url, fn, fallback):
        """Une source en panne garde ses dernières données et ne bloque pas les autres."""
        s = {"id": sid, "name": name, "url": url}
        try:
            res = fn()
            s.update(ok=True, n=len(res), last_ok=NOW.isoformat(timespec="minutes"))
        except Exception as exc:
            res = fallback
            s.update(ok=False, err=str(exc)[:160])
            if prev.get(sid, {}).get("last_ok"):
                s["last_ok"] = prev[sid]["last_ok"]
        status.append(s)
        return res

    keep = lambda src: [h for h in old.get("hazards", []) if h["src"] == src]
    base = (old.get("incidents", []), old.get("trend", {}), old.get("last"), {})
    items, trend, last, info = run("gdelt", "GDELT 2.0", "https://www.gdeltproject.org/", lambda: update_news(old), base)
    status[-1].update(info or {})
    hazards = run("usgs", "USGS", "https://earthquake.usgs.gov/", quakes, keep("USGS")) \
        + run("gdacs", "GDACS", "https://www.gdacs.org/", gdacs, keep("GDACS")) \
        + run("eonet", "NASA EONET", "https://eonet.gsfc.nasa.gov/", eonet, keep("NASA EONET"))
    adv = run("state", "US State Department", "https://travel.state.gov/", advisories, old.get("advisories", {}))
    hazards.sort(key=lambda h: h["d"], reverse=True)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({
        "updated": NOW.isoformat(timespec="minutes"), "last": last, "categories": CFG["categories"],
        "chokepoints": CFG["chokepoints"], "chokepoint_km": CFG["chokepoint_km"],
        "iso": {v[1]: v[0] for v in CFG["fips"].values() if v[1]},
        "incidents": items, "hazards": hazards, "advisories": adv, "trend": trend, "risk": country_risk(trend),
        "status": status}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"GeoIntel : {len(items)} dossiers, {len(hazards)} catastrophes, {len(adv)} pays · {OUT.stat().st_size // 1024} Ko")
    for s in status:
        print("  " + ("✓" if s["ok"] else "✗"), s["id"], s.get("n", ""), s.get("err", ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
