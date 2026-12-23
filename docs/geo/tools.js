'use strict';
/* Catalogue d'outils. Une ligne = un outil :
   n nom · d description · u page d'accueil · q adresse préremplie ({q} = valeur, {s} = valeur-avec-tirets, {n} = chiffres seuls, {a} = lettres et chiffres seuls)
   t étiquette (restriction à connaître). Sans « q », la valeur est copiée et le site s'ouvre : il reste à coller. */
const TOOLS = {
  image: [
    { n: 'Google Lens', d: 'Objets, lieux, textes, produits', u: 'https://lens.google.com/', q: 'https://lens.google.com/uploadbyurl?url={q}' },
    { n: 'Yandex Images', d: 'Visages et bâtiments, bon sur l\'Europe de l\'Est', u: 'https://yandex.com/images/', q: 'https://yandex.com/images/search?rpt=imageview&url={q}' },
    { n: 'TinEye', d: 'Copies exactes, tri par date : remonter à l\'original', u: 'https://tineye.com/', q: 'https://tineye.com/search?url={q}' },
    { n: 'Bing Visual', d: 'Recherche visuelle Microsoft', u: 'https://www.bing.com/visualsearch', q: 'https://www.bing.com/images/search?view=detailv2&iss=sbi&q=imgurl:{q}' }
  ],
  locate: [
    { n: 'GeoHints', d: 'Bornes, panneaux, plaques, poteaux par pays', u: 'https://geohints.com/' },
    { n: 'GeoSpy', d: 'Localisation par IA. Réservé aux entreprises et autorités', u: 'https://geospy.ai/', t: 'Accès pro' },
    { n: 'Overpass Turbo', d: 'Chercher des objets dans OpenStreetMap', u: 'https://overpass-turbo.eu/' },
    { n: 'Mapillary', d: 'Photos de rue libres', u: 'https://www.mapillary.com/app/' },
    { n: 'SunCalc', d: 'Heure de prise de vue d\'après les ombres', u: 'https://www.suncalc.org/' },
    { n: 'PeakVisor', d: 'Identifier un relief', u: 'https://peakvisor.com/' }
  ],
  verify: [
    { n: 'FotoForensics', d: 'Analyse d\'erreur de compression (ELA)', u: 'https://fotoforensics.com/' },
    { n: 'Forensically', d: 'Clones, bruit, retouches, dans le navigateur', u: 'https://29a.ch/photo-forensics/' },
    { n: 'ExifTool', d: 'Référence des métadonnées, en ligne de commande', u: 'https://exiftool.org/', t: 'Ordinateur' },
    { n: 'InVID-WeVerify', d: 'Vérification de vidéos, extension de navigateur', u: 'https://www.invid-project.eu/tools-and-services/invid-verification-plugin/', t: 'Ordinateur' }
  ],
  user: [
    { n: 'WhatsMyName', d: 'Un pseudo sur des centaines de sites', u: 'https://whatsmyname.app/' },
    { n: 'UserSearch', d: 'Recherche gratuite limitée, étendue avec un compte', u: 'https://usersearch.org/' },
    { n: 'Google', d: 'Pseudo exact, entre guillemets', u: 'https://www.google.com/', q: 'https://www.google.com/search?q=%22{q}%22' },
    { n: 'Sherlock', d: 'Script Python, plus de 400 réseaux', u: 'https://github.com/sherlock-project/sherlock', t: 'Ordinateur' }
  ],
  mail: [
    { n: 'Have I Been Pwned', d: 'Fuites de données contenant l\'adresse', u: 'https://haveibeenpwned.com/' },
    { n: 'Epieos', d: 'Comptes liés à l\'adresse', u: 'https://epieos.com/', q: 'https://epieos.com/?q={q}&t=email' },
    { n: 'Intelligence X', d: 'Fuites, archives, dark web', u: 'https://intelx.io/', q: 'https://intelx.io/?s={q}', t: 'Compte' },
    { n: 'Hunter', d: 'Format et validité des adresses d\'une entreprise', u: 'https://hunter.io/email-verifier', t: 'Compte' },
    { n: 'Google', d: 'Adresse exacte, entre guillemets', u: 'https://www.google.com/', q: 'https://www.google.com/search?q=%22{q}%22' },
    { n: 'Holehe', d: 'Script Python : sites où l\'adresse est inscrite', u: 'https://github.com/megadose/holehe', t: 'Ordinateur' }
  ],
  phone: [
    { n: 'search.ch', d: 'Annuaire suisse, recherche inversée', u: 'https://search.ch/tel/', q: 'https://search.ch/tel/?was={q}', t: 'Suisse' },
    { n: 'local.ch', d: 'Annuaire suisse', u: 'https://www.local.ch/', t: 'Suisse' },
    { n: 'Truecaller', d: 'Nom associé au numéro', u: 'https://www.truecaller.com/', t: 'Compte' },
    { n: 'Google', d: 'Numéro exact, entre guillemets', u: 'https://www.google.com/', q: 'https://www.google.com/search?q=%22{q}%22' },
    { n: 'TruePeopleSearch', d: 'Annuaire inversé', u: 'https://www.truepeoplesearch.com/', t: 'États-Unis' },
    { n: 'FastPeopleSearch', d: 'Annuaire inversé', u: 'https://www.fastpeoplesearch.com/', t: 'États-Unis' },
    { n: 'Spokeo', d: 'Annuaire inversé, résultats payants', u: 'https://www.spokeo.com/reverse-phone-lookup', t: 'États-Unis' }
  ],
  name: [
    { n: 'Google', d: 'Nom exact, entre guillemets', u: 'https://www.google.com/', q: 'https://www.google.com/search?q=%22{q}%22' },
    { n: 'Google, documents', d: 'Le nom dans des PDF, Word et Excel', u: 'https://www.google.com/', q: 'https://www.google.com/search?q=%22{q}%22+(filetype:pdf+OR+filetype:docx+OR+filetype:xlsx)' },
    { n: 'LinkedIn via Google', d: 'Profils publics, sans connexion', u: 'https://www.google.com/', q: 'https://www.google.com/search?q=site:linkedin.com/in+%22{q}%22' },
    { n: 'OpenSanctions', d: 'Sanctions et personnes politiquement exposées', u: 'https://www.opensanctions.org/', q: 'https://www.opensanctions.org/search/?q={q}' },
    { n: 'ICIJ Offshore Leaks', d: 'Panama, Paradise, Pandora Papers', u: 'https://offshoreleaks.icij.org/', q: 'https://offshoreleaks.icij.org/search?q={q}' },
    { n: 'Pappers', d: 'Entreprises et dirigeants français', u: 'https://www.pappers.fr/', q: 'https://www.pappers.fr/recherche?q={q}', t: 'France' },
    { n: 'search.ch', d: 'Annuaire téléphonique', u: 'https://search.ch/tel/', q: 'https://search.ch/tel/?was={q}', t: 'Suisse' },
    { n: 'TruePeopleSearch', d: 'Adresses, téléphones, proches', u: 'https://www.truepeoplesearch.com/', t: 'États-Unis' },
    { n: 'FastPeopleSearch', d: 'Adresses, téléphones, proches', u: 'https://www.fastpeoplesearch.com/', t: 'États-Unis' },
    { n: 'Spokeo', d: 'Synthèse payante', u: 'https://www.spokeo.com/', t: 'États-Unis' }
  ],
  company: [
    { n: 'OpenSanctions', d: 'Sanctions, dirigeants exposés, plus de listes. Gratuit hors usage commercial', u: 'https://www.opensanctions.org/', q: 'https://www.opensanctions.org/search/?q={q}' },
    { n: 'OFAC', d: 'Recherche officielle américaine, avec les personnes', u: 'https://sanctionssearch.ofac.treas.gov/' },
    { n: 'SECO', d: 'Recherche officielle suisse, avec les personnes', u: 'https://www.sesam.search.admin.ch/sesam-search-web/pages/search.xhtml' },
    { n: 'Carte des sanctions UE', d: 'Régimes de sanctions par pays', u: 'https://www.sanctionsmap.eu/' },
    { n: 'SEC EDGAR', d: 'Comptes, actionnaires et faits importants des sociétés cotées aux États-Unis', u: 'https://www.sec.gov/edgar/search/', q: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&company={q}', t: 'États-Unis' },
    { n: 'Companies House', d: 'Comptes, dirigeants et bénéficiaires effectifs', u: 'https://find-and-update.company-information.service.gov.uk/', q: 'https://find-and-update.company-information.service.gov.uk/search?q={q}', t: 'Royaume-Uni' },
    { n: 'North Data', d: 'Réseau de sociétés et de dirigeants, surtout Allemagne et Suisse', u: 'https://www.northdata.com/', q: 'https://www.northdata.com/{q}' },
    { n: 'Pappers', d: 'Statuts, comptes et dirigeants', u: 'https://www.pappers.fr/', q: 'https://www.pappers.fr/recherche?q={q}', t: 'France' },
    { n: 'OpenCorporates', d: 'Registres d\'entreprises du monde entier', u: 'https://opencorporates.com/', q: 'https://opencorporates.com/companies?q={q}' },
    { n: 'ICIJ Offshore Leaks', d: 'Panama, Paradise, Pandora Papers', u: 'https://offshoreleaks.icij.org/', q: 'https://offshoreleaks.icij.org/search?q={q}' },
    { n: 'Google, documents', d: 'Le nom dans des PDF, Word et Excel', u: 'https://www.google.com/', q: 'https://www.google.com/search?q=%22{q}%22+(filetype:pdf+OR+filetype:docx+OR+filetype:xlsx)' }
  ],
  plane: [
    { n: 'Flightradar24', d: 'Fiche et vols récents, par immatriculation', u: 'https://www.flightradar24.com/', q: 'https://www.flightradar24.com/data/aircraft/{q}' },
    { n: 'FlightAware', d: 'Par immatriculation ou numéro de vol', u: 'https://www.flightaware.com/', q: 'https://www.flightaware.com/live/flight/{a}' },
    { n: 'ADS-B Exchange', d: 'Carte non filtrée, avec des vols militaires et privés', u: 'https://globe.adsbexchange.com/' }
  ],
  ship: [
    { n: 'VesselFinder', d: 'Fiche et position, par nom', u: 'https://www.vesselfinder.com/', q: 'https://www.vesselfinder.com/vessels?name={q}' },
    { n: 'MarineTraffic', d: 'Carte mondiale des navires', u: 'https://www.marinetraffic.com/' },
    { n: 'Equasis', d: 'Propriétaire, gestionnaire et contrôles', u: 'https://www.equasis.org/', t: 'Compte' },
    { n: 'Global Fishing Watch', d: 'Pêche, coupures de signal, transbordements', u: 'https://globalfishingwatch.org/map' }
  ],
  ground: [
    { n: 'World Monitor', d: 'Tableau de bord mondial. Aussi depuis chaque fiche de la carte', u: 'https://www.worldmonitor.app/dashboard' },
    { n: 'Osiris', d: 'Globe : avions, navires, satellites, caméras. N\'y saisis rien de sensible', u: 'https://osirisai.live/' },
    { n: 'Copernicus Browser', d: 'Images satellite Sentinel, tous les quelques jours', u: 'https://browser.dataspace.copernicus.eu/' },
    { n: 'NASA FIRMS', d: 'Incendies et points chauds, presque en direct', u: 'https://firms.modaps.eosdis.nasa.gov/map/' },
    { n: 'NASA Worldview', d: 'Vue satellite quotidienne : fumée, nuages, crues', u: 'https://worldview.earthdata.nasa.gov/' },
    { n: 'Liveuamap', d: 'Conflits sur une carte. Recouper chaque point', u: 'https://liveuamap.com/' },
    { n: 'Boîte à outils Bellingcat', d: 'Catalogue commenté, en anglais', u: 'https://bellingcat.gitbook.io/toolkit' }
  ],
  ip: [
    { n: 'VirusTotal', d: 'Réputation, fichiers et domaines liés', u: 'https://www.virustotal.com/', q: 'https://www.virustotal.com/gui/ip-address/{q}' },
    { n: 'AbuseIPDB', d: 'Signalements d\'abus', u: 'https://www.abuseipdb.com/', q: 'https://www.abuseipdb.com/check/{q}' },
    { n: 'Shodan', d: 'Ports et services exposés', u: 'https://www.shodan.io/', q: 'https://www.shodan.io/host/{q}' },
    { n: 'IPinfo', d: 'Seconde géolocalisation, à comparer', u: 'https://ipinfo.io/', q: 'https://ipinfo.io/{q}' },
    { n: 'GreyNoise', d: 'Scanner connu ou trafic ciblé', u: 'https://viz.greynoise.io/', q: 'https://viz.greynoise.io/ip/{q}' }
  ],
  domain: [
    { n: 'VirusTotal', d: 'Réputation, sous-domaines, fichiers liés', u: 'https://www.virustotal.com/', q: 'https://www.virustotal.com/gui/domain/{q}' },
    { n: 'crt.sh', d: 'Certificats : révèle des sous-domaines', u: 'https://crt.sh/', q: 'https://crt.sh/?q={q}' },
    { n: 'urlscan.io', d: 'Analyses et captures existantes', u: 'https://urlscan.io/', q: 'https://urlscan.io/search/#domain:{q}' },
    { n: 'Wayback Machine', d: 'Anciennes versions du site', u: 'https://web.archive.org/', q: 'https://web.archive.org/web/*/{q}' },
    { n: 'SecurityTrails', d: 'Historique DNS', u: 'https://securitytrails.com/', q: 'https://securitytrails.com/domain/{q}/dns', t: 'Compte' },
    { n: 'BuiltWith', d: 'Technologies et identifiants de suivi partagés', u: 'https://builtwith.com/', q: 'https://builtwith.com/{q}' },
    { n: 'Google, documents', d: 'Fichiers publiés sur le domaine', u: 'https://www.google.com/', q: 'https://www.google.com/search?q=site:{q}+(filetype:pdf+OR+filetype:xlsx+OR+filetype:docx)' }
  ],
  url: [
    { n: 'VirusTotal', d: 'Soumet le lien : il devient visible des abonnés', u: 'https://www.virustotal.com/gui/home/url' },
    { n: 'urlscan.io', d: 'Ouvre le lien à ta place. Choisir « Unlisted » ou « Private »', u: 'https://urlscan.io/' },
    { n: 'Wayback Machine', d: 'Copies archivées de la page', u: 'https://web.archive.org/', q: 'https://web.archive.org/web/*/{raw}' },
    { n: 'archive.today', d: 'Archiver ou retrouver la page', u: 'https://archive.ph/' }
  ],
  hash: [
    { n: 'VirusTotal', d: 'Fichier déjà connu des antivirus ?', u: 'https://www.virustotal.com/', q: 'https://www.virustotal.com/gui/file/{q}' },
    { n: 'Hybrid Analysis', d: 'Rapports de comportement', u: 'https://www.hybrid-analysis.com/', q: 'https://www.hybrid-analysis.com/search?query={q}' }
  ],
  crypto: [
    { n: 'Blockchair', d: 'Solde et transactions, plusieurs chaînes', u: 'https://blockchair.com/', q: 'https://blockchair.com/search?q={q}' },
    { n: 'Chainabuse', d: 'Signalements d\'arnaques', u: 'https://www.chainabuse.com/' },
    { n: 'OpenSanctions', d: 'Adresses sous sanctions', u: 'https://www.opensanctions.org/', q: 'https://www.opensanctions.org/search/?q={q}' }
  ],
  coord: [
    { n: 'Google Satellite', d: 'Vue aérienne', u: 'https://www.google.com/maps', q: 'https://www.google.com/maps/@?api=1&map_action=map&basemap=satellite&zoom=17&center={q}' },
    { n: 'Street View', d: 'Vue de rue', u: 'https://www.google.com/maps', q: 'https://www.google.com/maps/@?api=1&map_action=pano&viewpoint={q}' },
    { n: 'Plans Apple', d: 'Satellite', u: 'https://maps.apple.com/', q: 'https://maps.apple.com/?ll={q}&z=16&t=k' },
    { n: 'SunCalc', d: 'Soleil et ombres. Coordonnées à coller', u: 'https://www.suncalc.org/' }
  ]
};
const PROFILES = {
  Instagram: 'https://www.instagram.com/{q}/', X: 'https://x.com/{q}', TikTok: 'https://www.tiktok.com/@{q}', Facebook: 'https://www.facebook.com/{q}',
  LinkedIn: 'https://www.linkedin.com/in/{q}', Reddit: 'https://www.reddit.com/user/{q}', YouTube: 'https://www.youtube.com/@{q}', Telegram: 'https://t.me/{q}',
  Snapchat: 'https://www.snapchat.com/add/{q}', Pinterest: 'https://www.pinterest.com/{q}/', Twitch: 'https://www.twitch.tv/{q}', VK: 'https://vk.com/{q}', Steam: 'https://steamcommunity.com/id/{q}'
};
