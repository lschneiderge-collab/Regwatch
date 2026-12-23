# RegWatch

Veille réglementaire bancaire et financière, et données de marché, par zone et par catégorie.
Application web installable sur iPhone (PWA), sans serveur et gratuite.

## Fonctionnement

- **GitHub Actions** (`.github/workflows/update.yml`) exécute `scripts/fetch.py` toutes les 2 heures :
  - lit les flux RSS des régulateurs listés dans `config/sources.json` ;
  - classe chaque publication par mots-clés dans une catégorie (Prudentiel, LBC-FT, MiFID, Crypto, DORA, ESG…) ;
  - récupère les cours des instruments de `config/markets.json` (Yahoo Finance via yfinance) ;
  - calcule le classement des fonds (Monde, États-Unis, Suisse) de `config/funds.json` : rendements sur 1 mois, depuis le 1er janvier, 1 an, puis 2, 3 et 5 ans annualisés ; volatilité, perte maximale et ratio rendement/risque sur 3 ans ; frais courants (TER) ;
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

Chaque modification de `config/` relance automatiquement la collecte. L'onglet **Réglages (icône en haut) → Sources** de l'app indique quels flux fonctionnent.

## Navigation

Cinq onglets : **Aujourd'hui** (écran d'ouverture : événements du jour et du prochain jour ouvré, signaux de marché extrêmes uniquement, priorité haute non lue, dernières prévisions chiffrées) · **Veille** (filtre « À lire » pour les publications suivies) · **Agenda** · **Marchés** (sélecteur Cours · Cartes · Taux & liquidité · Positionnement · Volatilité · Fonds) · **Analyses**. Les réglages sont derrière l'icône en haut à droite.

## Dossiers suivis

En tête de la Veille, chaque dossier affiche un compte à rebours jusqu'à son prochain jalon. Chaque dossier a sa catégorie et ses sources presse dédiées :

- **EU T+1** : passage au règlement-livraison en T+1 le 11 octobre 2027 (UE, Royaume-Uni, Suisse) ;
- **Bâle III UE** : CRR3 et CRD6, FRTB, introduction progressive du plancher de fonds propres jusqu'en 2030 ;
- **MiCA** : crypto-actifs, stablecoins, agrément des prestataires (CASP), travel rule.

Jalons et liens modifiables dans `config/sources.json` → `dossiers`.

## Analyse IA (gratuite)

`scripts/ai.py` envoie les nouvelles publications à l'**API Google Gemini (offre gratuite)**, par lots de 15. Pour chacune, il produit :
- un résumé en français ;
- 1 à 3 catégories ;
- une **priorité de 0 à 3** pour les activités suivies : change (FX), dérivés, repo. Ces activités sont décrites dans `config/ai.json`, champ `focus`.

Le filtre **Priorité** de la Veille affiche les publications notées 2 ou 3.

