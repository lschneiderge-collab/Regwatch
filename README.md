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

## Dossiers suivis

En tête de la Veille, chaque dossier affiche un compte à rebours jusqu'à son prochain jalon. Chaque dossier a sa catégorie et ses sources presse dédiées :

- **EU T+1** : passage au règlement-livraison en T+1 le 11 octobre 2027 (UE, Royaume-Uni, Suisse) ;
- **Bâle III UE** : CRR3 et CRD6, FRTB, introduction progressive du plancher de fonds propres jusqu'en 2030 ;
- **MiCA** : crypto-actifs, stablecoins, agrément des prestataires (CASP), travel rule.

Jalons et liens modifiables dans `config/sources.json` → `dossiers`.

## Analyse IA (optionnelle)

`scripts/ai.py` envoie les nouvelles publications à l'API Claude, par lots de 20. Pour chacune, il produit :
- un résumé en français ;
- 1 à 3 catégories ;
- une **priorité de 0 à 3** pour les activités suivies : change (FX), dérivés, repo et financement sur titres. Ces activités sont décrites dans `config/ai.json`, champ `focus`.

Le filtre **Priorité** de la Veille affiche les publications notées 2 ou 3.

- **Activation** : ajouter le secret `ANTHROPIC_API_KEY` dans Settings → Secrets and variables → Actions. Sans ce secret, le classement par mots-clés reste en place.
- **Modèle et coût** : modèle, effort, taille des lots et plafond par collecte se règlent dans `config/ai.json`. Chaque publication n'est analysée qu'une fois.
- **Suivi** : Réglages → Analyse IA indique le nombre de publications analysées et les erreurs éventuelles.

## Limites connues

- Les URL des flux n'ont pas toutes pu être testées avant la mise en ligne : vérifier l'état des sources après la première collecte.
- yfinance est une interface non officielle de Yahoo Finance : usage personnel uniquement, cours en différé (clôture quotidienne), interruptions possibles.
- Le classement par mots-clés est approximatif.
- Fonds : le classement ne couvre que l'univers de `config/funds.json`, pas tout le marché. Les rendements sont calculés dans la devise de cotation. Les TER sans valeur saisie viennent de Yahoo et peuvent manquer ou être faux : vérifier sur la fiche de l'émetteur.
- Pas de notifications push : le badge de l'onglet Veille compte les nouveautés depuis la dernière visite.
