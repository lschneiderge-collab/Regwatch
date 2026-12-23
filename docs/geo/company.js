'use strict';
/* Entreprises : registres publics interrogés depuis l'iPhone, et listes officielles de sanctions comparées sur l'appareil. */
const GLEIF = 'https://api.gleif.org/api/v1/lei-records', ZEFIX = 'https://www.zefix.ch/ZefixREST/api/v1/firm/';
const LEI_ST = { ACTIVE: 'Active', INACTIVE: 'Inactive', NULL: '' };
const REG_ST = { ISSUED: 'À jour', LAPSED: 'Expiré : données peut-être anciennes', RETIRED: 'Retiré : entité disparue', MERGED: 'Fusionné', DUPLICATE: 'Doublon', ANNULLED: 'Annulé', PENDING_TRANSFER: 'En transfert', PENDING_ARCHIVAL: 'En transfert' };
const ZEF_ST = { EXISTIEREND: 'Active', AUFGELOEST: 'En liquidation', GELOESCHT: 'Radiée' };
const NO_PARENT = {   // motifs déclarés à GLEIF quand aucune maison mère n'est publiée
  NATURAL_PERSONS: 'Contrôlée par des personnes physiques', NON_CONSOLIDATING: 'Aucune société ne la consolide', NO_KNOWN_PERSON: 'Aucun détenteur de contrôle connu',
  NO_LEI: 'Maison mère sans LEI, donc non identifiée', NON_PUBLIC: 'Maison mère non communiquée'
};
const nice = d => { const t = new Date(d); return d && !isNaN(t) ? t.toLocaleDateString('fr-CH', { dateStyle: 'medium' }) : ''; };
const coRow = (ref, name, sub, tag) => `<button class="row" data-co="${esc(ref)}"><span><b>${esc(name)}</b><small>${esc(sub)}</small></span>${tag ? `<span class="tagx">${esc(tag)}</span>` : ''}</button>`;
const kindOf = v => /^[A-Z0-9]{18}\d{2}$/i.test(v) ? 'lei' : /^CHE[-\s]?\d{3}\.?\d{3}\.?\d{3}/i.test(v) ? 'uid' : /^\d{3}\s?\d{3}\s?\d{3}$/.test(v) ? 'siren' : 'name';

/* ---------- Registres ---------- */
async function zefix(q, n = 8) {
  const r = await fetch(ZEFIX + 'search.json', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: q, languageKey: 'fr', maxEntries: n }), referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(12000) });
  const d = await r.json().catch(() => null);
  if (d?.error?.code === 'API.ZFR.SEARCH.NORESULT') return [];   // seule réponse qui vaut « rien trouvé »
  if (!r.ok || !Array.isArray(d?.list)) throw new Error('réponse ' + r.status);
  return d.list;
}
async function french(q, n = 6) {
  const d = await json(`https://recherche-entreprises.api.gouv.fr/search?q=${encodeURIComponent(q)}&per_page=${n}`);
  if (!Array.isArray(d?.results)) throw new Error('réponse illisible');
  return d;
}
async function gleif(q, n = 8) {
  const f = kindOf(q) === 'lei' ? 'lei' : kindOf(q) === 'name' ? 'entity.legalName' : 'entity.registeredAs';
  const d = await json(`${GLEIF}?filter%5B${f}%5D=${encodeURIComponent(q)}&page%5Bsize%5D=${n}`);
  if (!Array.isArray(d?.data)) throw new Error('réponse illisible');
  return d;
}
const leiRow = d => { const e = d.attributes.entity; return coRow('lei:' + d.id, e.legalName.name, [country(e.legalAddress.country), e.legalAddress.city, d.id].filter(Boolean).join(' · '), e.status === 'INACTIVE' ? 'Inactive' : ''); };
const more = (n, shown) => n > shown ? `<p class="hint">${n.toLocaleString('fr-CH')} résultats, ${shown} affichés. Précise le nom pour réduire.</p>` : '';

