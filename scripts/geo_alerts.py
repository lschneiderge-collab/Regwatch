"""Alertes GeoIntel via ntfy, sur le même canal que RegWatch (secret NTFY_TOPIC).

Une alerte exige deux choses : une hausse anormale du nombre d'articles ET un fait
contrôlé par l'IA, situé avec certitude et repris par plusieurs médias. Une seule
alerte par pays ou détroit et par jour.

Secret facultatif GEO_COUNTRIES (« UA,TW,LB ») : pays suivis, avec des seuils plus
bas. Le dépôt étant public, cette liste n'est écrite nulle part, et l'historique des
envois (docs/data/geo_alerts.json) ne contient que des empreintes illisibles sans le canal.
"""
from __future__ import annotations

import hashlib
import hmac
import os
import re
from collections import defaultdict
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

APP = "https://lschneiderge-collab.github.io/Regwatch/geo/"
# hausse minimale, articles du jour, médias distincts pour le fait principal
WATCHED, OTHERS, STRAIT = (1.8, 8, 3), (2.5, 15, 5), (2.0, 8, 3)
PER_RUN, PER_DAY = 4, 8
FR = {"conflict": "Conflit armé", "terror": "Terrorisme", "unrest": "Troubles", "posture": "Militaire", "sanctions": "Sanctions", "cyber": "Cyber"}


def surge(today: dict, before: list[dict], key) -> tuple[int, float]:
    """Articles du jour et rapport à l'habitude, en part du total : une journée entamée se compare ainsi à des jours entiers."""
    n, total = today.get(key, 0), sum(today.values()) or 1
    share = sum(d.get(key, 0) / (sum(d.values()) or 1) for d in before) / len(before)
    return n, (n + 2) / (share * total + 2)


def fix(i: dict) -> dict:
    """Événement avec les corrections de l'IA."""
    ai = i.get("ai") or {}
    return {**i, **{k: ai[k] for k in ("cat", "cc", "place", "gt", "lat", "lon", "sure") if k in ai}} if ai.get("r") else i


def find(items: list[dict], hazards: list[dict], trend: dict, straits: list[dict], radius: float, km, watched: set, now: datetime) -> list[dict]:
    """Alertes possibles, les plus importantes d'abord."""
    today = now.date().isoformat()
    days = [d for d in sorted(trend) if d < today][1:][-7:]   # le plus ancien jour est en général incomplet
    seen = [fix(i) for i in items if (i.get("ai") or {}).get("r", 1)]
    solid = [i for i in seen if i.get("ai") and i["sure"] and i["d0"][:10] == today]
    top = lambda l: max(l, key=lambda i: (i["src"], i["n"]), default=None)
    out = []
    if len(days) >= 4 and trend.get(today):
        for cc in trend[today]:
            x0, n0, src0 = WATCHED if cc in watched else OTHERS
            n, x = surge(trend[today], [trend[d] for d in days], cc)
            best = top([i for i in solid if i["cc"] == cc])
            if n >= n0 and x >= x0 and best and best["src"] >= src0:
                out.append({"key": f"cc|{cc}|{today}", "cc": cc, "x": x, "n": n, "i": best, "w": cc in watched})
        # détroits : mêmes règles, sur les événements situés plus précisément qu'un pays entier
        per: dict = defaultdict(lambda: defaultdict(int))
        for i in seen:
            if i["gt"] != 1:
                for s in straits:
                    if km(s["lat"], s["lon"], i["lat"], i["lon"]) <= radius:
                        per[i["d0"][:10]][s["id"]] += i["n"]
        for s in straits:
            counts = [per[d].get(s["id"], 0) / (sum(trend[d].values()) or 1) for d in days]
            total = sum(trend[today].values())
            n = per[today].get(s["id"], 0)
            x = (n + 2) / (sum(counts) / len(counts) * total + 2)
            best = top([i for i in solid if i["gt"] != 1 and km(s["lat"], s["lon"], i["lat"], i["lon"]) <= radius])
            if x >= STRAIT[0] and n >= STRAIT[1] and best and best["src"] >= STRAIT[2]:
                out.append({"key": f"pass|{s['id']}|{today}", "s": s, "x": x, "n": n, "i": best, "w": True})
    out.sort(key=lambda a: (not a["w"], -a["x"]))
    fresh = (now - timedelta(hours=24)).isoformat()
    red = [{"key": f"haz|{h['id']}", "h": h} for h in hazards if h["lvl"] >= 3 and h["d"] >= fresh]
    # un même fait ne part pas deux fois (pays et détroit)
    used, uniq = set(), []
    for a in red + out:
        k = a["i"]["id"] if "i" in a else a["key"]
        if k not in used:
            used.add(k)
            uniq.append(a)
    return uniq