- **Coût : aucun.** L'offre gratuite de Gemini ne demande pas de carte bancaire et ne facture jamais : au-delà du quota, les requêtes sont refusées.
- **Mise en place (une fois, depuis l'iPhone)** : créer une clé sur aistudio.google.com (« Get API key »), puis l'ajouter dans GitHub → dépôt → Settings → Secrets and variables → Actions → New repository secret, nom `GEMINI_API_KEY`. Sans cette clé, l'application fonctionne sans résumés IA (classement par mots-clés).
- **Confidentialité** : sur l'offre gratuite, Google peut utiliser les textes envoyés pour améliorer ses produits. Seuls des titres et extraits d'actualités publiques sont envoyés.
- **Limite** : Google plafonne le nombre de requêtes gratuites par minute et par jour. Au-delà, les publications restantes attendent la collecte suivante (Réglages → Analyse IA l'indique).
- GitHub Models, utilisé au départ, a été fermé par GitHub le 30 juillet 2026.
- **Option payante** : `"provider": "anthropic"` dans `config/ai.json`, avec le secret `ANTHROPIC_API_KEY`.

## Doublons

Une même annonce reprise par plusieurs sources (régulateur, presse, autres langues) n'apparaît qu'une fois : la publication principale (source officielle d'abord, sinon la plus prioritaire, sinon la plus ancienne) avec dessous « N autres sources » et leurs liens. Regroupement par l'IA (un appel par collecte, seulement si la liste a changé, sur 21 jours) complété par la détection des titres presque identiques ; résultat dans `docs/data/news.json` (`dups`). Marquer vue la publication principale marque vues toutes ses reprises.

## Opérations FX / dérivés

- **Agenda** (onglet) : places fermées sur 60 jours par devise (20 majeures et 16 non livrables), dates IMM, fins de mois et de trimestre, rolls CDS, jalons des dossiers. Calendriers issus de la bibliothèque `holidays` (calendriers de bourse ou de pays) : approximation, le calendrier CLS ou celui de la banque fait foi.
- **Registre réglementaire** (onglet Agenda) : jalons des dossiers et publications ajoutées depuis la Veille (« + Registre »), avec statut et commentaire, exportables en CSV (ouvrable dans Excel). Statuts et commentaires restent dans le navigateur de l'iPhone : rien n'est publié sur le site.
- **Taux de référence officiels** (onglet Marchés) : €STR et taux de dépôt (BCE), SOFR et EFFR (Fed de New York), SONIA (Banque d'Angleterre), SARON et taux directeur (BNS), cours de référence BCE. API publiques gratuites.
- **Banques centrales et statistiques** (Agenda) : décisions Fed, BCE, BNS, BoE, BoJ, emploi et inflation US, inflation et PIB zone euro (Eurostat) et suisses (OFS, SECO), saisies à la main dans `config/events.json` à partir des calendriers officiels. À compléter chaque année : l'état des sources signale quand il reste moins de 45 jours de dates.
- **Taux & liquidité** (Marchés) : courbes USD (Trésor américain), EUR (BCE, AAA) et CHF (BNS), pente 2-10 ans, écarts à 2 ans, ON RRP et SRF (Fed de New York), VIX, MOVE, dollar, high yield (Yahoo). FRED ne répond pas depuis GitHub Actions : il est réessayé à chaque collecte.
- **Positionnement FX** (Marchés) : rapport CFTC « Traders in Financial Futures », position nette des leveraged funds et indice sur 3 ans. Données du mardi, publiées le vendredi.
- **Baromètre de volatilité** (Marchés › Volatilité) : structure par terme du VIX et volatilité réalisée 20 jours des majeures FX, rangée sur un an. Pas de volatilité implicite FX (payante).
- **Analyses** (onglet) : fil de la recherche gratuite de maisons reconnues (`config/research.json` : ING, Rabobank, MUFG, Danske, Nordea, SEB, ABN AMRO, UBS, Commerzbank, Wells Fargo, ZKB, sondages Reuters), résumé et prévisions chiffrées extraits par l'IA, registre des prévisions soldé automatiquement à l'échéance (`docs/data/forecasts.json`), palmarès maison et classements FX StarMine (LSEG). L'historique ne devient parlant qu'après 6 à 12 mois.
- **IA actionnable** : pour les publications notées 2 ou 3, date d'effet, processus touchés (confirmation, reporting, marges, règlement, collatéral…) et action attendue. L'IA ne voit que le titre et un extrait : l'action est souvent « lire le texte » quand l'extrait ne suffit pas.
- **Alertes et résumé du matin** via l'app gratuite ntfy : créer un nom de canal difficile à deviner, l'enregistrer comme secret `NTFY_TOPIC` dans GitHub, et s'y abonner dans l'app ntfy. Toute personne qui connaît le nom du canal peut lire les messages : n'y mettre que des informations publiques (c'est le cas ici).

## GeoIntel : carte et boîte à outils OSINT (seconde application)

Adresse : `https://<ton-identifiant>.github.io/<nom-du-depot>/geo/`. S'installe séparément, comme RegWatch (Safari → Partager → Sur l'écran d'accueil).

- `scripts/geo.py`, lancé par le même workflow, écrit `docs/data/geo.json`. La collecte n'a besoin d'aucune clé ; le contrôle par IA réutilise le secret `GEMINI_API_KEY` de RegWatch.
- **Sources** : GDELT 2.0 (presse en anglais, géolocalisée), USGS (séismes M5+), GDACS et NASA EONET (catastrophes), Département d'État américain (avis aux voyageurs).
- **Contrôle par IA** : Gemini juge chaque événement d'après ses titres (hors sujet, catégorie, lieu, titre français). Il choisit le lieu parmi ceux relevés par GDELT (`docs/data/geo_lieux.json`) ou s'en tient au pays, sans jamais fournir de coordonnées. Réglages dans `ai` de `config/geo.json` : modèle distinct de celui de RegWatch pour ménager son quota, 6 requêtes de 25 événements par collecte. Sans clé ou quota épuisé, les événements restent affichés « non contrôlé ».
- **Onglets** : Événements (carte, fil, pays) · Image (EXIF lu sur l'iPhone, recherche inversée, localisation) · Personnes (pseudo, e-mail, téléphone, nom) · Entreprises (identité, groupe, dirigeants, sanctions) · Technique (IP, domaine, lien, empreinte, crypto, coordonnées ; recherche avancée ; transports et satellites) · Dossier (un par sujet : notes, éléments avec source, dates, cotation A–F / 1–6 et archivage Wayback ou archive.today, historique, export).
- **Ajouter un outil** : une ligne dans `docs/geo/tools.js`.
- **Interrogés directement depuis l'iPhone** : Google DNS, RIPEstat, RDAP, Have I Been Pwned, Gravatar, GitHub, GitLab, Hacker News, Bluesky, GLEIF, Zefix, Annuaire des entreprises (France). Les autres outils s'ouvrent dans Safari.
- **Entreprises** : `scripts/sanctions.py` relève une fois par jour les listes officielles SECO, UE et OFAC (`docs/data/sanctions.json`, entités seulement, aucune personne physique). La comparaison se fait sur l'iPhone. Elle ne remplace pas un outil de filtrage professionnel : pas de personnes, pas de règle des 50 %, rapprochement de noms approximatif.
- **Recherche avancée** (`docs/geo/search.js`) : un formulaire écrit la requête dans la syntaxe de Google, Bing, DuckDuckGo et Yandex, et signale les critères qu'un moteur ne gère pas. Modèles dans `PRESETS`. Rien ne part avant l'ouverture d'un moteur.
- **Santé** : bulletins d'épidémie de l'OMS des 30 derniers jours, un point au centre de chaque pays cité (`config/geo_centers.json`). Les bulletins régionaux ou mondiaux ne sont pas placés, leur nombre est indiqué dans Sources.
- **Depuis ta dernière visite** (`docs/geo/recap.js`) : nouveaux événements, pays en hausse et avis américains relevés depuis le passage précédent (plus d'une heure). Comparaison faite sur l'iPhone.
- **World Monitor et Osiris** : liens seulement. World Monitor s'ouvre sur le lieu de la fiche ; Osiris ne l'accepte pas.
- **Alertes ntfy** (`scripts/geo_alerts.py`) : même canal `NTFY_TOPIC` que RegWatch. Une alerte exige une hausse anormale du nombre d'articles **et** un fait contrôlé par l'IA, situé avec certitude et repris par plusieurs médias ; ou une catastrophe en alerte rouge GDACS. Une par pays ou détroit et par jour, 8 par jour au plus, sans son entre 22 h et 7 h. Secret facultatif `GEO_COUNTRIES` (ex. `UA,TW,LB`) : seuils abaissés pour ces pays, sans publier la liste. Il est distinct des pays suivis dans l'app, qui restent sur l'iPhone. Ce n'est pas une alerte de sécurité : la collecte passe toutes les 2 heures.
- **Réglages** : `config/geo.json` (durée, plafond, points de passage) ; mots-clés de tri dans `LEXICON` et `NOISE` de `scripts/geo.py`.
- **Limites** : lieu déduit automatiquement, parfois faux, même après le contrôle par IA ; le nombre de médias mesure l'attention et non la véracité ; presse en anglais uniquement ; données actualisées toutes les 2 heures, donc impropres à une alerte de sécurité.
- L'historique des recherches et les résultats affichés sont effacés à la première ouverture de chaque journée. Dossiers et pays suivis restent dans le navigateur de l'iPhone.

## Limites connues

- Les URL des flux n'ont pas toutes pu être testées avant la mise en ligne : vérifier l'état des sources après la première collecte.
- yfinance est une interface non officielle de Yahoo Finance : usage personnel uniquement, cours en différé (clôture quotidienne), interruptions possibles.
- Le classement par mots-clés est approximatif.
- Fonds : le classement ne couvre que l'univers de `config/funds.json`, pas tout le marché. Les rendements sont calculés dans la devise de cotation. Les TER sans valeur saisie viennent de Yahoo et peuvent manquer ou être faux : vérifier sur la fiche de l'émetteur.
- Pas de notifications push : le badge de l'onglet Veille compte les nouveautés depuis la dernière visite.
