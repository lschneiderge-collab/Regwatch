# RegWatch

Veille réglementaire bancaire et financière, et données de marché, par zone et par catégorie.
Application web installable sur iPhone (PWA), sans serveur et gratuite.

## Fonctionnement

- **GitHub Actions** (`.github/workflows/update.yml`) exécute `scripts/fetch.py` toutes les 2 heures :
  - lit les flux RSS des régulateurs listés dans `config/sources.json` ;
  - classe chaque publication par mots-clés dans une catégorie (Prudentiel, LBC-FT, MiFID, Crypto, DORA, ESG…) ;
  - récupère les cours des instruments de `config/markets.json` (Yahoo Finance via yfinance) ;
  - écrit `docs/data/*.json`.
- **GitHub Pages** publie le dossier `docs/` : c'est l'application.

## Installation depuis l'iPhone

1. Dépôt GitHub → **Settings → Pages** → Source : *Deploy from a branch*, branche `main`, dossier `/docs` → Save.
2. **Actions** → « Mise à jour des données » → **Run workflow** (première collecte, environ 2 minutes).
3. Ouvrir `https://<ton-identifiant>.github.io/<nom-du-depot>/` dans **Safari** → bouton Partager → **Sur l'écran d'accueil**.

## Personnaliser

- Ajouter une source : une ligne dans `config/sources.json` (zone, URL du flux RSS).
- Ajouter un instrument : une ligne dans `config/markets.json` (symbole Yahoo, zone, catégorie).
- Affiner le classement : modifier les `keywords` des catégories.

Chaque modification de `config/` relance automatiquement la collecte. L'onglet **Réglages → Sources** de l'app indique quels flux fonctionnent.

## Limites connues

- Les URL des flux n'ont pas toutes pu être testées avant la mise en ligne : vérifier l'état des sources après la première collecte.
- yfinance est une interface non officielle de Yahoo Finance : usage personnel uniquement, cours en différé (clôture quotidienne), interruptions possibles.
- Le classement par mots-clés est approximatif.
- Pas de notifications push : le badge de l'onglet Veille compte les nouveautés depuis la dernière visite.
