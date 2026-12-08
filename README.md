# RegWatch

Veille réglementaire bancaire et financière, et données de marché, par zone et par catégorie.
Application web installable sur iPhone (PWA), sans serveur et gratuite.

## Fonctionnement

- **GitHub Actions** (`.github/workflows/update.yml`) exécute `scripts/fetch.py` toutes les 2 heures :
  - lit les flux RSS des régulateurs listés dans `config/sources.json` ;
  - classe chaque publication par mots-clés dans une catégorie (Prudentiel, LBC-FT, MiFID, Crypto, DORA, ESG…) ;
  - récupère les cours des instruments de `config/markets.json` (Yahoo Finance via yfinance) ;
  - calcule le classement des fonds de `config/funds.json` : rendements sur 1 mois, depuis le 1er janvier, 1 an, puis 2, 3 et 5 ans annualisés ; volatilité, perte maximale et ratio rendement/risque sur 3 ans ; frais courants (TER) ;
  - écrit `docs/data/*.json`.
- **GitHub Pages** publie le dossier `docs/` : c'est l'application.

## Installation depuis l'iPhone

1. Dépôt GitHub → **Settings → Pages** → Source : **GitHub Actions** (la publication est faite par le workflow après chaque collecte).
2. **Actions** → « Mise à jour des données » → **Run workflow** (première collecte, environ 2 minutes).
3. Ouvrir `https://<ton-identifiant>.github.io/<nom-du-depot>/` dans **Safari** → bouton Partager → **Sur l'écran d'accueil**.

## Personnaliser

- Ajouter une source : une ligne dans `config/sources.json` (zone, URL du flux RSS).
- Ajouter un instrument : une ligne dans `config/markets.json` (symbole Yahoo, zone, catégorie).
- Affiner le classement : modifier les `keywords` des catégories.

Chaque modification de `config/` relance automatiquement la collecte. L'onglet **Réglages → Sources** de l'app indique quels flux fonctionnent.

## Dossier EU T+1

Catégorie « EU T+1 » (mots-clés : T+1, settlement cycle, CSDR, T2S…) avec des sources presse dédiées pour l'UE, le Royaume-Uni et la Suisse. Une carte en tête de la Veille affiche le compte à rebours jusqu'au 11 octobre 2027 et les jalons, modifiables dans `config/sources.json` → `dossiers`.

## Limites connues

- Les URL des flux n'ont pas toutes pu être testées avant la mise en ligne : vérifier l'état des sources après la première collecte.
- yfinance est une interface non officielle de Yahoo Finance : usage personnel uniquement, cours en différé (clôture quotidienne), interruptions possibles.
- Le classement par mots-clés est approximatif.
- Fonds : le classement ne couvre que l'univers de `config/funds.json`, pas tout le marché. Les rendements sont calculés dans la devise de cotation. Les TER sans valeur saisie viennent de Yahoo et peuvent manquer ou être faux : vérifier sur la fiche de l'émetteur.
- Pas de notifications push : le badge de l'onglet Veille compte les nouveautés depuis la dernière visite.