/* ---------- Sanctions ---------- */
let lists = null;
async function sanctions() {
  if (lists) return lists;
  const get = async f => { const r = await fetch(`../data/${f}.json`, { cache: 'no-cache' }); if (!r.ok) throw new Error('réponse ' + r.status); return r.json(); };
  const [d, m] = await Promise.all([get('sanctions'), get('sanctions_meta')]);
  if (!d.rows?.length) throw new Error('liste vide');
  return lists = { meta: m.lists, rows: d.rows.map(r => ({ r, k: r[3].map(words).filter(w => w.length) })) };
}
const LEGAL = new Set('sa ag ltd llc gmbh inc co corp plc spa srl sarl sas bv nv kg oy ab as jsc pjsc ojsc cjsc oao pao zao ooo ao limited company corporation incorporated aktiengesellschaft societe anonyme joint stock public open closed liability with private the of and de et la le оао пао зао ооо ао'.split(' '));
const COMMON = new Set('bank banque group groupe holding holdings international trading industries industrial general services service investment investments engineering technology technologies shipping energy global capital finance financial management development national commercial trade foundation import export swiss suisse russia russian iran iranian china'.split(' '));
function words(s) {
  const all = s.toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '').replace(/\b(\p{L})\.(?=\p{L}\b)/gu, '$1').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const w = all.filter(x => !LEGAL.has(x)); return w.length ? w : all;
}
function close(a, b) {   // égal, début de mot, ou une seule lettre d'écart
  if (a === b) return true;
  if (a.length < 5 || b.length < 5) return false;
  if (b.startsWith(a)) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
}
function match(q, keys) {   // 3 même nom, 2 contient tous les mots cherchés, 1 approchant
  let best = 0;
  for (const k of keys) {
    if (q.join(' ') === k.join(' ')) return 3;
    if (q.every(x => k.includes(x))) best = 2;
    else if (best < 1 && (q.every(x => k.some(y => close(x, y))) || k.some(y => y.length > 4 && !COMMON.has(y)) && k.every(y => q.includes(y)))) best = 1;
  }
  return best;
}
async function screen(names) {
  const { meta, rows } = await sanctions(), qs = names.map(words).filter(w => w.join('').length > 2);
  if (!qs.length) return '<p>Nom trop court pour une comparaison.</p>';
  const hits = rows.map(x => ({ r: x.r, s: Math.max(...qs.map(q => match(q, x.k))) })).filter(x => x.s).sort((a, b) => b.s - a.s);
  const stale = Object.values(meta).filter(m => !m.at || Date.now() - new Date(m.at) > 4 * 864e5);
  const shown = hits.slice(0, 15), lab = ['', 'Approchant', 'Contient', 'Même nom'];
  return (hits.length ? `<p><b>${hits.length} nom${hits.length > 1 ? 's' : ''} à vérifier</b></p>` + shown.map(({ r, s }) => `<a class="row" href="${esc(meta[r[0]].url)}" target="_blank" rel="noopener noreferrer"><span><b>${esc(r[3][0])}</b><small>${esc([meta[r[0]].name, r[2], 'réf. ' + r[1]].filter(Boolean).join(' · '))}</small>${r[3].length > 1 ? `<small>Aussi : ${esc(r[3].slice(1, 4).join(' ; '))}</small>` : ''}</span><span class="tagx${s === 3 ? ' hot' : ''}">${lab[s]}</span></a>`).join('') + (hits.length > 15 ? `<p class="hint">15 affichés sur ${hits.length}.</p>` : '') + '<p class="hint">Un nom semblable ne prouve rien : compare pays, adresse et numéro de registre dans la liste officielle.</p>'
    : '<p>Aucun nom proche dans ces trois listes.</p>')
    + `<p>${Object.values(meta).map(m => `${esc(m.name)} : ${(+m.n).toLocaleString('fr-CH')} entités, ${m.at ? 'relevé le ' + nice(m.at) : 'jamais relevée'}`).join('. ')}.</p>`
    + (stale.length ? `<p class="hint err">Liste non actualisée depuis plus de 4 jours : ${esc(stale.map(m => m.name).join(', '))}.</p>` : '')
    + '<p class="hint">Entités seulement, sans les personnes. Une société détenue à 50 % ou plus par une entité sanctionnée peut l\'être aussi sans figurer dans la liste. Ne remplace pas l\'outil de filtrage de ton employeur.</p>';
}