def text(a: dict, name) -> tuple[str, str, str]:
    """Titre, message et lien."""
    if "h" in a:
        h = a["h"]
        return f"{h['k']} : alerte rouge", f"{h['t']}\nSource : {h['src']}", h["u"]
    i = a["i"]
    where = a["s"]["name"] if "s" in a else name(a["cc"])
    head = i["ai"].get("t") or i["a"][0]["t"]
    art = next((x for x in i["a"] if not x.get("x")), i["a"][0])
    msg = (f"{head}\n\n{FR.get(i['cat'], i['cat'])} · {'12+' if i['src'] >= 12 else i['src']} médias\n"
           f"{a['n']} articles aujourd'hui, ×{a['x']:.1f} par rapport à l'habitude.\n{art['dom']} : {art['u']}\n\nTri automatique : ouvre l'article avant de conclure.")
    return f"{where} : activité inhabituelle", msg, APP + (f"?pays={a['cc']}" if "cc" in a else "")


def run(items, hazards, trend, cfg, km, state: dict, now: datetime, push) -> tuple[dict, dict]:
    topic = os.environ.get("NTFY_TOPIC", "").strip()
    if not topic:
        return state, {"ok": False, "err": "secret NTFY_TOPIC absent", "n": 0}
    names = {v[0]: v[2] for v in cfg["fips"].values()}
    watched = {c for c in re.split(r"[^A-Z]+", os.environ.get("GEO_COUNTRIES", "").upper()) if c in names}
    try:
        from babel import Locale
        fr = Locale("fr").territories
    except ImportError:
        fr = {}
    mark = lambda k: hmac.new(topic.encode(), k.encode(), hashlib.sha256).hexdigest()[:16]
    day = now.date().isoformat()
    sent = {k: d for k, d in state.get("sent", {}).items() if d >= (now - timedelta(days=30)).date().isoformat()}
    todo = [a for a in find(items, hazards, trend, cfg["chokepoints"], cfg["chokepoint_km"], km, watched, now) if mark(a["key"]) not in sent]
    n, lost = 0, False
    if not state.get("welcome"):   # première activation : un seul message, sans rattraper l'actualité en cours
        if push(topic, "GeoIntel connecté", "Tu seras prévenu quand un pays ou un détroit s'emballe, et pour les catastrophes en alerte rouge.\n"
                + ("Tes pays suivis ont des seuils plus bas." if watched else "Aucun pays suivi : seules les fortes hausses déclenchent une alerte."), 3, APP, ["world_map"]):
            state = {**state, "welcome": day}
            sent.update({mark(a["key"]): day for a in todo})
        else:
            lost = True
    else:
        night = not 7 <= now.astimezone(ZoneInfo("Europe/Zurich")).hour < 22
        room = max(0, min(PER_RUN, PER_DAY - sum(d == day for d in sent.values())))
        for a in todo[:room]:
            title, msg, url = text(a, lambda cc: fr.get(cc) or names.get(cc, cc))
            if push(topic, title, msg, 2 if night else 4, url, ["world_map"]):   # la nuit : sans son
                sent[mark(a["key"])] = day
                n += 1
            else:
                lost = True
    return {**state, "sent": sent}, {"ok": not lost, "n": n, "watched": bool(watched), **({"err": "ntfy n'a pas accepté le message"} if lost else {})}
