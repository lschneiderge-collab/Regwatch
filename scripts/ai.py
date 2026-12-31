"""Analyse IA des publications réglementaires.

Pour chaque publication pas encore analysée : résumé en français, catégories,
priorité de 0 à 3 pour les activités suivies (FX, dérivés, repo) et motif.

Fournisseur par défaut : offre gratuite de Google Gemini (secret GEMINI_API_KEY).
Si la limite gratuite est atteinte, les publications restantes attendent la
collecte suivante. Version 2 : date d'effet, processus touchés, action attendue.

Option : fournisseur "anthropic" (API Claude, payante à l'usage) si le secret
ANTHROPIC_API_KEY existe et que config/ai.json le demande.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import time
from datetime import datetime, timedelta, timezone

import requests

PROMPT_VERSION = 3
PROCESSES = ["confirmation", "reporting", "marges", "reglement", "collateral", "valorisation", "liquidite", "kyc", "aucun"]
GITHUB_MODELS_URL = "https://models.github.ai/inference/chat/completions"
# Ancien point d'accès (Azure), accepte aussi le jeton GitHub ; noms de modèles sans préfixe « openai/ »
GITHUB_MODELS_FALLBACK = "https://models.inference.ai.azure.com/chat/completions"

SYSTEM = """Tu es analyste en réglementation bancaire et financière pour un professionnel des marchés.
Tu reçois une liste JSON de publications (id, titre, extrait, source, zone) issues de régulateurs ou de la presse.
Pour chacune, tu produis :
- "resume" : 1 à 2 phrases en français, factuelles, qui disent ce qui change ou ce qui est annoncé, pour qui, et la date d'effet si elle est donnée. N'invente rien : si l'extrait est vide ou vague, résume seulement le titre et dis que le détail n'est pas disponible.
- "categories" : 1 à 3 identifiants parmi la liste fournie, du plus pertinent au moins pertinent ; "other" seulement si aucun ne convient.
- "priorite" : pertinence pour les activités suivies décrites ci-dessous.
  3 = impact direct et concret (nouvelle règle, date d'application, obligation, sanction visant ces activités) ;
  2 = concerne ces activités mais de façon indirecte ou préparatoire (consultation, rapport, discours) ;
  1 = lien faible (marchés financiers en général) ;
  0 = sans rapport.
- "motif" : si priorite >= 2, quelques mots qui disent pourquoi (ex. « EMIR 3 : compte actif ») ; sinon chaîne vide.
- "date_effet" : date d'entrée en vigueur ou d'échéance au format AAAA-MM-JJ si elle figure dans le titre ou l'extrait (AAAA-MM-01 si seul le mois est donné) ; sinon chaîne vide. Jamais la date de publication ou du communiqué lui-même. Ne devine jamais une date.
- "processus" : processus opérationnels touchés, parmi : confirmation (confirmation et affirmation des opérations), reporting (déclarations aux référentiels centraux, EMIR, CFTC, SFTR), marges (appels de marge, IM/VM, CCP), reglement (règlement-livraison, CLS, T+1, échecs), collateral (gestion du collatéral, haircuts), valorisation (prix, courbes, indices de référence), liquidite (financement, LCR, marché monétaire), kyc (onboarding, LBC/FT) ; ["aucun"] si rien de concret.
- "action" : si priorite >= 2, l'action concrète attendue d'une équipe opérations FX / dérivés, en une phrase courte commençant par un verbe (ex. « Vérifier l'impact sur les cut-offs de confirmation ») ; sinon chaîne vide. N'invente pas d'obligation absente du texte : si le texte ne permet pas de conclure, écris « Lire le texte pour évaluer l'impact ».
- "ancien" : true si la publication n'est pas une actualité mais un document ou un article ancien remis en ligne ou réindexé : programme de travail, priorités, rapport ou consultation d'une année révolue (ex. « programme de travail 2018-2019 », « priorités 2021-2022 »), page datée de plus de 6 mois avant la date du jour indiquée. false pour une actualité récente, même si elle parle d'un texte ancien (ex. une révision annoncée aujourd'hui d'une règle de 2018, un bilan annuel publié en fin d'année). En cas de doute : false.
Les publications de presse peuvent être imprécises ou promotionnelles : ne leur donne pas plus de priorité que leur contenu ne le justifie.
Réponds uniquement avec un objet JSON de la forme {"items": [{"id": ..., "resume": ..., "categories": [...], "priorite": 0, "motif": ..., "date_effet": "", "processus": [...], "action": "", "ancien": false}]}, un élément par publication reçue."""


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
                        "date_effet": {"type": "string"},
                        "processus": {"type": "array", "items": {"type": "string", "enum": PROCESSES}},
                        "action": {"type": "string"},
                        "ancien": {"type": "boolean"},
                    },
                    "required": ["id", "resume", "categories", "priorite", "motif", "date_effet", "processus", "action", "ancien"],
                    "additionalProperties": False,
                },
            }
        },
        "required": ["items"],
        "additionalProperties": False,
    }


class StopRun(Exception):
    """Limite gratuite atteinte ou accès refusé : on arrête jusqu'à la prochaine collecte."""


def _parse(text: str) -> list[dict]:
    text = text.strip()
    if not text.startswith("{"):  # certains modèles entourent le JSON de ```json … ```
        m = re.search(r"\{.*\}", text, re.S)
        text = m.group(0) if m else text
    obj = json.loads(text)
    return obj["items"] if "items" in obj else [obj]


GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"


class GitHubModels:
    """Client « chat/completions » compatible OpenAI (Gemini gratuit ; GitHub Models fermé le 30.07.2026)."""
    url = GITHUB_MODELS_URL
    key_env, models_key, default_models = "GITHUB_TOKEN", "github_models", ["openai/gpt-4.1-mini"]
    missing = "jeton GITHUB_TOKEN absent (lancer depuis GitHub Actions)"

    def __init__(self, cfg: dict):
        self.token = os.environ.get(self.key_env)
        self.models = list(cfg.get(self.models_key, self.default_models))
        self.name = self.models[0]
        self.endpoint = self.url

    def available(self) -> str | None:
        return None if self.token else self.missing

    def _post(self, body: dict) -> requests.Response:
        """POST qui suit les redirections en restant un POST (requests les transforme en GET)."""
        url = self.endpoint
        if url == GITHUB_MODELS_FALLBACK:
            body = {**body, "model": body["model"].split("/")[-1]}
        headers = {"Authorization": f"Bearer {self.token}", "Accept": "application/vnd.github+json",
                   "Content-Type": "application/json", "X-GitHub-Api-Version": "2022-11-28"}
        for _ in range(4):
            r = requests.post(url, json=body, headers=headers, timeout=120, allow_redirects=False)
            if r.status_code in (301, 302, 303, 307, 308) and r.headers.get("location"):
                url = requests.compat.urljoin(url, r.headers["location"])
                self.redirected = url
                continue
            return r
        return r

    def ask(self, system: str, user: str, schema: dict) -> tuple[list[dict], dict]:
        for model in list(self.models):
            body = {
                "model": model,
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
                "temperature": 0.1,
                "response_format": {"type": "json_schema",
                                    "json_schema": {"name": "analyse", "strict": True, "schema": schema}},
            }
            for attempt in range(4):
                r = self._post(body)
                if r.status_code == 400 and "response_format" in body and body["response_format"]["type"] == "json_schema":
                    body["response_format"] = {"type": "json_object"}  # modèle sans schéma strict
                    continue
                if r.status_code in (500, 502, 503, 504) and attempt < 2:
                    time.sleep(20 * (attempt + 1))  # surcharge passagère du modèle
                    continue
                break
            if r.status_code in (500, 502, 503, 504) and model != self.models[-1]:
                continue  # toujours surchargé : modèle suivant pour ce lot
            if r.status_code in (404, 410) or (r.status_code == 400 and "model" in r.text.lower()):
                self.quota_msgs = getattr(self, "quota_msgs", []) + [f"{model} retiré (HTTP {r.status_code}) : {r.text[:160]}"]
                self.models.remove(model)  # modèle retiré du catalogue : on passe au suivant
                continue
            if r.status_code in (401, 403):
                raise StopRun(f"accès refusé ({r.status_code}) : clé {self.key_env} invalide ou sans droits")
            if r.status_code == 429:
                # quota propre à chaque modèle : on passe au suivant, arrêt quand tous sont épuisés
                self.quota_msgs = getattr(self, "quota_msgs", []) + [f"{model} : {r.text[:160]}"]
                self.models.remove(model)
                continue
            if r.status_code >= 400:
                raise ValueError(f"HTTP {r.status_code} : {r.text[:200]}")
            try:
                data = r.json()
            except ValueError:
                if self.endpoint == GITHUB_MODELS_URL:
                    self.endpoint = GITHUB_MODELS_FALLBACK  # réponse anormale : on bascule d'accès
                    return self.ask(system, user, schema)
                raise ValueError(f"réponse non JSON (HTTP {r.status_code}, {r.headers.get('content-type')}, url {r.url}, redirigé {getattr(self, 'redirected', None)}) : {r.text[:200]!r}")
            self.name = model + (" (accès Azure)" if getattr(self, "endpoint", "") == GITHUB_MODELS_FALLBACK else "")
            usage = data.get("usage") or {}
            content = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
            try:
                parsed = _parse(content)
            except (ValueError, KeyError):
                raise ValueError(f"contenu illisible : {content[:200]!r} / {str(data)[:200]}")
            return parsed, {"in": usage.get("prompt_tokens", 0), "out": usage.get("completion_tokens", 0)}
        if getattr(self, "quota_msgs", None):
            raise StopRun("quota gratuit atteint sur tous les modèles, reprise à la prochaine collecte")
        raise StopRun("aucun modèle de la liste n'est disponible")


class Gemini(GitHubModels):
    url = GEMINI_URL
    key_env, models_key = "GEMINI_API_KEY", "gemini_models"
    default_models = ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash"]
    missing = "clé GEMINI_API_KEY absente : à créer gratuitement sur aistudio.google.com puis à ajouter dans les Secrets GitHub"


class AnthropicAPI:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.name = cfg.get("anthropic_model", "claude-opus-5-5")

    def available(self) -> str | None:
        return None if os.environ.get("ANTHROPIC_API_KEY") else "secret ANTHROPIC_API_KEY absent"

    def ask(self, system: str, user: str, schema: dict) -> tuple[list[dict], dict]:
        import anthropic

        client = anthropic.Anthropic()
        try:
            response = client.beta.messages.create(
                model=self.name, max_tokens=16000,
                betas=["server-side-fallback-2026-07-01"], fallbacks="default",
                output_config={"effort": self.cfg.get("effort", "low"),
                               "format": {"type": "json_schema", "schema": schema}},
                system=system, messages=[{"role": "user", "content": user}],
            )
        except (anthropic.AuthenticationError, anthropic.PermissionDeniedError, anthropic.RateLimitError) as exc:
            raise StopRun(str(exc)[:160])
        if response.stop_reason in ("refusal", "max_tokens"):
            raise ValueError(f"lot ignoré ({response.stop_reason})")
        text = next((b.text for b in response.content if b.type == "text"), "")
        return _parse(text), {"in": response.usage.input_tokens, "out": response.usage.output_tokens}


def _needs(i: dict) -> bool:
    """À analyser : jamais analysé, ou analysé avec l'ancienne consigne et jugé prioritaire (2-3)."""
    ai = i.get("ai")
    if not ai:
        return True
    if ai.get("v") == PROMPT_VERSION:
        return False
    # ancienne consigne : on revoit les prioritaires, et les titres de presse qui ne citent que des années
    # révolues (« programme 2018-2019 ») pour repérer les vieux articles réindexés
    years = [int(y) for y in re.findall(r"\b(20[0-3]\d)\b", i["t"])]
    stale = i.get("ty") == "press" and years and max(years) <= datetime.now(timezone.utc).year - 2
    return ai.get("p", 0) >= 2 or bool(stale)


def enrich(items: list[dict], categories: list[dict], cfg: dict) -> dict:
    """Ajoute item["ai"] aux publications non analysées. Modifie items sur place."""
    provider = {"anthropic": AnthropicAPI, "github-models": GitHubModels}.get(cfg.get("provider"), Gemini)(cfg)
    missing = provider.available()
    if missing:
        return {"active": False, "reason": missing}

    cat_ids = [c["id"] for c in categories] + ["other"]
    cat_list = "\n".join(f"- {c['id']} : {c['label']}" for c in categories) + "\n- other : Autres"
    system = f"{SYSTEM}\n\nDate du jour : {datetime.now(timezone.utc):%Y-%m-%d}.\n\nActivités suivies :\n{cfg['focus']}\n\nCatégories disponibles :\n{cat_list}"
    schema = _schema(cat_ids)

    cutoff = (datetime.now(timezone.utc) - timedelta(days=cfg.get("backlog_days", 30))).isoformat()
    todo = [i for i in items if i["d"] >= cutoff and _needs(i)]
    todo = todo[: cfg.get("max_items_per_run", 60)]  # items est trié du plus récent au plus ancien
    by_id = {i["id"]: i for i in todo}
    size = cfg.get("batch_size", 15)
    done, errors, usage, stopped = 0, [], {"in": 0, "out": 0}, None

    for start in range(0, len(todo), size):
        batch = todo[start:start + size]
        payload = [{"id": i["id"], "date": i["d"][:10], "titre": i["t"], "extrait": i["s"][:600], "source": i["sn"],
                    "type": "régulateur" if i["ty"] == "official" else "presse", "zone": i["z"]}
                   for i in batch]
        try:
            results, u = provider.ask(system, json.dumps(payload, ensure_ascii=False), schema)
        except StopRun as exc:
            stopped = str(exc)
            break
        except Exception as exc:  # lot en erreur : on continue avec le suivant
            errors.append(str(exc)[:300])
            continue
        usage["in"] += u["in"]
        usage["out"] += u["out"]
        for r in results:
            item = by_id.get(str(r.get("id")))
            if not item or not isinstance(r.get("resume"), str):
                continue
            cats = [c for c in r.get("categories", []) if c in cat_ids][:3] or ["other"]
            try:
                prio = max(0, min(3, int(r.get("priorite", 0))))
            except (TypeError, ValueError):
                prio = 0
            eff = str(r.get("date_effet") or "").strip()
            eff = eff if re.fullmatch(r"20\d\d-[01]\d-[0-3]\d", eff) else ""
            procs = [x for x in (r.get("processus") or []) if x in PROCESSES and x != "aucun"][:4]
            old = r.get("ancien") is True
            if old:
                prio = 0  # contenu ancien réindexé : jamais prioritaire ni signalé comme nouveau
            item["ai"] = {"s": r["resume"].strip()[:600], "c": cats, "p": prio, **({"old": 1} if old else {}),
                          "w": str(r.get("motif", "")).strip()[:120], "v": PROMPT_VERSION,
                          "e": eff, "pr": procs, "a": str(r.get("action") or "").strip()[:200] if prio >= 2 else ""}
            done += 1
        time.sleep(cfg.get("pause_seconds", 5))  # reste sous la limite de requêtes par minute

    pending = sum(1 for i in items if i["d"] >= cutoff and _needs(i))
    status = {"active": True, "model": provider.name, "done": done, "pending": pending,
              "tokens": usage, "errors": errors[:5]}
    if getattr(provider, "quota_msgs", None):
        status["quota"] = provider.quota_msgs[:3]
    if stopped:
        status["stopped"] = stopped
    return status


# ---------- regroupement des doublons : même annonce reprise par plusieurs sources ----------
GROUP_SYSTEM = """Tu reçois une liste JSON de publications réglementaires et financières (id, date, source, titre, résumé), en plusieurs langues.
Regroupe celles qui rapportent LE MÊME événement précis : la même décision, la même publication officielle, la même sanction, la même consultation, annoncée par le régulateur et/ou reprise par la presse, dans n'importe quelle langue.
Ne regroupe PAS deux publications qui partagent seulement un thème (deux textes différents sur EMIR, deux décisions différentes de la CFTC, une décision et une analyse générale du même sujet publiée des semaines plus tard).
Ne regroupe jamais les lettres d'information, revues de presse ou récapitulatifs qui couvrent plusieurs sujets (« Newsletter », « Weekly », « Just the FACTs »…) : laisse-les seuls.
Deux publications d'autorités différentes (ex. FCA et ESMA) ne vont ensemble que s'il s'agit d'un communiqué conjoint.
En cas de doute, ne regroupe pas.
Pour chaque groupe d'au moins 2 publications, donne "ids" (les id du groupe) et "sujet" (intitulé court et factuel en français, 12 mots maximum, ex. « BNS : taux directeur maintenu à 0 % »).
Chaque id apparaît dans un seul groupe au plus. Les publications sans doublon n'apparaissent pas.
Réponds uniquement avec un objet JSON {"groups": [{"ids": [...], "sujet": "..."}]}."""

GROUP_SCHEMA = {
    "type": "object",
    "properties": {"groups": {"type": "array", "items": {
        "type": "object",
        "properties": {"ids": {"type": "array", "items": {"type": "string"}}, "sujet": {"type": "string"}},
        "required": ["ids", "sujet"], "additionalProperties": False}}},
    "required": ["groups"], "additionalProperties": False,
}
GROUP_DAYS, GROUP_MAX, GROUP_SPAN, GROUP_V = 21, 260, 10, 2  # fenêtre, nombre de publications envoyées, écart de dates max (jours)
NEWSLETTER = re.compile(r"newsletter|weekly|daily brief|just the facts|revue de presse|roundup|round-up|digest", re.I)
_STOP = set("the a an of to and for in on with by from at as is are its des les une un de du la le et en au aux pour sur par dans avec est sa son ses".split())


def _words(t: str) -> set[str]:
    t = re.sub(r"\s+[-|]\s+[^-|]{2,60}$", "", t)  # « - Reuters », « | Norton Rose »
    return {w for w in re.findall(r"[a-zà-ÿ0-9]+", t.lower()) if len(w) > 2 and w not in _STOP}


def _lexical(cands: list[dict]) -> list[list[str]]:
    """Titres presque identiques (même article repris), sans IA."""
    num = lambda t: set(re.findall(r"\d+", re.sub(r"\s+[-|]\s+[^-|]{2,60}$", "", t)))
    out, ws = [], [(i, _words(i["t"]), num(i["t"])) for i in cands]
    for k, (a, wa, na) in enumerate(ws):
        for b, wb, nb in ws[k + 1:]:
            # nombres différents (« alerte du 1er » / « du 2 », « PS20/26 » / « PS21/26 ») : textes distincts
            if len(wa) >= 4 and len(wb) >= 4 and na == nb and len(wa & wb) / len(wa | wb) >= 0.7:
                out.append([a["id"], b["id"]])
    return out


def _day(i: dict) -> datetime:
    return datetime.fromisoformat(i["d"][:10])


def group(items: list[dict], cfg: dict, old: dict) -> tuple[dict, dict]:
    """Regroupe les doublons. Renvoie ({"sig", "groups": [{"lead", "ids", "sujet"}]}, statut).
    old = regroupement précédent, réutilisé tel quel si les publications candidates n'ont pas changé ou si l'IA échoue."""
    by_id = {i["id"]: i for i in items}
    cutoff = (datetime.now(timezone.utc) - timedelta(days=GROUP_DAYS)).isoformat()
    cands = [i for i in items if i["d"] >= cutoff and (i.get("ai") or {}).get("p", 1) >= 1][:GROUP_MAX]
    sig = hashlib.sha1((f"v{GROUP_V}|" + "|".join(sorted(i["id"] for i in cands))).encode()).hexdigest()[:16]
    status = {"candidates": len(cands)}
    ai_groups = None
    if old.get("sig") == sig:
        ai_groups = old.get("raw", [])
        status["cached"] = True
    else:
        provider = {"anthropic": AnthropicAPI}.get(cfg.get("provider"), Gemini)(cfg)
        missing = provider.available()
        if not missing and cands:
            payload = [{"id": i["id"], "date": i["d"][:10], "source": i["sn"], "titre": i["t"][:200],
                        "resume": ((i.get("ai") or {}).get("s") or i["s"])[:240]} for i in cands]
            try:
                res, _ = provider.ask(GROUP_SYSTEM, json.dumps(payload, ensure_ascii=False), GROUP_SCHEMA)
                raw = res[0].get("groups", []) if res and isinstance(res[0], dict) else []
                ai_groups = [{"ids": [str(x) for x in g.get("ids", [])], "sujet": str(g.get("sujet", "")).strip()[:120]}
                             for g in raw if isinstance(g, dict)]
            except Exception as exc:  # IA indisponible : on garde le regroupement précédent
                status["error"] = str(exc)[:200]
        else:
            status["error"] = missing or "aucune publication"
        if ai_groups is None:
            ai_groups = old.get("raw", [])
            sig = old.get("sig")  # on retentera au prochain passage

    # union des groupes IA et des titres presque identiques ; contrôle des dates
    parent: dict[str, str] = {}
    def find(x):
        while parent.get(x, x) != x:
            x = parent[x]
        return x
    sujets: dict[str, str] = {}
    for ids in [g["ids"] for g in ai_groups] + _lexical(cands):
        ids = [x for x in dict.fromkeys(ids) if x in by_id and not NEWSLETTER.search(by_id[x]["t"])]
        # deux sources officielles différentes : textes distincts (sauf communiqué conjoint, qu'on préfère laisser séparé)
        if len({by_id[x]["sn"] for x in ids if by_id[x]["ty"] == "official"}) > 1:
            continue
        if len(ids) < 2:
            continue
        d0 = min(_day(by_id[x]) for x in ids)
        ids = [x for x in ids if (_day(by_id[x]) - d0).days <= GROUP_SPAN]
        for x in ids[1:]:
            parent[find(x)] = find(ids[0])
    for g in ai_groups:
        for x in g["ids"]:
            if x in by_id and g.get("sujet"):
                sujets.setdefault(x, g["sujet"])
    clusters: dict[str, list[str]] = {}
    for x in list(parent):
        clusters.setdefault(find(x), []).append(x)
    for r in list(clusters):
        if r not in clusters[r]:
            clusters[r].append(r)
    groups = []
    for ids in clusters.values():
        mem = [by_id[x] for x in ids]
        # tête de groupe : source officielle, puis priorité la plus haute, puis la plus ancienne (l'original)
        lead = min(mem, key=lambda i: (i["ty"] != "official", -(i.get("ai") or {}).get("p", 0), i["d"]))
        sujet = next((sujets[x] for x in ids if x in sujets), "")
        groups.append({"lead": lead["id"], "ids": sorted(ids, key=lambda x: by_id[x]["d"]), "sujet": sujet})
    status.update(groups=len(groups), merged=sum(len(g["ids"]) - 1 for g in groups))
    return {"sig": sig, "groups": groups, "raw": ai_groups}, status