/* ---------- Écran ---------- */
function drawCompany() {
  const v = $('#co-q').value.trim(); vals.co = v;
  if (!v) $('#co-live').innerHTML = '';
  $('#co-tools').innerHTML = advLink(v) + '<h2>Outils externes</h2>' + tools('company', v);
}
async function checkCompany() {
  const v = $('#co-q').value.trim(), el = $('#co-live'), k = kindOf(v); if (!v) return $('#co-q').focus();
  turn++; asked = v; el.innerHTML = ''; log('Entreprise cherchée', v, 'GeoIntel');
  const none = '<p>Rien sous ce nom dans ce registre.</p>';
  if (k === 'name') block(el, 'Sanctions', 'SECO, Union européenne, OFAC', () => screen([v]));
  block(el, 'Registre mondial LEI', 'GLEIF', async () => { const d = await gleif(v); return d.data.length ? d.data.map(leiRow).join('') + more(d.meta.pagination?.total || 0, d.data.length) : none; });
  if (k === 'name' || k === 'uid') block(el, 'Suisse', 'Zefix, registre du commerce', async () => {
    const l = await zefix(v); return l.length ? l.slice(0, 8).map(f => coRow('ch:' + f.ehraid, f.name, `${f.legalSeat} · ${f.uidFormatted}`, f.status === 'EXISTIEREND' ? '' : ZEF_ST[f.status] || f.status)).join('') + (l.length >= 8 ? '<p class="hint">8 premiers résultats.</p>' : '') : none;
  });
  if (k === 'name' || k === 'siren') block(el, 'France', 'Annuaire des entreprises (État français)', async () => {
    const d = await french(v.replace(k === 'siren' ? /\s/g : /$^/, '')); return d.results.length ? d.results.map(f => coRow('fr:' + f.siren, f.nom_complet, [f.siege?.libelle_commune, 'SIREN ' + f.siren].filter(Boolean).join(' · '), f.etat_administratif === 'C' ? 'Cessée' : '')).join('') + more(d.total_results, d.results.length) : none;
  });
}

/* ---------- Fiches ---------- */
function openCompany(ref) {
  const [k, id] = ref.split(':'), el = document.createElement('div');
  sheet('Entreprise', ''); $('#sh-body').append(el);
  ({ lei: leiCard, ch: swissCard, fr: frenchCard })[k](el, id);
}
const extra = (el, name) => el.insertAdjacentHTML('beforeend', `${advLink(name)}<h2>Outils externes</h2>${tools('company', name)}`);
const titled = (el, name) => { if (el.isConnected) $('#sh-title').textContent = name; };

