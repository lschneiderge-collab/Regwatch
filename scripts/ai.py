"""Analyse IA des publications réglementaires avec l'API Claude.

Pour chaque publication pas encore analysée : résumé en français, catégories,
niveau de priorité (0 à 3) pour les activités suivies (FX, dérivés, repo)
et motif. Sans clé API (secret ANTHROPIC_API_KEY), rien n'est fait :
le classement par mots-clés de fetch.py reste en place.
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timedelta, timezone

PROMPT_VERSION = 1

SYSTEM = """Tu es analyste en réglementation bancaire et financière pour un professionnel des marchés.
Tu reçois une liste de publications (titre, extrait, source, zone) issues de régulateurs ou de la presse.
Pour chacune, tu produis :
- "resume" : 1 à 2 phrases en français, factuelles, qui disent ce qui change ou ce qui est annoncé, pour qui, et la date d'effet si elle est donnée. N'invente rien : si l'extrait est vide ou vague, résume seulement le titre et dis que le détail n'est pas disponible.
- "categories" : 1 à 3 identifiants parmi la liste fournie, du plus pertinent au moins pertinent ; "other" seulement si aucun ne convient.
- "priorite" : pertinence pour les activités suivies décrites ci-dessous.
  3 = impact direct et concret (nouvelle règle, date d'application, obligation, sanction visant ces activités) ;
  2 = concerne ces activités mais de façon indirecte ou préparatoire (consultation, rapport, discours) ;
  1 = lien faible (marchés financiers en général) ;
  0 = sans rapport.
- "motif" : si priorite >= 2, quelques mots qui disent pourquoi (ex. « EMIR 3 : compte actif, échéance 2026 ») ; sinon chaîne vide.
Les publications de presse peuvent être imprécises ou promotionnelles : ne leur donne pas plus de priorité que leur contenu ne le justifie."""


def _schema(cat_ids: list[str]) -> dict:
    return {
        "type": "object",
        "properties": {
            "items": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string"},
                        "resume": {"type": "string"},
                        "categories": {"type": "array", "items": {"type": "string", "enum": cat_ids}},
                        "priorite": {"type": "integer", "enum": [0, 1, 2, 3]},
                        "motif": {"type": "string"},
                    },
                    "required": ["id", "resume", "categories", "priorite", "motif"],
                    "additionalProperties": False,
                },
            }
        },
        "required": ["items"],
        "additionalProperties": False,
    }


def enrich(items: list[dict], categories: list[dict], cfg: dict) -> dict:
    """Ajoute item["ai"] aux publications non analysées. Modifie items sur place."""
    if not os.environ.get("ANTHROPIC_API_KEY"):
        return {"active": False, "reason": "secret ANTHROPIC_API_KEY absent"}

    import anthropic

    client = anthropic.Anthropic()
    cat_ids = [c["id"] for c in categories] + ["other"]
    cat_list = "\n".join(f"- {c['id']} : {c['label']}" for c in categories) + "\n- other : Autres"
    system = f"{SYSTEM}\n\nActivités suivies :\n{cfg['focus']}\n\nCatégories disponibles :\n{cat_list}"

    cutoff = (datetime.now(timezone.utc) - timedelta(days=cfg.get("backlog_days", 30))).isoformat()
    todo = [i for i in items
            if i["d"] >= cutoff and (i.get("ai") or {}).get("v") != PROMPT_VERSION]
    todo = todo[: cfg.get("max_items_per_run", 80)]  # items est trié du plus récent au plus ancien
    by_id = {i["id"]: i for i in todo}
    size = cfg.get("batch_size", 20)
    done, errors, usage = 0, [], {"in": 0, "out": 0}

    for start in range(0, len(todo), size):
        batch = todo[start:start + size]
        payload = [{"id": i["id"], "titre": i["t"], "extrait": i["s"], "source": i["sn"],
                    "type": "régulateur" if i["ty"] == "official" else "presse", "zone": i["z"]}
                   for i in batch]
        try:
            response = client.beta.messages.create(
                model=cfg["model"],
                max_tokens=16000,
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
                output_config={
                    "effort": cfg.get("effort", "low"),
                    "format": {"type": "json_schema", "schema": _schema(cat_ids)},
                },
                system=system,
                messages=[{"role": "user", "content": json.dumps(payload, ensure_ascii=False)}],
            )
        except anthropic.AuthenticationError:
            return {"active": False, "reason": "clé API refusée", "done": done}
        except anthropic.APIStatusError as exc:
            errors.append(f"HTTP {exc.status_code}: {str(exc.message)[:120]}")
            if exc.status_code in (402, 403, 429):
                break  # crédit épuisé ou quota : inutile d'insister jusqu'au prochain passage
            continue
        except anthropic.APIConnectionError as exc:
            errors.append(f"connexion: {str(exc)[:120]}")
            continue

        usage["in"] += response.usage.input_tokens
        usage["out"] += response.usage.output_tokens
        if response.stop_reason in ("refusal", "max_tokens"):
            errors.append(f"lot ignoré ({response.stop_reason})")
            continue
        text = next((b.text for b in response.content if b.type == "text"), "")
        try:
            results = json.loads(text)["items"]
        except (json.JSONDecodeError, KeyError):
            errors.append("réponse illisible")
            continue
        for r in results:
            item = by_id.get(r["id"])
            if not item:
                continue
            cats = [c for c in r["categories"] if c in cat_ids][:3] or ["other"]
            item["ai"] = {"s": r["resume"].strip(), "c": cats, "p": int(r["priorite"]),
                          "w": r["motif"].strip(), "v": PROMPT_VERSION}
            done += 1

    pending = sum(1 for i in items if i["d"] >= cutoff and (i.get("ai") or {}).get("v") != PROMPT_VERSION)
    return {"active": True, "model": cfg["model"], "done": done, "pending": pending,
            "tokens": usage, "errors": errors[:5]}
