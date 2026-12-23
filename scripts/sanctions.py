"""Listes officielles de sanctions pour l'onglet Entreprises de GeoIntel.

  SECO   Suisse, liste complète (XML)
  UE     liste financière consolidée (CSV)
  OFAC   États-Unis, SDN et listes consolidées (CSV)

Seules les entités (sociétés, banques, organisations) sont gardées : pas de personnes
physiques, le dépôt étant public. Les radiations de la liste SECO sont retirées.
Écrit docs/data/sanctions.json (récrit seulement si une liste change) et
docs/data/sanctions_meta.json. Au plus une collecte par 20 heures.
"""
from __future__ import annotations

import csv
import io
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

import requests
from lxml import etree

DATA = Path(__file__).resolve().parent.parent / "docs" / "data"
OUT, META = DATA / "sanctions.json", DATA / "sanctions_meta.json"
UA = {"User-Agent": "Mozilla/5.0 (compatible; GeoIntel personal monitor)"}
OFAC = "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/"
EU = "https://webgate.ec.europa.eu/fsd/fsf/public/files/csvFullSanctionsList_1_1/content?token=dG9rZW4tMjAxNw"   # jeton public de la Commission
SECO = "https://www.sesam.search.admin.ch/sesam-search-web/pages/downloadXmlGesamtliste.xhtml?lang=en&action=downloadXmlGesamtlisteAction"
LISTS = {"seco": ("SECO (Suisse)", "https://www.sesam.search.admin.ch/sesam-search-web/pages/search.xhtml", 500),
         "eu": ("Union européenne", "https://data.europa.eu/data/datasets/consolidated-list-of-persons-groups-and-entities-subject-to-eu-financial-sanctions", 500),
         "ofac": ("OFAC (États-Unis)", "https://sanctionssearch.ofac.treas.gov/", 3000)}


def get(url: str) -> bytes:
    r = requests.get(url, headers=UA, timeout=90)
    r.raise_for_status()
    return r.content


def tidy(names) -> list[str]:
    out = {}
    for n in names:
        n = re.sub(r"\s+", " ", n or "").strip()
        if len(n) > 1:
            out.setdefault(n.lower(), n[:160])
    return list(out.values())[:40]


def seco() -> list[list]:
    root = etree.fromstring(get(SECO), etree.XMLParser(huge_tree=True, resolve_entities=False, no_network=True))
    prog = {}
    for p in root.iter("sanctions-program"):
        name = p.findtext("program-key[@lang='fre']") or p.findtext("program-key[@lang='eng']") or ""
        for s in p.findall("sanctions-set"):
            prog[s.get("ssid")] = name
    out = []
    for t in root.findall("target"):
        ent = t.find("entity")
        if ent is None:
            continue
        # du plus récent au plus ancien : la dernière inscription ou radiation décide
        last = next((m.get("modification-type") for m in sorted(t.findall("modification"), key=lambda m: m.get("publication-date") or "", reverse=True) if m.get("modification-type") in ("listed", "de-listed")), "listed")
        if last == "de-listed":
            continue
        names = []
        for nm in ent.iterfind("identity/name"):
            parts = nm.findall("name-part")
            names.append(" ".join(p.findtext("value") or "" for p in parts))
            if len(parts) == 1:
                names += [v.text for v in parts[0].findall("spelling-variant")]
        names = tidy(names)
        if names:
            out.append(["seco", t.get("ssid"), prog.get(t.findtext("sanctions-set-id"), ""), names])
    return out


def eu() -> list[list]:
    ents: dict[str, list] = {}
    for r in csv.DictReader(io.StringIO(get(EU).decode("utf-8-sig")), delimiter=";"):
        if r["Entity_SubjectType_ClassificationCode"] == "enterprise":
            e = ents.setdefault(r["Entity_LogicalId"], [r["Entity_EU_ReferenceNumber"] or r["Entity_LogicalId"], r["Entity_Regulation_Programme"], []])
            e[2].append(r["NameAlias_WholeName"])
    return [["eu", ref, prog, names] for ref, prog, raw in ents.values() if (names := tidy(raw))]


def ofac() -> list[list]:
    out: dict[str, list] = {}   # une entité peut figurer dans les deux fichiers
    for main, alt in (("SDN", "ALT"), ("CONS_PRIM", "CONS_ALT")):
        read = lambda n: csv.reader(io.StringIO(get(f"{OFAC}{n}.CSV").decode("utf-8", "replace")))
        aka: dict[str, list] = {}
        for r in read(alt):
            if len(r) > 3:
                aka.setdefault(r[0].strip(), []).append(r[3])
        for r in read(main):
            if len(r) > 3 and r[2].strip() == "-0-":   # ni personne, ni navire, ni avion
                names = tidy([r[1], *aka.get(r[0].strip(), [])])
                if names:
                    out.setdefault(r[0].strip(), ["ofac", r[0].strip(), r[3].strip().replace("] [", ", ").strip("[] "), names])
    return list(out.values())


def load(p: Path) -> dict:
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def main() -> int:
    now = datetime.now(timezone.utc)
    meta, old = load(META), load(OUT).get("rows", [])
    if old and meta.get("tried") and (now - datetime.fromisoformat(meta["tried"])).total_seconds() < 20 * 3600 and "--force" not in sys.argv:
        print("Sanctions : à jour")
        return 0
    rows, info = [], {}
    for k, fn in (("seco", seco), ("eu", eu), ("ofac", ofac)):
        prev = meta.get("lists", {}).get(k, {})
        try:
            got = fn()
            if len(got) < LISTS[k][2]:   # une liste tronquée ferait croire à une absence de sanction
                raise ValueError(f"liste incomplète : {len(got)} entités")
            info[k] = {"name": LISTS[k][0], "url": LISTS[k][1], "ok": True, "n": len(got), "at": now.isoformat(timespec="minutes")}
        except Exception as exc:
            got = [r for r in old if r[0] == k]
            info[k] = {"name": LISTS[k][0], "url": LISTS[k][1], "ok": False, "n": len(got), "at": prev.get("at"), "err": str(exc)[:120]}
        rows += sorted(got, key=lambda r: r[1])
    dump = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":"))
    if rows != old:
        OUT.write_text('{"rows":[\n' + ",\n".join(dump(r) for r in rows) + "\n]}\n", encoding="utf-8")   # une ligne par entité : historique git léger
    META.write_text(dump({"tried": now.isoformat(timespec="minutes"), "lists": info}), encoding="utf-8")
    print("Sanctions :", {k: (v["ok"], v["n"], v.get("err")) for k, v in info.items()}, f"{OUT.stat().st_size // 1024} Ko")
    return 0


if __name__ == "__main__":
    sys.exit(main())