async function leiCard(el, id) {
  let rec = null, mine = turn;
  await block(el, 'Identité', 'GLEIF', async () => {
    rec = (await json(`${GLEIF}/${encodeURIComponent(id)}`))?.data; if (!rec) throw new Error('fiche absente');
    const a = rec.attributes, e = a.entity, ad = e.legalAddress; titled(el, e.legalName.name);
    return facts({ Nom: e.legalName.name, LEI: id, État: LEI_ST[e.status] ?? e.status, 'Fiche LEI': (REG_ST[a.registration.status] || a.registration.status) + (a.registration.lastUpdateDate ? `, revue le ${nice(a.registration.lastUpdateDate)}` : ''),
      'Droit applicable': country(e.jurisdiction), Siège: [...ad.addressLines, ad.postalCode, ad.city, country(ad.country)].filter(Boolean).join(', '),
      'Direction effective': e.headquartersAddress?.country && e.headquartersAddress.country !== ad.country ? [e.headquartersAddress.city, country(e.headquartersAddress.country)].join(', ') : '',
      'N° de registre': e.registeredAs, 'Créée le': nice(e.creationDate), 'Autres noms': e.otherNames.map(n => n.name).join(' ; '), 'Reprise par': (e.successorEntities || []).map(s => s.name).join(' ; '), BIC: (a.bic || []).join(', ') });
  });
  if (!rec || mine !== turn || !el.isConnected) return;
  const e = rec.attributes.entity, name = e.legalName.name, rel = rec.relationships, reg = String(e.registeredAs || '');
  block(el, `Contrôle de ${name}`, 'GLEIF, déclarations de la société', async () => {
    const parent = async key => {
      const l = rel[key]?.links; if (!l) return '<p>Non renseigné.</p>';
      if (l['lei-record']) { const p = (await json(l['lei-record']))?.data; if (!p) throw new Error('fiche absente'); return leiRow(p); }
      const x = l['reporting-exception'] && (await json(l['reporting-exception']))?.data?.attributes?.reason; return `<p>${esc(NO_PARENT[x] || x || 'Non renseigné')}.</p>`;
    };
    const kids = async () => {
      const u = rel['direct-children']?.links?.related; if (!u) return '<p>Aucune déclarée.</p>';
      const d = await json(u + '?page%5Bsize%5D=10'); if (!Array.isArray(d?.data)) throw new Error('réponse illisible');
      const n = d.meta.pagination?.total ?? d.data.length; return d.data.map(leiRow).join('') + (n > d.data.length ? `<p class="hint">${d.data.length} affichées sur ${n}.</p>` : '');
    };
    const [a, b, c] = await Promise.all([parent('direct-parent'), parent('ultimate-parent'), kids()]);
    return `<h4>Maison mère directe</h4>${a}<h4>Tête de groupe</h4>${b}<h4>Filiales directes</h4>${c}<p class="hint">Liens de consolidation comptable entre sociétés ayant un LEI. Les actionnaires minoritaires et les personnes n'y figurent pas.</p>`;
  });
  block(el, `Sanctions : ${name}`, 'SECO, Union européenne, OFAC', () => screen([name, ...e.otherNames.map(n => n.name)]));
  if (/^CHE/i.test(reg)) block(el, 'Registre du commerce suisse', 'Zefix', async () => {
    const l = (await zefix(reg, 3)).filter(f => f.uid.replace(/\D/g, '') === reg.replace(/\D/g, '')); return l.length ? l.map(f => coRow('ch:' + f.ehraid, f.name, `${f.legalSeat} · ${f.uidFormatted}`)).join('') : '<p>Numéro introuvable dans Zefix.</p>';
  });
  if (e.jurisdiction === 'FR' && kindOf(reg) === 'siren') block(el, 'Registre français', 'Annuaire des entreprises (État français)', async () => coRow('fr:' + reg.replace(/\s/g, ''), name, 'Dirigeants et état administratif'));
  extra(el, name);
}

async function swissCard(el, id) {
  let f = null, mine = turn;
  await block(el, 'Identité', 'Zefix, registre du commerce', async () => {
    f = await json(`${ZEFIX}${encodeURIComponent(id)}.json`); if (!f?.name) throw new Error('fiche absente');
    titled(el, f.name); const a = f.address || {}, list = l => (l || []).map(x => x.name).join(' ; ');
    return facts({ Nom: f.name, IDE: f.uidFormatted, État: ZEF_ST[f.status] || f.status, 'Siège': f.legalSeat, Adresse: [a.careOf, [a.street, a.houseNumber].filter(Boolean).join(' '), a.addon, [a.swissZipCode, a.town].filter(Boolean).join(' ')].filter(Boolean).join(', '),
      But: f.purpose, 'Anciens noms': list(f.oldNames), 'Organe de révision': list(f.auditFirms), 'A repris': list(f.hasTakenOver), 'Reprise par': list(f.wasTakenOverBy), 'Radiée le': nice(f.deleteDate) })
      + (/^https:\/\//.test(f.cantonalExcerptWeb || '') ? `<div class="acts"><a class="main" href="${esc(f.cantonalExcerptWeb)}" target="_blank" rel="noopener noreferrer">Extrait cantonal : dirigeants et signatures</a></div>` : '');
  });
  if (!f?.name || mine !== turn || !el.isConnected) return;
  const text = h => { const d = new DOMParser().parseFromString(h || '', 'text/html'); return d.body.textContent; };
  block(el, `Dernières publications : ${f.name}`, 'Feuille officielle suisse du commerce, via Zefix', async () => (f.shabPub || []).slice(0, 4).map(p => `<h4>${nice(p.shabDate)}</h4><p>${esc(text(p.message).slice(0, 900))}</p>`).join('') || '<p>Aucune publication en ligne.</p>');
  block(el, `Sanctions : ${f.name}`, 'SECO, Union européenne, OFAC', () => screen([f.name, ...(f.oldNames || []).map(o => o.name)]));
  block(el, 'Fiche LEI et groupe', 'GLEIF', async () => { const d = await gleif(f.uidFormatted); return d.data.length ? d.data.map(leiRow).join('') : '<p>Pas de LEI sous ce numéro. Seules les sociétés actives sur les marchés financiers en ont un.</p>'; });
  extra(el, f.name);
}

async function frenchCard(el, id) {
  let f = null, mine = turn;
  await block(el, 'Identité', 'Annuaire des entreprises (État français)', async () => {
    f = (await french(id, 3)).results.find(x => x.siren === id); if (!f) throw new Error('fiche absente');
    titled(el, f.nom_complet);
    return facts({ Nom: f.nom_complet, SIREN: f.siren, État: f.etat_administratif === 'C' ? 'Cessée' : f.etat_administratif === 'A' ? 'Active' : f.etat_administratif, Siège: f.siege?.adresse, 'Activité (NAF)': f.activite_principale, 'Créée le': nice(f.date_creation), 'Fermée le': nice(f.date_fermeture), 'Établissements ouverts': f.nombre_etablissements_ouverts });
  });
  if (!f || mine !== turn || !el.isConnected) return;
  block(el, `Dirigeants : ${f.nom_complet}`, 'Registre national des entreprises', async () => (f.dirigeants || []).length ? f.dirigeants.slice(0, 30).map(d => d.siren ? coRow('fr:' + d.siren, d.denomination || d.siren, d.qualite || '') : `<div class="row"><span><b>${esc([d.prenoms, d.nom].filter(Boolean).join(' ') || d.denomination || 'Sans nom')}</b><small>${esc(d.qualite || '')}</small></span></div>`).join('') : '<p>Aucun dirigeant publié.</p>');
  block(el, `Sanctions : ${f.nom_complet}`, 'SECO, Union européenne, OFAC', () => screen([f.nom_raison_sociale || f.nom_complet]));
  block(el, 'Fiche LEI et groupe', 'GLEIF', async () => { const d = await gleif(f.siren); return d.data.length ? d.data.map(leiRow).join('') : '<p>Pas de LEI sous ce numéro.</p>'; });
  extra(el, f.nom_complet);
}

$('#co-q').addEventListener('input', () => { turn++; $('#co-live').innerHTML = ''; drawCompany(); });
$('#co-f').addEventListener('submit', e => { e.preventDefault(); $('#co-q').blur(); checkCompany(); });
document.addEventListener('click', e => { const b = e.target.closest('[data-co]'); if (b) openCompany(b.dataset.co); });
