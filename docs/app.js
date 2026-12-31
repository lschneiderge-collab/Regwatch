{
'use strict';
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const KEY = 'regwatch.v1';
const PAGE = 40;

/* ---------- état persistant (localStorage, tolérant aux erreurs) ---------- */
const defaults = {zones: null, hiddenCats: [], read: {}, saved: {}, lastSeen: null, period: 'd1', mode: 'all', tab: 'today', mkMode: 'cours', fSort: 'rr3', fDom: 'UCITS', compact: false, autoSeen0: false, reg: {}, regNews: {}, calF: 'major', showStable: false};
let st;
try { st = {...defaults, ...JSON.parse(localStorage.getItem(KEY) || '{}')}; } catch { st = {...defaults}; }
// L'app s'ouvre toujours sur « Aujourd'hui » ; anciens onglets Suivis et Fonds repris ailleurs.
st.tab = 'today';
if (!['cours', 'cartes', 'taux', 'cot', 'vol', 'fonds'].includes(st.mkMode)) st.mkMode = 'cours';
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };

const ui = {rsView: 'feed', rsF: 'all', cmap: 'world', nZone: 'all', nCat: 'all', q: '', limit: PAGE, mZone: 'all', mCat: 'all', open: null, newCount: 0, fCat: 'all', fOpen: null};
let news = {items: [], zones: {}, categories: []}, markets = {items: [], categories: {}}, funds = {items: [], categories: {}}, status = null, cal = {days: []}, rates = {items: [], fx: []}, crypto = {items: []}, comps = {indices: []}, macro = null, research = null, fcs = {fc: []};

let GRP = {}, NEWS = {};
// Doublons : une même annonce reprise par plusieurs sources n'apparaît qu'une fois, les autres liens dessous.
const fam = id => GRP[id]?.ids || [id];
function collapse(list) {
  const inList = new Set(list.map(i => i.id)), done = new Set(), out = [];
  for (const i of list) {
    const g = GRP[i.id];
    if (!g) { out.push(i); continue; }
    if (done.has(g.lead)) continue;
    done.add(g.lead);
    const r = inList.has(g.lead) ? NEWS[g.lead] : i, mem = g.ids.map(x => NEWS[x]);
    out.push({...r, _g: g, _d: mem.reduce((m, x) => x.d > m ? x.d : m, r.d), _p: Math.max(...mem.map(prioOf))});
  }
  return out.sort((a, b) => (b._d || b.d).localeCompare(a._d || a.d));
}
// Contenu ancien remis en ligne (date dans l'adresse ou repéré par l'IA) : affiché mais jamais compté comme nouveauté.
const isOld = i => !!(i.old || i.ai?.old);
const zoneOn = z => !st.zones || st.zones.includes(z);
const catLabel = id => (news.categories.find(c => c.id === id) || {}).label || id;

/* ---------- chargement des données ---------- */
async function getJSON(name) {
  const r = await fetch(`data/${name}.json?t=${Date.now()}`, {cache: 'no-store'});
  if (!r.ok) throw new Error(name);
  return r.json();
}
async function load() {
  $('#refresh').classList.add('spin');
  const [n, m, s, f, c, r, cr, cp, mc, rsr, fcr] = await Promise.allSettled([getJSON('news'), getJSON('markets'), getJSON('status'), getJSON('funds'), getJSON('calendar'), getJSON('rates'), getJSON('crypto'), getJSON('components'), getJSON('macro'), getJSON('research'), getJSON('forecasts')]);
  if (mc.status === 'fulfilled') macro = mc.value;
  if (rsr.status === 'fulfilled') research = rsr.value;
  if (fcr.status === 'fulfilled') fcs = fcr.value;
  if (c.status === 'fulfilled') cal = c.value;
  if (r.status === 'fulfilled') rates = r.value;
  if (cr.status === 'fulfilled') crypto = cr.value;
  if (cp.status === 'fulfilled') comps = cp.value;
  if (f.status === 'fulfilled') funds = f.value;
  if (n.status === 'fulfilled') news = n.value;
  GRP = {}; NEWS = Object.fromEntries(news.items.map(i => [i.id, i]));
  for (const g of news.dups?.groups || []) { const ids = g.ids.filter(x => NEWS[x]); if (ids.length > 1) for (const x of ids) GRP[x] = {...g, ids}; }
  if (m.status === 'fulfilled') markets = m.value;
  if (s.status === 'fulfilled') status = s.value;
  if (!st.zones) st.zones = Object.keys(news.zones || {});
  if (!st.lastSeen && news.updated) { st.lastSeen = news.updated; persist(); }
  if (st.autoSeen0) for (const i of news.items) if (i.ai && i.ai.p === 0 && !st.read[i.id]) st.read[i.id] = Date.now();
  persist();
  const since = st.lastSeen;
  ui.newCount = since ? collapse(news.items.filter(i => i.d > since && zoneOn(i.z) && !st.read[i.id] && !isOld(i))).length : 0;
  $('#refresh').classList.remove('spin');
  render();
}

/* ---------- utilitaires d'affichage ---------- */
const stamp = iso => {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${d.toLocaleDateString('fr-CH', {weekday: 'short', day: 'numeric', month: 'short'})} à ${d.toLocaleTimeString('fr-CH', {hour: '2-digit', minute: '2-digit'})}`;
};
const day = ymd => ymd ? new Date(ymd + 'T12:00:00').toLocaleDateString('fr-CH', {weekday: 'short', day: 'numeric', month: 'short'}) : '—';
// Heure du dernier chargement du cours (heure de l'iPhone) ; séance indiquée si elle n'est pas celle du chargement.
const ldTag = i => {
  const t = i.ld || markets.updated;
  if (!t) return '';
  const d = new Date(t), f = o => d.toLocaleString('fr-CH', o);
  const sess = i.at && i.at !== isoDay(d) ? ` · séance ${new Date(i.at + 'T12:00:00').toLocaleDateString('fr-CH', {day: '2-digit', month: '2-digit'})}` : '';
  return `<div class="mk-ld" title="Heure du dernier chargement de ce cours">⟳ ${f({day: '2-digit', month: '2-digit'})} ${f({hour: '2-digit', minute: '2-digit'})}${sess}</div>`;
};
const lastAt = items => items.reduce((m, i) => i.at && i.at > m ? i.at : m, '');
const staleTag = (i, ref) => i.at && ref && (new Date(ref) - new Date(i.at)) / 864e5 > 3 ? `<span class="stale">cours du ${esc(day(i.at))}</span>` : '';
const rel = iso => {
  if (!iso) return '—';
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 60) return `il y a ${Math.max(m, 1)} min`;
  if (m < 1440) return `il y a ${Math.round(m / 60)} h`;
  return new Date(iso).toLocaleDateString('fr-CH', {day: 'numeric', month: 'short'});
};
const dayLabel = iso => {
  const d = new Date(iso), t = new Date(); t.setHours(0, 0, 0, 0);
  const diff = Math.round((t - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  if (diff <= 0) return "Aujourd'hui";
  if (diff === 1) return 'Hier';
  return d.toLocaleDateString('fr-CH', {weekday: 'long', day: 'numeric', month: 'long'});
};
const fmtNum = (v, unit) => {
  const d = Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 10 ? 2 : 4;
  return v.toLocaleString('fr-CH', {minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d}) + (unit ? ' ' + unit : '');
};
const fmtPct = v => v == null ? '—' : (v > 0 ? '+' : '') + v.toLocaleString('fr-CH', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + ' %';
const cls = v => v == null || v === 0 ? 'flat' : v > 0 ? 'up' : 'down';
const starSVG = '<svg viewBox="0 0 24 24"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>';

const chips = (el, list, active, attr) => {
  $(el).innerHTML = list.map(([id, label, n]) =>
    `<button class="chip${id === active ? ' on' : ''}" data-${attr}="${esc(id)}">${esc(label)}${n != null ? `<span class="n">${n}</span>` : ''}</button>`).join('');
};

/* ---------- Veille ---------- */
const FOCUS = ['fx', 'derivs', 'repo'];
// Priorité : note de l'IA (2 ou 3) si disponible, sinon catégories FX / dérivés / repo par mots-clés.
const isPrio = i => i.ai ? i.ai.p >= 2 : i.c.some(c => FOCUS.includes(c));
function newsFiltered(ignoreCat) {
  const q = ui.q.trim().toLowerCase();
  const saved = st.mode === 'saved';
  const src = saved ? Object.values(st.saved).sort((a, b) => (b.d || '').localeCompare(a.d || '')) : news.items;
  const res = src.filter(i =>
    zoneOn(i.z) &&
    (ui.nZone === 'all' || i.z === ui.nZone) &&
    (ignoreCat || ui.nCat === 'all' || i.c.includes(ui.nCat)) &&
    (saved || !i.c.every(c => st.hiddenCats.includes(c))) &&
    (st.mode === 'all' || saved || (st.mode === 'unread' ? !st.read[i.id] : st.mode === 'prio' ? isPrio(i) : i.ty === st.mode)) &&
    (!q || (i.t + ' ' + i.s + ' ' + (i.ai ? i.ai.s : '') + ' ' + i.sn).toLowerCase().includes(q)));
  return saved ? res : collapse(res);
}
const PROC = {confirmation: 'Confirmation', reporting: 'Reporting', marges: 'Marges', reglement: 'Règlement', collateral: 'Collatéral', valorisation: 'Valorisation', liquidite: 'Liquidité', kyc: 'KYC / LBC'};
const fmtDay = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('fr-CH', {day: 'numeric', month: 'short', year: 'numeric'}) : '';
const actHTML = i => {
  const a = i.ai || {};
  if (!a.a && !(a.pr || []).length && !a.e) return '';
  const inReg = st.regNews[i.id];
  return `<div class="act">${a.a ? `<p>→ ${esc(a.a)}</p>` : ''}<div class="act-t">${a.p >= 2 ? `<button class="regbtn${inReg ? ' on' : ''}" data-regnews="${esc(i.id)}">${inReg ? '✓ Au registre' : '+ Registre'}</button>` : ''}${a.e ? `<span class="eff">Effet : ${esc(fmtDay(a.e))}</span>` : ''}${(a.pr || []).map(p => `<span class="proc">${esc(PROC[p] || p)}</span>`).join('')}</div></div>`;
};
const prioOf = i => i._p != null ? i._p : i.ai ? i.ai.p : (i.c.some(c => FOCUS.includes(c)) ? 2 : 1);
function dupsHTML(i) {
  const g = i._g || GRP[i.id];
  if (!g) return '';
  const others = g.ids.filter(x => x !== i.id && NEWS[x]).map(x => NEWS[x]);
  if (!others.length) return '';
  return `<details class="dups"><summary>📰 ${others.length} autre${others.length > 1 ? 's' : ''} source${others.length > 1 ? 's' : ''}${g.sujet ? ` · <b>${esc(g.sujet)}</b>` : ''}</summary>
    ${others.map(o => `<a href="${esc(o.u)}" target="_blank" rel="noopener" data-id="${esc(o.id)}" class="dup"><span>${esc(o.sn)} · ${esc(rel(o.d))}</span>${esc(o.t)}</a>`).join('')}</details>`;
}
function itemHTML(i) {
  const read = st.read[i.id], saved = st.saved[i.id];
  return `<div class="swipe" data-sw="${esc(i.id)}"><div class="sw-bg"><span class="sw-l">⭐ À lire</span><span class="sw-r">✓ Vu</span></div><a class="item lv${prioOf(i)}${read ? ' read' : ''}" href="${esc(i.u)}" target="_blank" rel="noopener" data-id="${esc(i.id)}">
    <div class="it-h">${read ? '' : '<span class="dot" aria-label="non lu"></span>'}<span class="z">${esc(i.z)}</span><span class="src">${esc(i.sn)}</span><span>· ${esc(rel(i.d))}</span>${isOld(i) ? '<span class="oldtag" title="Contenu ancien remis en ligne ou réindexé : pas une nouveauté">ancien</span>' : ''}</div>
    <p class="it-t">${esc(i.t)}</p>
    ${i.ai && i.ai.p >= 2 ? `<p class="prio p${i.ai.p}">${i.ai.p === 3 ? 'Priorité haute' : 'À suivre'}${i.ai.w ? ' · ' + esc(i.ai.w) : ''}</p>` : ''}
    ${i.ai ? `<p class="it-s ai">${esc(i.ai.s)}</p>` : i.s ? `<p class="it-s">${esc(i.s)}</p>` : ''}
    ${actHTML(i)}
    <div class="tags">${i.c.filter(c => c !== 'other').map(c => `<span class="tag">${esc(catLabel(c))}</span>`).join('')}</div>
    <button class="star${saved ? ' on' : ''}" data-star="${esc(i.id)}" aria-label="${saved ? 'Retirer des suivis' : 'Suivre'}">${starSVG}</button>
    ${read ? '' : `<button class="seen" data-seen="${esc(i.id)}" aria-label="Marquer comme vu">✓</button>`}</a></div>${dupsHTML(i)}`;
}
function grouped(items) {
  let last = '', out = '';
  for (const i of items) {
    const d = dayLabel(i._d || i.d);
    if (d !== last) { out += `<p class="day">${esc(d)}</p>`; last = d; }
    out += itemHTML(i);
  }
  return out;
}
function renderNews() {
  const zones = Object.entries(news.zones || {}).filter(([z]) => zoneOn(z));
  chips('#news-zones', [['all', 'Toutes zones'], ...zones.map(([z, l]) => [z, l])], ui.nZone, 'nzone');
  const base = newsFiltered(true);
  const cats = news.categories.filter(c => !st.hiddenCats.includes(c.id))
    .map(c => [c.id, c.label, base.filter(i => i.c.includes(c.id)).length]).filter(c => c[2] > 0);
  chips('#news-cats', [['all', 'Toutes catégories', base.length], ...cats], ui.nCat, 'ncat');
  document.querySelectorAll('#news-mode button').forEach(b => b.classList.toggle('on', b.dataset.v === st.mode));
  renderDossier();
  const list = newsFiltered(false);
  const unread = list.filter(i => !st.read[i.id]).length;
  document.body.classList.toggle('compact', !!st.compact);
  // Alerte seulement pour une panne durable (3 passages d'affilée, ≈ 6 h) ; un raté passager reste discret.
  const ko = status ? status.feeds.filter(f => !f.ok) : [], bad = ko.filter(f => (f.fails || 1) >= 3), soft = ko.length - bad.length;
  $('#src-health').innerHTML = bad.length ? `<button class="health" data-tab="settings">⚠ ${bad.length} source${bad.length > 1 ? 's' : ''} en panne depuis plus de 6 h : ${esc(bad.slice(0, 3).map(f => f.name).join(', '))}${bad.length > 3 ? '…' : ''}</button>`
    : soft ? `<button class="health soft" data-tab="settings">${soft} source${soft > 1 ? 's' : ''} non lue${soft > 1 ? 's' : ''} au dernier passage (raté passager, articles déjà collectés conservés)</button>` : '';
  $('#news-tools').innerHTML = `<button class="tool main" id="triage-open"${unread ? '' : ' disabled'}>⚡ Tri rapide<span class="n">${unread}</span></button>
    <button class="tool${st.compact ? ' on' : ''}" id="compact">${st.compact ? '☰ Détaillé' : '≡ Compact'}</button>`;
  $('#news-list').innerHTML = !news.items.length
    ? '<p class="empty">Aucune donnée pour l’instant.<br>La première collecte GitHub Actions remplit cette liste.</p>'
    : !list.length ? `<p class="empty">${st.mode === 'saved' ? (Object.keys(st.saved).length ? 'Aucune publication à lire pour ces filtres.' : 'Glisse une publication vers la droite ou touche son étoile pour la garder ici, même après sa sortie de la veille.') : 'Rien ne correspond à ces filtres.'}</p>`
    : grouped(list.slice(0, ui.limit)) + (list.length > ui.limit ? `<button class="more" id="more">Afficher plus (${list.length - ui.limit})</button>` : '')
      + (unread && st.mode !== 'saved' ? `<button class="more ghost" id="seen-all">✓ Tout marquer vu (${unread} non lues dans cette sélection)</button>` : '');
}

/* ---------- Dossiers suivis (T+1, Bâle III UE, MiCA…) ---------- */
const parseDay = d => { const [y, m = 1, j = 1] = d.split('-').map(Number); return new Date(y, m - 1, j); };
const fmtMilestone = d => d.length === 4 ? d : d.length === 7
  ? parseDay(d).toLocaleDateString('fr-CH', {month: 'short', year: 'numeric'})
  : parseDay(d).toLocaleDateString('fr-CH', {day: 'numeric', month: 'short', year: 'numeric'});
const endOf = d => d.length === 4 ? parseDay(d + '-12-31') : d.length === 7 ? new Date(parseDay(d).getFullYear(), parseDay(d).getMonth() + 1, 0) : parseDay(d);
function nextStep(d) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const idx = d.milestones.findIndex(m => endOf(m.d) >= today);
  const m = d.milestones[idx];
  const days = m ? Math.round((parseDay(m.d) - today) / 864e5) : null;
  return {idx, m, cd: !m ? 'En vigueur' : days > 0 ? 'J-' + days : days === 0 ? 'Jour J' : 'En cours'};
}
function renderDossier() {
  const box = $('#dossier');
  const all = (news.dossiers || []).filter(d => !st.hiddenCats.includes(d.cat)
    && (d.zones || ['EU']).some(zoneOn) && (ui.nZone === 'all' || (d.zones || ['EU']).includes(ui.nZone)));
  if (ui.q) { box.innerHTML = ''; return; }
  const open = all.find(d => d.cat === ui.nCat);
  if (open) {
    const d = open, nx = nextStep(d);
    box.innerHTML = `<div class="dos"><div class="dos-h"><div><h3>${esc(d.title)}</h3><p>${esc(d.summary)}</p></div>
      <div class="cd">${esc(nx.cd)}<small>${nx.m ? esc(fmtMilestone(nx.m.d)) : ''}</small></div></div>
      <ul class="tl">${d.milestones.map((m, k) => `<li class="${nx.idx < 0 || k < nx.idx ? 'past' : k === nx.idx ? 'next' : ''}"><b>${esc(fmtMilestone(m.d))}</b><span>${esc(m.t)}</span>${regCtl(regKey(d, m))}</li>`).join('')}</ul>
      <div class="dos-a"><button data-ncat="all">Fermer le dossier</button>${d.links.map(l => `<a href="${esc(l.u)}" target="_blank" rel="noopener">${esc(l.l)}</a>`).join('')}</div>
      ${d.verify ? `<p class="warn">${esc(d.verify)}</p>` : ''}</div>`;
    return;
  }
  if (ui.nCat !== 'all' || st.mode !== 'all' || !all.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<p class="day">Dossiers suivis</p><div class="dlist">${all.map(d => {
    const nx = nextStep(d), n = news.items.filter(i => zoneOn(i.z) && i.c.includes(d.cat)).length;
    return `<button class="drow" data-ncat="${esc(d.cat)}"><span><b>${esc(d.title)}</b>
      <small>${nx.m ? 'Prochain jalon : ' + esc(fmtMilestone(nx.m.d)) + ' · ' + esc(nx.m.t) : 'Tous les jalons sont passés'}</small>
      <small>${n} article${n > 1 ? 's' : ''}</small></span><span class="cd">${esc(nx.cd)}</span></button>`;
  }).join('')}</div>`;
}

/* ---------- Registre réglementaire (local à l'appareil, exportable) ---------- */
const REG_ST = [['todo', 'À analyser'], ['wip', 'En cours'], ['ok', 'Conforme'], ['na', 'Sans objet']];
const regKey = (d, m) => `${d.id}|${m.d}|${m.t.slice(0, 40)}`;
const regCtl = key => {
  const r = st.reg[key] || {};
  return `<span class="regctl"><select data-regst="${esc(key)}">${REG_ST.map(([v, l]) => `<option value="${v}"${(r.s || 'todo') === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
    <button class="regnote" data-regnote="${esc(key)}">${r.n ? '📝 ' + esc(r.n.slice(0, 40)) : '+ note'}</button></span>`;
};
function regRows() {
  const rows = [];
  for (const d of news.dossiers || []) for (const m of d.milestones) {
    const k = regKey(d, m), r = st.reg[k] || {};
    rows.push({k, src: d.title, date: m.d, t: m.t, s: r.s || 'todo', n: r.n || '', proc: '', url: ''});
  }
  for (const [id, it] of Object.entries(st.regNews)) {
    const r = st.reg['n|' + id] || {};
    rows.push({k: 'n|' + id, src: 'Veille · ' + it.sn, date: it.e || it.d.slice(0, 10), t: it.a ? `${it.t} → ${it.a}` : it.t,
      s: r.s || 'todo', n: r.n || '', proc: (it.pr || []).map(p => PROC[p] || p).join(', '), url: it.u, news: true, id});
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}
function exportCSV() {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lab = Object.fromEntries(REG_ST);
  const lines = [['Date', 'Source', 'Obligation / jalon', 'Processus', 'Statut', 'Commentaire', 'Lien'].map(q).join(';')]
    .concat(regRows().map(r => [r.date, r.src, r.t, r.proc, lab[r.s], r.n, r.url].map(q).join(';')));
  const blob = new Blob(['\ufeff' + lines.join('\r\n')], {type: 'text/csv;charset=utf-8'});
  const name = `registre-reglementaire-${new Date().toISOString().slice(0, 10)}.csv`;
  const file = new File([blob], name, {type: 'text/csv'});
  if (navigator.canShare && navigator.canShare({files: [file]})) { navigator.share({files: [file], title: 'Registre réglementaire'}).catch(() => {}); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove();
}

/* ---------- Agenda opérations ---------- */
const MAJ = ['USD', 'EUR', 'CHF', 'GBP', 'JPY'];
const EVL = {cb: '🏦', eco: '📈', imm: '📌', qend: '📊', mend: '🗓', roll: '🔁', reg: '⚖️'};
function renderAgenda() {
  document.querySelectorAll('#cal-f button').forEach(b => b.classList.toggle('on', b.dataset.v === st.calF));
  const f = st.calF, today = new Date(); today.setHours(0, 0, 0, 0);
  const keep = e => e.k !== 'closed' ? f !== 'ndf' : f === 'all' || (f === 'major' ? e.major : f === 'ndf' ? e.ndf : false);
  const days = (cal.days || []).map(d => ({...d, ev: d.ev.filter(e => f === 'deadl' ? e.k !== 'closed' && e.k !== 'mend' : keep(e))})).filter(d => d.ev.length);
  $('#cal-list').innerHTML = !cal.days?.length ? '<p class="empty">Calendrier disponible après la prochaine collecte.</p>'
    : !days.length ? '<p class="empty">Rien sur 60 jours pour ce filtre.</p>'
    : days.map(d => {
      const dt = new Date(d.d + 'T12:00:00'), n = Math.round((dt - today) / 864e5 - .5);
      const closed = d.ev.filter(e => e.k === 'closed'), other = d.ev.filter(e => e.k !== 'closed');
      const ndf = closed.filter(e => e.ndf).map(e => e.ccy);
      const names = [...new Set(closed.map(e => e.t))].slice(0, 3).join(' · ');
      return `<div class="cal${closed.some(e => e.major) ? ' hot' : ''}"><div class="cal-d"><b>${esc(dt.toLocaleDateString('fr-CH', {weekday: 'short', day: 'numeric', month: 'short'}))}</b><small>${n <= 0 ? "aujourd'hui" : n === 1 ? 'demain' : 'J+' + n}</small></div>
        <div class="cal-b">${closed.length ? `<div class="ccys">${closed.map(e => `<span class="ccy${e.major ? ' maj' : ''}${e.ndf ? ' ndf' : ''}" title="${esc((cal.places || {})[e.ccy] || '')} : ${esc(e.t)}">${esc(e.ccy)}</span>`).join('')}</div><small class="cal-n">Fermé : ${esc(names)}</small>` : ''}
        ${ndf.length ? `<small class="cal-w">Fixings NDF décalés possibles : ${esc(ndf.join(', '))}</small>` : ''}
        ${other.map(e => `<p class="cal-e">${EVL[e.k] || '•'} ${e.who ? `<b>${esc(e.who)}</b> ` : e.k === 'eco' && e.ccy ? `<b>${esc(e.ccy)}</b> ` : ''}${e.h ? `<span class="cal-h">${esc(e.h)}</span> ` : ''}${esc(e.t)}${e.dossier ? ` <small>(${esc(e.dossier)})</small>` : ''}</p>`).join('')}</div></div>`;
    }).join('');
  const rows = regRows(), lab = Object.fromEntries(REG_ST), cnt = s => rows.filter(r => r.s === s).length;
  $('#reg-sum').textContent = `${rows.length} lignes · ${cnt('todo')} à analyser · ${cnt('wip')} en cours · ${cnt('ok')} conformes`;
  const todayIso = new Date().toISOString().slice(0, 10);
  $('#reg-list').innerHTML = rows.filter(r => st.regAll || r.s === 'wip' || r.news && r.s !== 'ok' && r.s !== 'na' || r.s === 'todo' && r.date >= todayIso.slice(0, r.date.length))
    .map(r => `<div class="reg st-${r.s}"><div class="reg-h"><b>${esc(r.date.length === 10 ? fmtDay(r.date) : fmtMilestone(r.date))}</b><small>${esc(r.src)}</small>
      ${r.news ? `<button class="reg-x" data-regnews="${esc(r.id)}" aria-label="Retirer du registre">✕</button>` : ''}</div>
      <p>${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.t)}</a>` : esc(r.t)}</p>
      ${r.proc ? `<small>${esc(r.proc)}</small>` : ''}${regCtl(r.k)}</div>`).join('') || '<p class="empty">Aucune ligne ouverte.</p>';
  $('#reg-all').textContent = st.regAll ? 'Masquer clos et passés' : 'Tout afficher';
}

/* ---------- Taux officiels (Marchés) ---------- */
function ratesHTML() {
  if (!rates.items?.length && !rates.fx?.length) return '';
  const bp = v => v == null ? '—' : (v > 0 ? '+' : '') + v.toLocaleString('fr-CH', {maximumFractionDigits: 1}) + ' pb';
  return `<p class="grp">Taux de référence officiels</p><div class="rates">${rates.items.map(r => `<div class="rt">
      <div class="rt-n">${esc(r.n)}<small>au ${esc(day(r.at))}</small></div>
      <svg class="spark" viewBox="0 0 64 28"><path d="${sparkPath(r.h, 64, 28)}" fill="none" stroke="var(--muted)" stroke-width="1.6"/></svg>
      <div class="rt-v"><b>${r.v.toLocaleString('fr-CH', {minimumFractionDigits: 3, maximumFractionDigits: 3})} %</b><small><span class="${cls(r.d1)}-t">${bp(r.d1)}</span> · 1M ${bp(r.m1)}</small></div></div>`).join('')}</div>
    ${rates.fx?.length ? `<p class="grp">Cours de référence BCE (1 EUR =)<small> au ${esc(day(rates.fx[0].at))}, publiés vers 16 h</small></p><div class="fxref">${rates.fx.map(x => `<div><span>${esc(x.c)}</span><b>${x.v.toLocaleString('fr-CH', {maximumFractionDigits: 4})}</b><small class="${cls(x.d1)}-t">${x.d1 == null ? '' : fmtPct(x.d1)}</small></div>`).join('')}</div>` : ''}
    <p class="hint">Sources : BCE, Fed de New York, Banque d'Angleterre, BNS. Données officielles publiées avec un jour de décalage.</p>`;
}

/* ---------- Courbes de taux, liquidité, positionnement ---------- */
const CCYC = {USD: '#4e9af1', EUR: '#f2b134', CHF: '#e0342a'};
const pb = v => v == null ? '—' : (v > 0 ? '+' : '') + Math.round(v) + ' pb';
const pct2 = v => v == null ? '—' : v.toLocaleString('fr-CH', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + ' %';
function curvesHTML() {
  const cv = macro.curves || {}, ccys = Object.keys(cv);
  if (!ccys.length) return '';
  const W = 340, H = 170, L = 34, R = 10, T = 10, B = 22;
  const all = ccys.flatMap(c => cv[c].pts.flatMap(p => [p.v, p.m1].filter(v => v != null)));
  const lo = Math.floor(Math.min(...all, 0) * 2) / 2, hi = Math.ceil(Math.max(...all) * 2) / 2;
  const sx = x => L + Math.sqrt(x / 30) * (W - L - R), sy = v => T + (hi - v) / (hi - lo || 1) * (H - T - B);
  const ticks = [];
  for (let v = lo; v <= hi + 1e-9; v += (hi - lo) > 3 ? 1 : 0.5) ticks.push(v);
  const line = (c, k) => cv[c].pts.filter(p => p[k] != null).map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p[k]).toFixed(1)}`).join('');
  const svg = `<svg class="curve" viewBox="0 0 ${W} ${H}" role="img" aria-label="Courbes de taux">
    ${ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${sy(v)}" y2="${sy(v)}" class="gl${v === 0 ? ' z' : ''}"/><text x="${L - 4}" y="${sy(v) + 3}" text-anchor="end">${v.toLocaleString('fr-CH')}</text>`).join('')}
    ${[['3M', .25], ['1A', 1], ['2A', 2], ['5A', 5], ['10A', 10], ['30A', 30]].map(([t, x]) => `<text x="${sx(x)}" y="${H - 6}" text-anchor="middle">${t}</text>`).join('')}
    ${ccys.map(c => `<path d="${line(c, 'm1')}" fill="none" stroke="${CCYC[c]}" stroke-width="1.2" stroke-dasharray="3 3" opacity=".55"/>
      <path d="${line(c, 'v')}" fill="none" stroke="${CCYC[c]}" stroke-width="2.2"/>
      ${cv[c].pts.map(p => `<circle cx="${sx(p.x)}" cy="${sy(p.v)}" r="2.6" fill="${CCYC[c]}"/>`).join('')}`).join('')}</svg>`;
  const row = c => {
    const x = cv[c], t = k => x.pts.find(p => p.t === k);
    const d = p => p && p.m1 != null ? pb((p.v - p.m1) * 100) : '—';
    return `<tr><th><i style="background:${CCYC[c]}"></i>${c}<small>au ${esc(day(x.at))}</small></th>
      <td>${pct2(t('2A')?.v)}<small>${d(t('2A'))}</small></td><td>${pct2(t('10A')?.v)}<small>${d(t('10A'))}</small></td>
      <td class="${x.s210 < 0 ? 'down' : ''}-t"><b>${pb(x.s210)}</b><small>${pb(x.s210m1)}</small></td></tr>`;
  };
  const sp = (macro.spreads || []).map(x => `<div class="rt"><div class="rt-n">${esc(x.n)}<small>Variation sur 1 mois : ${pb(x.m1)}</small></div><div></div>
      <div class="rt-v"><b>${pb(x.v)}</b></div></div>`).join('');
  return `<p class="grp">Courbes de taux d'État</p><div class="curve-box">${svg}
    <div class="cleg">${ccys.map(c => `<span><i style="background:${CCYC[c]}"></i>${c}</span>`).join('')}<span>pointillé = il y a 1 mois</span></div>
    <table class="ctab"><tr><th></th><th>2 ans</th><th>10 ans</th><th>Pente 2-10 ans</th></tr>${ccys.map(row).join('')}</table></div>
    <p class="grp">Écarts de taux à 2 ans</p><div class="rates">${sp}</div>
    <p class="hint">L'écart à 2 ans suit les anticipations de politique monétaire : il guide le différentiel de portage (carry) et les points de terme FX. Une pente 2-10 ans négative (courbe inversée) signale un marché qui anticipe des baisses de taux.
    Sources : Trésor américain (rendements au pair), BCE (courbe AAA zone euro, zéro-coupon), BNS (Confédération, zéro-coupon). Les méthodes diffèrent légèrement, les comparaisons restent indicatives.</p>`;
}
function liqHTML() {
  const L = macro.liq || [];
  if (!L.length) return '';
  const f = (v, u) => v == null ? '—' : v.toLocaleString('fr-CH', {maximumFractionDigits: u === 'Md USD' ? 0 : 2}) + (u === '%' ? ' %' : u === 'Md USD' ? ' Md' : '');
  const dv = (v, u) => v == null ? '—' : (v > 0 ? '+' : '') + f(v, u);
  return `<p class="grp">Liquidité et stress</p><div class="rates">${L.map(x => `<div class="rt liq">
      <div class="rt-n">${esc(x.n)}<small>au ${esc(day(x.at))}</small></div>
      <svg class="spark" viewBox="0 0 64 28"><path d="${sparkPath(x.h, 64, 28)}" fill="none" stroke="var(--muted)" stroke-width="1.6"/></svg>
      <div class="rt-v"><b>${f(x.v, x.u)}</b><small>1S ${dv(x.w1, x.u)} · 1M ${dv(x.m1, x.u)}</small></div>
      <p class="why">${esc(x.why)}</p></div>`).join('')}</div>
    <p class="hint">Courbe sur un an. Sources : Fed de New York (opérations de pension), Yahoo (indices de volatilité, dollar, ETF high yield, différé).</p>`;
}
function volHTML() {
  const V = macro?.vol;
  if (!V || (!V.term?.length && !V.fx?.length)) return '';
  const n2 = v => v == null ? '—' : v.toLocaleString('fr-CH', {minimumFractionDigits: 1, maximumFractionDigits: 1});
  let term = '';
  if (V.term?.length) {
    const r = V.ratio, back = r != null && r >= 1;
    term = `<p class="grp">Structure par terme du VIX</p><div class="rt"><div class="rt-n">${V.term.map(t => `${esc(t.t)} <b>${n2(t.v)}</b>`).join(' · ')}
      <small>${r == null ? '' : back ? 'Courbe inversée (VIX 1 mois ≥ 3 mois) : stress aigu, le marché paie cher la protection immédiate.' : 'Courbe normale (contango) : pas de panique à court terme.'}</small></div>
      ${V.ratio_h ? `<svg class="spark" viewBox="0 0 64 28"><path d="${sparkPath(V.ratio_h, 64, 28)}" fill="none" stroke="var(--muted)" stroke-width="1.6"/></svg>` : '<div></div>'}
      <div class="rt-v"><b class="${back ? 'down' : 'up'}-t">${r == null ? '—' : r.toLocaleString('fr-CH', {maximumFractionDigits: 2})}</b><small>ratio 1M / 3M</small></div></div>`;
  }
  const fx = (V.fx || []).map(x => {
    const tag = x.pct >= 90 ? '<em>Très agitée</em>' : x.pct <= 10 ? '<em class="calm">Très calme</em>' : '';
    return `<div class="cot-r"><div class="cot-h"><b>${esc(x.c)}</b><span>${n2(x.v1m)} %</span><small>3M ${n2(x.v3m)} %</small>${tag}</div>
      <div class="cot-bar vb" title="Rang sur un an"><i style="left:${x.pct}%"></i></div>
      <div class="cot-f"><span>Rang sur 1 an : <b>${x.pct}</b>/100</span><span>min ${n2(x.lo)} · max ${n2(x.hi)}</span></div></div>`;
  }).join('');
  return term + (fx ? `<p class="grp">Volatilité réalisée des devises (20 jours, annualisée)</p><div class="cot">${fx}</div>` : '') +
    `<p class="hint">Volatilité réalisée = amplitude effective des cours sur les 20 derniers jours (Yahoo, différé), pas la volatilité implicite des options, qui n'est pas disponible gratuitement. Le rang situe le niveau actuel sur un an : au-dessus de 90, marges, appels de marge et coût des couvertures risquent d'augmenter ; sous 10, la volatilité est bon marché, souvent avant un réveil brutal.</p>`;
}
function cotHTML() {
  const C = macro.cot || [];
  if (!C.length) return '<p class="empty">Positionnement indisponible.</p>';
  const k = v => (v > 0 ? '+' : '') + (v / 1000).toLocaleString('fr-CH', {maximumFractionDigits: 1}) + ' k';
  return `<p class="grp">Positionnement des fonds spéculatifs (CFTC)<small> au ${esc(day(C[0].at))}</small></p>
    <div class="cot">${C.map(x => {
      const ext = x.idx <= 10 ? 'Extrême vendeur' : x.idx >= 90 ? 'Extrême acheteur' : '';
      return `<div class="cot-r"><div class="cot-h"><b>${esc(x.c)}</b><span class="${cls(x.lev)}-t">${k(x.lev)} contrats</span><small>1S <span class="${cls(x.levw)}-t">${k(x.levw)}</span></small>${ext ? `<em>${ext}</em>` : ''}</div>
        <div class="cot-bar" title="Indice de positionnement sur 3 ans"><i style="left:${x.idx}%"></i></div>
        <div class="cot-f"><span>Indice 3 ans : <b>${x.idx}</b>/100</span><span>Gérants d'actifs : ${k(x.am)}</span></div></div>`;
    }).join('')}</div>
    <p class="hint">Position nette (achats moins ventes) des « leveraged funds » sur les futures CME, contre USD. Positif = acheteurs de la devise. L'indice situe la position actuelle entre le minimum (0) et le maximum (100) des 3 dernières années : sous 10 ou au-dessus de 90, le marché est très chargé d'un côté et un retournement brutal (short squeeze) devient plus probable.
    Données arrêtées au mardi, publiées le vendredi soir par la CFTC : elles ont 3 à 10 jours de retard.</p>`;
}

/* ---------- Cartes thermiques (mosaïque) ---------- */
// Algorithme « squarified » : tuiles aussi carrées que possible, aire proportionnelle au poids.
function squarify(items, x, y, w, h) {
  const total = items.reduce((a, i) => a + i.w, 0), out = [];
  if (!items.length || total <= 0) return out;
  const scale = w * h / total;
  let rest = items.map(i => ({...i, a: i.w * scale})), box = {x, y, w, h};
  const worst = (row, len) => {
    const sum = row.reduce((a, r) => a + r.a, 0), mx = Math.max(...row.map(r => r.a)), mn = Math.min(...row.map(r => r.a));
    return Math.max(len * len * mx / (sum * sum), sum * sum / (len * len * mn));
  };
  while (rest.length) {
    const len = Math.min(box.w, box.h);
    let row = [rest[0]], k = 1;
    while (k < rest.length && worst([...row, rest[k]], len) <= worst(row, len)) row.push(rest[k++]);
    rest = rest.slice(k);
    const sum = row.reduce((a, r) => a + r.a, 0);
    if (box.w >= box.h) {
      const cw = sum / box.h; let cy = box.y;
      for (const r of row) { const ch = r.a / cw; out.push({...r, x: box.x, y: cy, w: cw, h: ch}); cy += ch; }
      box = {x: box.x + cw, y: box.y, w: box.w - cw, h: box.h};
    } else {
      const rh = sum / box.w; let cx = box.x;
      for (const r of row) { const rw = r.a / rh; out.push({...r, x: cx, y: box.y, w: rw, h: rh}); cx += rw; }
      box = {x: box.x, y: box.y + rh, w: box.w, h: box.h - rh};
    }
  }
  return out;
}
const SPAN = {indices: {d1: 2, w1: 4, m1: 8, ytd: 25, y1: 25}, crypto: {d1: 6, w1: 15, m1: 30, ytd: 60, y1: 80}, comp: {d1: 3, w1: 6, m1: 12, ytd: 40, y1: 40}};
const heat = (v, kind, p) => {
  if (v == null) return 'var(--chip)';
  const t = Math.min(Math.abs(v) / SPAN[kind][p], 1), pct = Math.round(25 + 75 * t);
  return `color-mix(in srgb, ${v >= 0 ? '#14a35c' : '#e0342a'} ${pct}%, #2c3238)`;
};
const ISO = {'États-Unis': 'US', 'Canada': 'CA', 'Brésil': 'BR', 'Mexique': 'MX', 'Royaume-Uni': 'UK', 'Allemagne': 'DE', 'France': 'FR', 'Suisse': 'CH', 'Pays-Bas': 'NL', 'Italie': 'IT', 'Espagne': 'ES', 'Suède': 'SE', 'Chine': 'CN', 'Japon': 'JP', 'Inde': 'IN', 'Hong Kong': 'HK', 'Taïwan': 'TW', 'Corée': 'KR', 'Australie': 'AU', 'Singapour': 'SG'};
const fmtCap = v => v >= 1e12 ? (v / 1e12).toLocaleString('fr-CH', {maximumFractionDigits: 2}) + ' bn' : v >= 1e9 ? Math.round(v / 1e9) + ' Md' : Math.round(v / 1e6) + ' M';
function mapData(kind, p) {
  if (kind === 'crypto') {
    const list = (crypto.items || []).filter(c => !c.dup && (st.showStable || !c.st)).slice(0, 50);
    return [{g: '', items: list.map(c => ({k: c.id, w: c.mc, l: c.s, v: c[p === 'ytd' ? 'none' : p], sub: c.n,
      info: [['Cours', '$ ' + fmtNum(c.p)], ['Capitalisation', '$ ' + fmtCap(c.mc)], ['24 h', fmtPct(c.d1)], ['7 j', fmtPct(c.w1)], ['30 j', fmtPct(c.m1)], ['1 an', fmtPct(c.y1)]]}))}];
  }
  if (kind === 'comp') {
    const ix = (comps.indices || []).find(x => x.id === ui.cmap);
    if (!ix) return [];
    const sec = {};
    for (const c of ix.items.slice(0, ix.id === 'sp500' ? 150 : 120)) (sec[c.sec] ||= []).push({k: c.s, w: c.mc, l: c.s.replace(/\.(SW|DE|PA|L|HK|AS|MI|MC|BR|HE|IR)$/, ''), v: c[p], sub: c.n,
      info: [['Société', c.n], ['Symbole', c.s], ['Secteur', c.sec], ['Cours', fmtNum(c.p) + (ix.cur === 'GBP' ? ' GBp' : ' ' + (ix.cur || ''))], ['Capitalisation', fmtCap(c.mc) + ' ' + (ix.cur || '')], ['1J', fmtPct(c.d1)], ['1S', fmtPct(c.w1)], ['1M', fmtPct(c.m1)], ['YTD', fmtPct(c.ytd)], ['1A', fmtPct(c.y1)], ['Cours du', day(c.at)]]});
    const SH = {'Consommation cyclique': 'Conso. cyclique', 'Consommation de base': 'Conso. de base', 'Services publics': 'Serv. publics', 'Commerce et industrie': 'Commerce & industrie'};
    return Object.entries(sec).map(([g, items]) => ({g: SH[g] || g, items}));
  }
  const groups = {};
  for (const i of markets.items) if (i.cat === 'indices' && i.mw) (groups[i.rg] ||= []).push(i);
  return Object.entries(groups).map(([g, l]) => ({g, items: l.sort((a, b) => b.mw - a.mw).map(i => ({k: i.s, w: i.mw, l: i.ct, c: ISO[i.ct] || i.ct.slice(0, 2).toUpperCase(), v: i[p], sub: i.n,
    info: [['Indice', i.n], ['Niveau', fmtNum(i.p)], ['Poids carte', '≈ ' + i.mw.toLocaleString('fr-CH') + ' %'], ['1J', fmtPct(i.d1)], ['1S', fmtPct(i.w1)], ['1M', fmtPct(i.m1)], ['YTD', fmtPct(i.ytd)], ['1A', fmtPct(i.y1)], ['Cours du', day(i.at)]]}))
  })).sort((a, b) => b.items.reduce((s, i) => s + i.w, 0) - a.items.reduce((s, i) => s + i.w, 0));
}
function mapHTML(kind) {
  const p = st.period, W = Math.min(innerWidth - 32, 760), H = Math.round(W * (kind === 'crypto' ? 1.15 : kind === 'comp' ? 1.3 : 1.0));
  const groups = mapData(kind, p).map(g => ({...g, w: g.items.reduce((s, i) => s + i.w, 0)})).filter(g => g.w > 0);
  if (!groups.length) return '<p class="empty">Données de la carte disponibles après la prochaine collecte.</p>';
  let tiles = '';
  for (const G of squarify(groups, 0, 0, W, H)) {
    const pad = groups.length > 1 ? 14 : 0;
    if (pad) tiles += `<div class="tm-g" style="left:${G.x}px;top:${G.y}px;width:${G.w}px;height:${G.h}px"><span>${esc(G.g)}</span></div>`;
    for (const t of squarify(G.items, G.x + 1, G.y + 1 + pad, G.w - 2, G.h - 2 - pad)) {
      const big = Math.min(t.w, t.h), fs = Math.max(9, Math.min(28, big / 4.2));
      const sel = ui.tile === t.k, lab = t.c && t.l.length * fs * 0.62 > t.w - 6 ? t.c : t.l;
      tiles += `<button class="tm${sel ? ' sel' : ''}" data-tile="${esc(t.k)}" style="left:${t.x}px;top:${t.y}px;width:${t.w}px;height:${t.h}px;background:${heat(t.v, kind, p)};font-size:${fs}px" aria-label="${esc(t.sub)} ${esc(fmtPct(t.v))}">
        ${big > 16 && t.w > 22 ? `<b>${esc(lab)}</b>` : ''}${big > 40 ? `<small>${t.v == null ? 'n.d.' : esc(fmtPct(t.v))}</small>` : ''}</button>`;
    }
  }
  const sel = groups.flatMap(g => g.items).find(t => t.k === ui.tile);
  const per = {d1: 'sur 1 jour', w1: 'sur 1 semaine', m1: 'sur 1 mois', ytd: 'depuis le 1er janvier', y1: 'sur 1 an'}[p];
  return `<div class="tm-box" style="width:${W}px;height:${H}px">${tiles}</div>
    <div class="tm-leg"><span style="background:${heat(-SPAN[kind][p], kind, p)}"></span><small>−${SPAN[kind][p]} %</small><span style="background:${heat(0.0001, kind, p)}"></span><small>0</small><span style="background:${heat(SPAN[kind][p], kind, p)}"></span><small>+${SPAN[kind][p]} %</small><small class="tm-p">Variation ${per}</small></div>
    ${sel ? `<div class="tm-info"><b>${esc(sel.sub)}</b><div class="kv">${sel.info.map(([l, v]) => `<div>${esc(l)}<b>${esc(v)}</b></div>`).join('')}</div></div>` : '<p class="hint">Touche une tuile pour le détail.</p>'}
    ${kind === 'crypto' ? `<label class="tg tm-opt"><span>Afficher stablecoins et actifs tokenisés<small>Masqués par défaut : stablecoins (toujours proches de 0 %), or et crédit tokenisés. Jetons « wrapped » et « staked » toujours exclus : ils doublonnent BTC, ETH, SOL…</small></span><span class="sw"><input type="checkbox" id="show-stable" ${st.showStable ? 'checked' : ''}><i></i></span></label>
      ${p === 'ytd' ? '<p class="hint warn">YTD non fourni par CoinGecko pour les cryptos : choisis 1J, 1S, 1M ou 1A.</p>' : ''}
      <p class="hint">50 premières cryptos par capitalisation · taille = capitalisation · ${esc(crypto.source || 'CoinGecko')} · actualisé ${esc(rel(crypto.updated))}</p>`
    : kind === 'comp' ? (() => { const ix = (comps.indices || []).find(x => x.id === ui.cmap) || {items: []}; const shown = Math.min(ix.items.length, ix.id === 'sp500' ? 150 : 120);
      return `<p class="hint">${esc(ix.n)} · ${shown} sociétés affichées sur ${ix.total || ix.items.length}${ix.id === 'sp500' ? ' (les 150 plus grosses)' : ''} · regroupées par secteur · taille = capitalisation boursière (actions en circulation × cours) · composition Wikipedia, cours Yahoo différés · actualisé ${esc(rel(comps.updated))}</p>`; })()
    : '<p class="hint">Un indice par pays · taille = part approximative du pays dans la capitalisation boursière mondiale (ordre de grandeur, revu une fois par an) · cours Yahoo, différé.</p>'}`;
}

/* ---------- Marchés ---------- */
const sparkPath = (h, w, hgt, pad = 2) => {
  const min = Math.min(...h), max = Math.max(...h), r = max - min || 1;
  return h.map((v, k) => `${k ? 'L' : 'M'}${(pad + k * (w - 2 * pad) / (h.length - 1)).toFixed(1)},${(pad + (1 - (v - min) / r) * (hgt - 2 * pad)).toFixed(1)}`).join('');
};
const periodSlice = (h, p) => ({d1: h.slice(-22), w1: h.slice(-22), m1: h.slice(-22), ytd: h.slice(-(new Date().getMonth() * 21 + new Date().getDate())), y1: h})[p] || h;
function marketsFiltered() {
  return markets.items.filter(i => zoneOn(i.zone) && (ui.mZone === 'all' || i.zone === ui.mZone) && (ui.mCat === 'all' || i.cat === ui.mCat));
}
const MKM = [['cours', 'Cours'], ['cartes', 'Cartes'], ['taux', 'Taux & liquidité'], ['cot', 'Positionnement'], ['vol', 'Volatilité'], ['fonds', 'Fonds']];
function renderMarkets() {
  const m = st.mkMode, cours = m === 'cours';
  $('#mk-zones').hidden = $('#mk-cats').hidden = !cours;
  $('#mk-period').hidden = m === 'taux' || m === 'cot';
  document.querySelectorAll('#mk-period button').forEach(b => b.classList.toggle('on', b.dataset.v === st.period));
  if (m === 'taux' || m === 'cot') {
    $('#mk-movers').innerHTML = '';
    $('#mk-list').innerHTML = !macro && m === 'cot' ? '<p class="empty">Disponible après la prochaine collecte.</p>'
      : m === 'taux' ? ratesHTML() + (macro ? curvesHTML() + liqHTML() : '') : cotHTML();
    return;
  }
  if (m === 'cartes') {
    const avail = (comps.indices || []).filter(x => zoneOn(x.zone) && x.items.length);
    const opts = [['world', 'Indices (pays)'], ...avail.map(x => [x.id, x.n]), ['crypto', 'Crypto']];
    if (!opts.some(o => o[0] === ui.cmap)) ui.cmap = 'world';
    $('#mk-movers').innerHTML = `<div class="chips scroll cmap">${opts.map(([id, l]) => `<button class="chip${ui.cmap === id ? ' on' : ''}" data-cmap="${esc(id)}">${esc(l)}</button>`).join('')}</div>`;
    $('#mk-list').innerHTML = mapHTML(ui.cmap === 'world' ? 'indices' : ui.cmap === 'crypto' ? 'crypto' : 'comp');
    return;
  }
  if (cours) {
    const zones = Object.entries(news.zones || {}).filter(([z]) => zoneOn(z) && markets.items.some(i => i.zone === z));
    chips('#mk-zones', [['all', 'Toutes zones'], ...zones], ui.mZone, 'mzone');
    const inZone = markets.items.filter(i => zoneOn(i.zone) && (ui.mZone === 'all' || i.zone === ui.mZone));
    const cats = Object.entries(markets.categories).filter(([c]) => c !== 'vol' && inZone.some(i => i.cat === c));
    if (ui.mCat !== 'all' && !cats.some(c => c[0] === ui.mCat)) ui.mCat = 'all';
    chips('#mk-cats', [['all', 'Tout'], ...cats], ui.mCat, 'mcat');
  }
  const p = st.period, list = m === 'vol' ? markets.items.filter(i => zoneOn(i.zone) && i.cat === 'vol') : marketsFiltered().filter(i => ui.mCat === 'vol' || i.cat !== 'vol');
  if (!list.length) { $('#mk-movers').innerHTML = ''; $('#mk-list').innerHTML = '<p class="empty">Aucun cours disponible.</p>'; return; }
  const ranked = list.filter(i => i[p] != null).sort((a, b) => b[p] - a[p]);
  const mv = (lab, i) => i ? `<div class="mv"><div class="l">${lab}</div><div class="nm">${esc(i.n)}</div><div class="v ${cls(i[p])}-t">${esc(fmtPct(i[p]))}</div></div>` : '';
  const ups = ranked.filter(i => i[p] > 0).length;
  $('#mk-movers').innerHTML = (m === 'vol' ? volHTML() + '<p class="grp">Indices de volatilité</p>' : '') + `<p class="grp">Marchés (Yahoo, différé)</p><div class="movers">${mv('Plus forte hausse', ranked[0])}${mv('Plus forte baisse', ranked[ranked.length - 1])}
    <div class="mv"><div class="l">En hausse</div><div class="v">${ups} / ${ranked.length}</div></div>
    <div class="mv"><div class="l">Cours du</div><div class="v" style="font-size:16px">${esc(day(lastAt(list)))}</div></div></div>`;
  let out = '', last = '';
  const order = Object.keys(markets.categories);
  for (const i of [...list].sort((a, b) => order.indexOf(a.cat) - order.indexOf(b.cat))) {
    if (i.cat !== last && ui.mCat === 'all' && m === 'cours') { out += `<p class="grp">${esc(markets.categories[i.cat] || i.cat)}</p>`; last = i.cat; }
    const h = periodSlice(i.h, p), open = ui.open === i.s;
    out += `<div class="mk"><button class="mk-row" data-open="${esc(i.s)}" aria-expanded="${open}">
      <div><div class="mk-n">${esc(i.n)}</div><div class="mk-s">${esc(i.s)} · ${esc(i.zone)} ${staleTag(i, lastAt(markets.items))}</div>${ldTag(i)}</div>
      <svg class="spark" viewBox="0 0 64 28"><path d="${sparkPath(h, 64, 28)}" fill="none" stroke="var(--${h[h.length - 1] >= h[0] ? 'up' : 'down'})" stroke-width="1.6"/></svg>
      <div class="mk-v"><div class="mk-p">${esc(fmtNum(i.p, i.unit))}</div><span class="pct ${cls(i[p])}">${esc(fmtPct(i[p]))}</span></div></button>
      ${open ? `<div class="mk-detail"><div class="fig" id="chart" data-s="${esc(i.s)}"></div>
        <div class="stats">${[['1J', 'd1'], ['1S', 'w1'], ['1M', 'm1'], ['YTD', 'ytd'], ['1A', 'y1']].map(([l, k]) => `<div>${l}<b class="${cls(i[k])}-t">${esc(fmtPct(i[k]))}</b></div>`).join('')}</div></div>` : ''}</div>`;
  }
  $('#mk-list').innerHTML = out;
  drawChart();
}
let chartRO;
function drawChart() {
  const box = $('#chart');
  if (chartRO) chartRO.disconnect();
  if (!box) return;
  const i = markets.items.find(x => x.s === box.dataset.s);
  const draw = () => {
    const W = box.clientWidth, H = box.clientHeight, h = periodSlice(i.h, st.period === 'd1' || st.period === 'w1' ? 'm1' : st.period);
    if (!W || h.length < 2) return;
    const min = Math.min(...h), max = Math.max(...h), col = h[h.length - 1] >= h[0] ? 'var(--up)' : 'var(--down)';
    const line = sparkPath(h, W, H - 18, 4);
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}"><path d="${line}L${W - 4},${H - 18}L4,${H - 18}Z" fill="${col}" opacity=".12"/>
      <path d="${line}" fill="none" stroke="${col}" stroke-width="2"/>
      <text x="4" y="${H - 3}" font-size="11" fill="var(--muted)">min ${esc(fmtNum(min))}</text>
      <text x="${W - 4}" y="${H - 3}" font-size="11" fill="var(--muted)" text-anchor="end">max ${esc(fmtNum(max))}</text></svg>`;
  };
  chartRO = new ResizeObserver(draw); chartRO.observe(box);
}

/* ---------- Fonds ---------- */
const SORTS = [['rr3', 'Rendement/risque 3A'], ['m1', '1 mois'], ['ytd', 'YTD'], ['y1', '1 an'], ['y2', '2 ans p.a.'], ['y3', '3 ans p.a.'], ['y5', '5 ans p.a.'], ['ter', 'Frais les plus bas']];
const sortLabel = k => (SORTS.find(x => x[0] === k) || [, k])[1];
const terCls = t => t == null ? '' : t <= 0.15 ? 'lo' : t >= 0.5 ? 'hi' : '';
const fmtTer = t => t == null ? 'TER n.d.' : 'TER ' + t.toLocaleString('fr-CH', {maximumFractionDigits: 2}) + ' %';
// « Accessibles CH/UE » = fonds UCITS et fonds de droit suisse ; « Fonds US » = fonds américains.
const domOk = f => st.fDom === 'all' || (st.fDom === 'US' ? f.dom === 'US' : f.dom !== 'US');
function fundsFiltered() {
  return funds.items.filter(f => domOk(f) && (ui.fCat === 'all' || f.cat === ui.fCat));
}
function renderFunds() {
  const inDom = funds.items.filter(domOk);
  chips('#fd-cats', [['all', 'Toutes catégories', inDom.length],
    ...Object.entries(funds.categories).map(([c, l]) => [c, l, inDom.filter(f => f.cat === c).length]).filter(c => c[2])], ui.fCat, 'fcat');
  document.querySelectorAll('#fd-dom button').forEach(b => b.classList.toggle('on', b.dataset.v === st.fDom));
  chips('#fd-sort', SORTS.map(([k, l]) => [k, l]), st.fSort, 'fsort');
  const k = st.fSort, asc = k === 'ter';
  const list = fundsFiltered();
  const ranked = list.filter(f => f[k] != null).sort((a, b) => asc ? a[k] - b[k] : b[k] - a[k]);
  const missing = list.filter(f => f[k] == null);
  if (!list.length) { $('#fd-list').innerHTML = `<p class="empty">${funds.items.length ? 'Aucun fonds pour ces filtres.' : 'Disponible après la première collecte.'}</p>`; return; }
  const val = f => k === 'ter' ? fmtTer(f.ter).replace('TER ', '') : k === 'rr3' ? f.rr3.toLocaleString('fr-CH', {minimumFractionDigits: 2}) : fmtPct(f[k]);
  const row = (f, rank) => {
    const open = ui.fOpen === f.s;
    const kv = [['1 mois', fmtPct(f.m1), f.m1], ['YTD', fmtPct(f.ytd), f.ytd], ['1 an', fmtPct(f.y1), f.y1],
      ['2 ans p.a.', fmtPct(f.y2), f.y2], ['3 ans p.a.', fmtPct(f.y3), f.y3], ['5 ans p.a.', fmtPct(f.y5), f.y5],
      ['Cumul 3 ans', fmtPct(f.c3), f.c3], ['Cumul 5 ans', fmtPct(f.c5), f.c5], ['Volatilité 3A', f.vol3 == null ? '—' : fmtPct(f.vol3).replace('+', ''), null],
      ['Perte max 3A', fmtPct(f.dd3), f.dd3], ['Rend./risque 3A', f.rr3 == null ? '—' : f.rr3.toLocaleString('fr-CH', {minimumFractionDigits: 2}), f.rr3],
      ['Frais (TER)', f.ter == null ? 'n.d.' : fmtTer(f.ter).replace('TER ', '') + (f.ter_src ? ' · ' + f.ter_src : ''), null]];
    return `<div class="mk"><button class="fd-row" data-fopen="${esc(f.s)}" aria-expanded="${open}">
      <span class="rk">${rank ?? '–'}</span>
      <div><div class="fd-n">${esc(f.n)}</div><div class="fd-s"><span>${esc(f.s)}</span><span>${esc(f.type)} · ${esc(f.dom)} · ${esc(f.cur)}</span><span class="ter ${terCls(f.ter)}">${esc(fmtTer(f.ter))}</span>${staleTag(f, lastAt(funds.items))}</div></div>
      <div class="fd-v"><b class="${k === 'ter' || k === 'rr3' ? '' : cls(f[k]) + '-t'}">${f[k] == null ? '—' : esc(val(f))}</b><small>${esc(sortLabel(k))}</small></div></button>
      ${open ? `<div class="mk-detail"><div class="fig" id="fchart" data-s="${esc(f.s)}"></div>
        <div class="kv">${kv.map(([l, v, n]) => `<div>${esc(l)}<b class="${n == null ? '' : cls(n) + '-t'}">${esc(v)}</b></div>`).join('')}</div>
        <div class="docs">${f.doc ? `<a class="btn" href="${esc(f.doc)}" target="_blank" rel="noopener">📄 Fiche produit, DIC, prospectus${f.doc.includes('justetf') ? ' (justETF)' : ' (émetteur)'}</a>` : ''}
          <a class="btn ghost" href="https://www.google.com/search?q=${encodeURIComponent(`${f.isin || f.s} ${f.n} factsheet pdf`)}" target="_blank" rel="noopener">Rechercher la dernière factsheet</a></div>
        ${f.doc && f.doc_ok != null && ![200, 403, 406].includes(f.doc_ok) ? '<p class="hint warn">Lien de fiche à vérifier (dernier contrôle en échec) : utilise la recherche.</p>' : ''}
        <p class="hint" style="margin-top:8px">Cours du ${esc(day(f.at))}${f.isin ? ' · ISIN ' + esc(f.isin) : ''} · historique 5 ans hebdomadaire · ${esc(f.cur)}</p></div>` : ''}</div>`;
  };
  $('#fd-list').innerHTML = ranked.map((f, i) => row(f, i + 1)).join('')
    + (missing.length ? `<p class="grp">Historique insuffisant pour ce critère</p>` + missing.map(f => row(f, null)).join('') : '');
  drawFundChart();
}
let fundRO;
function drawFundChart() {
  const box = $('#fchart');
  if (fundRO) fundRO.disconnect();
  if (!box) return;
  const f = funds.items.find(x => x.s === box.dataset.s);
  const draw = () => {
    const W = box.clientWidth, H = box.clientHeight, h = f.h;
    if (!W || h.length < 2) return;
    const col = h[h.length - 1] >= h[0] ? 'var(--up)' : 'var(--down)', line = sparkPath(h, W, H - 18, 4);
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}"><path d="${line}L${W - 4},${H - 18}L4,${H - 18}Z" fill="${col}" opacity=".12"/><path d="${line}" fill="none" stroke="${col}" stroke-width="2"/>
      <text x="4" y="${H - 3}" font-size="11" fill="var(--muted)">${h.length >= 255 ? 'il y a 5 ans' : 'début'}</text><text x="${W - 4}" y="${H - 3}" font-size="11" fill="var(--muted)" text-anchor="end">aujourd’hui</text></svg>`;
  };
  fundRO = new ResizeObserver(draw); fundRO.observe(box);
}

/* ---------- Réglages ---------- */
const toggle = (key, label, sub, on) => `<label class="tg"><span>${esc(label)}${sub ? `<small>${sub}</small>` : ''}</span>
  <span class="sw"><input type="checkbox" data-${key} ${on ? 'checked' : ''}><i></i></span></label>`;
function renderSettings() {
  $('#set-zones').innerHTML = Object.entries(news.zones || {}).map(([z, l]) => toggle(`zone="${esc(z)}"`, l, '', zoneOn(z))).join('') || '<p class="hint" style="padding:14px">Disponible après la première collecte.</p>';
  $('#auto-seen0').checked = !!st.autoSeen0;
  $('#set-cats').innerHTML = news.categories.map(c => toggle(`cat="${esc(c.id)}"`, c.label, '', !st.hiddenCats.includes(c.id))).join('');
  if (status) {
    const ok = status.feeds.filter(f => f.ok).length, m = status.markets || {};
    const ai = status.ai || {};
    $('#ai-status').textContent = ai.active
      ? `Active (${ai.model}) · ${ai.done} publications analysées au dernier passage · ${ai.pending} en attente${ai.stopped ? ' · ' + ai.stopped : ''}${ai.errors && ai.errors.length ? ' · erreurs : ' + ai.errors.join(' ; ') : ''}`
      : `Inactive : ${ai.reason || 'pas encore lancée'}. Le classement par mots-clés est utilisé.`;
    const nt = status.notify || {};
    $('#notify-status').textContent = nt.active
      ? `Actives · dernier résumé du matin : ${nt.last_digest ? day(nt.last_digest) : 'pas encore envoyé'} · ${nt.alerts || 0} alerte(s) au dernier passage`
      : `Inactives : ${nt.reason || 'pas encore configurées'}.`;
    const rs = status.rates || {}, cs = status.calendar || {};
    $('#ops-status').textContent = `Taux officiels : ${rs.ok ? rs.n + ' séries' : 'indisponibles'}${rs.failed?.length ? ' · échecs : ' + rs.failed.join(' ; ') : ''} · calendrier : ${cs.ok ? cs.n + ' jours avec événements' : 'indisponible'}`;
    $('#src-summary').textContent = `${ok} flux sur ${status.feeds.length} fonctionnent · marchés : ${m.ok ? m.n + ' instruments' : 'erreur'} · fonds : ${status.funds?.ok ? status.funds.n : 'erreur'} · vérifié ${rel(status.updated)}`;
    const why = f => /429|503|Too Many|Service Unavailable|bloque temporairement/.test(f.err || '') ? 'Google News limite les requêtes (blocage temporaire, rien à régler)' : f.err;
    $('#set-sources').innerHTML = [...status.feeds].sort((a, b) => a.ok - b.ok || (b.fails || 0) - (a.fails || 0)).map(f =>
      `<div class="tg"><span>${esc(f.name)}<small>${esc(f.zone)} · ${f.ok ? esc(f.n + ' éléments') : esc(why(f)) + ` · ${f.fails > 1 ? f.fails + ' passages d’affilée' : '1 passage'}${f.last_ok ? ' · dernier succès ' + esc(rel(f.last_ok)) : ''}`}</small></span><span class="${f.ok ? 'ok' : (f.fails || 1) >= 3 ? 'ko' : 'warn'}">${f.ok ? 'OK' : (f.fails || 1) >= 3 ? 'Panne' : 'Raté'}</span></div>`).join('');
  } else $('#src-summary').textContent = 'État des sources disponible après la première collecte.';
}

/* ---------- rendu global ---------- */
const titles = {today: "Aujourd'hui", news: 'Veille', agenda: 'Agenda', markets: 'Marchés', research: 'Analyses', settings: 'Réglages'};
const VIEWS = ['today', 'news', 'agenda', 'markets', 'funds', 'research', 'settings'];
function render() {
  const tab = st.tab, view = tab === 'markets' && st.mkMode === 'fonds' ? 'funds' : tab;
  for (const t of VIEWS) $('#v-' + t).hidden = t !== view;
  $('#mk-mode').hidden = tab !== 'markets';
  if (tab === 'markets') { chips('#mk-mode', MKM, st.mkMode, 'mkm'); const on = $('#mk-mode .on'); if (on) $('#mk-mode').scrollLeft = on.offsetLeft - 16; }
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  $('#settings-btn').classList.toggle('on', tab === 'settings');
  $('#title').textContent = titles[tab];
  const upd = tab === 'research' ? research?.updated : view === 'markets' ? markets.updated : view === 'funds' ? funds.updated : tab === 'agenda' ? cal.updated : news.updated;
  const asOf = view === 'markets' ? lastAt(markets.items) : view === 'funds' ? lastAt(funds.items) : '';
  $('#meta').textContent = upd ? `Actualisé ${stamp(upd)} (${rel(upd)})${asOf ? ` · cours au ${day(asOf)}` : ''}${tab === 'news' && ui.newCount ? ` · ${ui.newCount} nouveautés` : ''}` : 'En attente de la première collecte';
  $('#badge').hidden = !ui.newCount; $('#badge').textContent = ui.newCount > 99 ? '99+' : ui.newCount;
  const hot = hotNews().length;
  $('#badge-today').hidden = !hot; $('#badge-today').textContent = hot;
  ({today: renderToday, news: renderNews, agenda: renderAgenda, markets: renderMarkets, funds: renderFunds, research: renderResearch, settings: renderSettings})[view]();
}

/* ---------- Aujourd'hui ---------- */
const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const hotNews = () => collapse(news.items.filter(i => zoneOn(i.z) && i.ai?.p === 3 && !st.read[i.id] && Date.now() - new Date(i.d) < 14 * 864e5));
function signals() {
  const out = [], M = macro;
  if (!M) return out;
  const r = M.vol?.ratio;
  if (r != null && r >= 1) out.push(['vol', '🔥', `VIX inversé : ratio 1M/3M ${r.toLocaleString('fr-CH', {maximumFractionDigits: 2})}`, 'Stress aigu, la protection immédiate coûte plus cher que la protection à 3 mois.']);
  for (const x of M.vol?.fx || []) {
    if (x.pct >= 90) out.push(['vol', '⚡', `${x.c} très agitée : vol. 20 j ${x.v1m.toLocaleString('fr-CH', {maximumFractionDigits: 1})} %`, `Rang ${x.pct}/100 sur un an : marges et coût des couvertures sous pression.`]);
    else if (x.pct <= 10) out.push(['vol', '😴', `${x.c} très calme : vol. 20 j ${x.v1m.toLocaleString('fr-CH', {maximumFractionDigits: 1})} %`, `Rang ${x.pct}/100 sur un an : couverture bon marché.`]);
  }
  for (const x of M.cot || []) {
    if (x.idx <= 10 || x.idx >= 90) out.push(['cot', '⚖️', `${x.c} : fonds spéculatifs ${x.idx <= 10 ? 'extrêmement vendeurs' : 'extrêmement acheteurs'}`, `Indice 3 ans ${x.idx}/100 (CFTC au ${day(x.at)}) : risque de débouclage brutal.`]);
  }
  const bp = v => (v > 0 ? '+' : '') + Math.round(v) + ' pb';
  for (const x of M.spreads || []) {
    if (x.m1 != null && Math.abs(x.m1) >= 25) out.push(['taux', '↔️', `${x.n} : ${Math.round(x.v)} pb`, `${bp(x.m1)} en un mois : moteur probable des devises concernées.`]);
  }
  for (const [c, cv] of Object.entries(M.curves || {})) {
    const g = t => (cv.pts || []).find(p => p.t === t);
    const a = g('2A'), b = g('10A');
    if (!a || !b || a.m1 == null || b.m1 == null) continue;
    const now = (b.v - a.v) * 100, prev = (b.m1 - a.m1) * 100, dlt = now - prev;
    if (Math.sign(now) !== Math.sign(prev) && Math.abs(dlt) >= 5) out.push(['taux', '📐', `Pente 2-10 ans ${c} ${now < 0 ? "s'inverse" : 'redevient positive'} : ${bp(now)}`, `Contre ${bp(prev)} il y a un mois.`]);
    else if (Math.abs(dlt) >= 20) out.push(['taux', '📐', `Pente 2-10 ans ${c} : ${bp(now)}`, `${dlt > 0 ? 'Repentification' : 'Aplatissement'} de ${bp(Math.abs(dlt)).replace('+', '')} en un mois.`]);
  }
  return out;
}
function renderToday() {
  const now = new Date(), t0 = isoDay(now), nx = new Date(now);
  do nx.setDate(nx.getDate() + 1); while (nx.getDay() === 0 || nx.getDay() === 6);
  const t1 = isoDay(nx);
  const dayEv = iso => ((cal.days || []).find(d => d.d === iso)?.ev || []).filter(e => e.k !== 'closed' || e.major);
  const evLine = e => e.k === 'closed' ? `<p class="cal-e">🚫 <b>${esc(e.ccy)}</b> place fermée : ${esc(e.t)}</p>`
    : `<p class="cal-e">${EVL[e.k] || '•'} ${e.who ? `<b>${esc(e.who)}</b> ` : e.k === 'eco' && e.ccy ? `<b>${esc(e.ccy)}</b> ` : ''}${e.h ? `<span class="cal-h">${esc(e.h)}</span> ` : ''}${esc(e.t)}${e.dossier ? ` <small>(${esc(e.dossier)})</small>` : ''}</p>`;
  const evBlock = (lab, iso) => { const ev = dayEv(iso); return `<div class="td-d"><b>${lab}</b><small>${esc(new Date(iso + 'T12:00:00').toLocaleDateString('fr-CH', {weekday: 'long', day: 'numeric', month: 'long'}))}</small>${ev.length ? ev.map(evLine).join('') : '<p class="cal-e muted">Rien de majeur.</p>'}</div>`; };
  const sig = signals();
  const hot = hotNews();
  const F = [...(fcs.fc || [])].sort((a, b) => b.d0.localeCompare(a.d0)).slice(0, 3);
  $('#today').innerHTML = `
    <p class="grp">Agenda</p>${cal.days?.length ? `<div class="td">${evBlock("Aujourd'hui", t0)}${evBlock(nx.getDay() === 1 && now.getDay() >= 5 ? 'Lundi' : 'Demain', t1)}</div>` : '<p class="empty">Calendrier disponible après la prochaine collecte.</p>'}
    <button class="more ghost" data-tab="agenda">Agenda complet →</button>
    <p class="grp">Signaux de marché</p>
    ${!macro ? '<p class="empty">Données disponibles après la prochaine collecte.</p>' : sig.length ? `<div class="sig">${sig.map(([go, ic, h, sub]) => `<button class="sig-r" data-mkgo="${go}"><span>${ic}</span><div><b>${esc(h)}</b><small>${esc(sub)}</small></div><i>›</i></button>`).join('')}</div>`
      : '<p class="empty ok">Aucun signal extrême : VIX en contango, aucune devise aux extrêmes de volatilité ou de positionnement, écarts de taux stables sur un mois.</p>'}
    <p class="grp">Priorité haute non lue${hot.length ? ` (${hot.length})` : ''}</p>
    ${hot.length ? grouped(hot.slice(0, 6)) + (hot.length > 6 ? `<button class="more" data-prio="1">Voir les ${hot.length} dans la Veille →</button>` : '') : '<p class="empty ok">Rien en priorité haute non lu sur 14 jours.</p>'}
    ${F.length ? `<p class="grp">Dernières prévisions chiffrées</p>${F.map(fcCard).join('')}<button class="more ghost" data-rsgo="fc">Registre des prévisions →</button>` : ''}
    <p class="hint">Seuils : VIX 1M/3M ≥ 1 ; volatilité réalisée des devises au-dessus de 90 ou sous 10 sur un an ; positionnement CFTC au-dessus de 90 ou sous 10 sur 3 ans ; écart de taux 2 ans qui bouge de 25 pb ou plus en un mois ; pente 2-10 ans qui bouge de 20 pb ou change de signe.</p>`;
}

/* ---------- Analyses (recherche de marché) ---------- */
const TH = {fx: 'Change', taux: 'Taux', banques_centrales: 'Banques centrales', macro: 'Macro', matieres_premieres: 'Matières premières', autre: 'Autre'};
const AS = {EURUSD: 'EUR/USD', USDJPY: 'USD/JPY', USDCHF: 'USD/CHF', EURCHF: 'EUR/CHF', GBPUSD: 'GBP/USD', EURGBP: 'EUR/GBP', AUDUSD: 'AUD/USD', USDCAD: 'USD/CAD', NZDUSD: 'NZD/USD', USDCNY: 'USD/CNY', EURJPY: 'EUR/JPY', US10Y: 'Treasury 10 ans (%)'};
const fcFmt = (v, a) => v == null ? '—' : v.toLocaleString('fr-CH', {maximumFractionDigits: a === 'USDJPY' || a === 'EURJPY' ? 2 : a === 'US10Y' ? 2 : 4});
function fcCard(f) {
  const fmt = fcFmt, nm = id => (research?.houses || []).find(h => h.id === id)?.n || id;
      const up = f.lv > f.s0, prog = f.now != null ? (f.now - f.s0) / (f.lv - f.s0) * 100 : null;
      return `<div class="fc"><div><b>${esc(AS[f.a] || f.a)}</b> → ${fmt(f.lv, f.a)} <small>${up ? 'hausse' : 'baisse'} attendue</small><br><small>${esc(nm(f.h))} · émise le ${esc(day(f.d0))} à ${fmt(f.s0, f.a)}</small></div>
        <div class="r">${f.st === 'done' ? `<b class="${f.ok ? 'up' : 'down'}-t">${f.ok ? '✓ bon sens' : '✗ mauvais sens'}</b><br><small>réel ${fmt(f.s1, f.a)} · écart ${f.err} %</small>`
          : `<b>${fmt(f.now, f.a)}</b><br><small>échéance ${esc(day(f.due))}${prog != null ? ` · ${Math.round(prog)} % du chemin` : ''}</small>`}</div>
        <a href="${esc(f.u)}" target="_blank" rel="noopener">${esc(f.t)}</a></div>`;
}
function medals(hid) {
  const r = (research?.recog || []).filter(x => x.h === hid && x.r <= 5).sort((a, b) => b.y - a.y || a.r - b.r);
  return r.slice(0, 2).map(x => `<span class="medal" title="StarMine (LSEG), prévisions des sondages Reuters">🏅 ${esc(x.ty)} ${esc(x.y)} : n°${x.r}</span>`).join('');
}
function renderResearch() {
  document.querySelectorAll('#rs-view button').forEach(b => b.classList.toggle('on', b.dataset.v === ui.rsView));
  const H = Object.fromEntries((research?.houses || []).map(h => [h.id, h]));
  const nm = id => H[id]?.n || id;
  if (!research) { $('#rs-f').innerHTML = ''; $('#rs-list').innerHTML = '<p class="empty">En attente de la première collecte.</p>'; return; }
  const fmt = fcFmt;
  if (ui.rsView === 'feed') {
    const items = research.items || [];
    const opts = [['all', 'Tout'], ['fc', 'Avec prévision'], ...Object.entries(TH).filter(([k]) => items.some(i => i.ai?.th === k)), ...research.houses.filter(h => items.some(i => i.h === h.id)).map(h => ['h:' + h.id, h.n])];
    $('#rs-f').innerHTML = opts.map(([v, l]) => `<button class="chip${ui.rsF === v ? ' on' : ''}" data-rsf="${esc(v)}">${esc(l)}</button>`).join('');
    const keep = i => ui.rsF === 'all' ? !['matieres_premieres', 'autre'].includes(i.ai?.th) : ( (ui.rsF === 'fc' ? i.ai?.fc?.length : ui.rsF.startsWith('h:') ? i.h === ui.rsF.slice(2) : i.ai?.th === ui.rsF));
    const list = items.filter(keep).slice(0, 80);
    $('#rs-list').innerHTML = list.map(i => `<div class="rs"><div class="rs-h"><b>${esc(nm(i.h))}</b>${medals(i.h)}<span>${esc(day(i.d.slice(0, 10)))}</span>${i.ai ? `<span>· ${esc(TH[i.ai.th] || '')}</span>` : ''}</div>
        <a href="${esc(i.u)}" target="_blank" rel="noopener">${esc(i.t)}</a>
        ${i.ai?.s && i.ai.s !== i.t ? `<p>${esc(i.ai.s)}</p>` : ''}
        ${i.ai?.vu ? `<span class="vu">${esc(i.ai.vu)}</span>` : ''}
        ${(i.ai?.fc || []).map(f => `<span class="vu">🎯 ${esc(AS[f.a] || f.a)} ${fmt(f.lv, f.a)} ${f.dc ? 'au ' + esc(day(f.dc)) : 'à ' + f.hm + ' mois'}</span>`).join(' ')}
        ${!i.ai ? '<p class="hint">Analyse IA en attente.</p>' : ''}</div>`).join('') || '<p class="empty">Aucune note.</p>';
    $('#rs-list').innerHTML += `<p class="hint">Notes publiques des maisons suivies (flux RSS ou Google News, limité aux publications de la maison elle-même). Résumé et prévisions extraits par l'IA depuis le titre et l'extrait seulement : ouvre la note avant de t'en servir. 🏅 = top 5 d'un classement FX StarMine (LSEG) sur les 2 dernières années.</p>`;
    return;
  }
  $('#rs-f').innerHTML = '';
  const F = fcs.fc || [];
  if (ui.rsView === 'fc') {
    const open = F.filter(f => f.st === 'open'), done = F.filter(f => f.st === 'done').reverse();
    const card = fcCard;
    $('#rs-list').innerHTML = `<p class="grp">En cours (${open.length})</p>${open.map(card).join('') || '<p class="empty">Aucune prévision chiffrée relevée pour l\'instant.</p>'}
      ${done.length ? `<p class="grp">Échues (${done.length})</p>${done.map(card).join('')}` : ''}
      <p class="hint">Seules les prévisions chiffrées avec une échéance sont enregistrées. Un niveau trop éloigné du cours (erreur d'extraction probable) est écarté. « Bon sens » = le cours a bougé dans la direction annoncée entre l'émission et l'échéance ; l'écart compare le cours réel au niveau visé. « % du chemin » : 100 % = cible atteinte. Cours Yahoo (clôture).</p>`;
    return;
  }
  const S = research.scores || [];
  const rec = (research.recog || []).filter(x => x.r <= 10);
  const major = t => /major/i.test(t) ? 0 : 1;
  const types = [...new Set(rec.map(x => x.y + '|' + x.ty))].sort((a, b) => major(a) - major(b) || b.localeCompare(a));
  $('#rs-list').innerHTML = `<p class="grp">Notre historique de prévisions</p>
    ${S.length ? `<table class="sc"><tr><th>Maison</th><th>Échues</th><th>Bon sens</th><th>Écart médian</th><th>En cours</th></tr>${S.map(x => `<tr><td>${esc(nm(x.h))}</td><td>${x.n}</td><td>${x.hit == null ? '—' : x.hit + ' %'}</td><td>${x.med == null ? '—' : x.med + ' %'}</td><td>${x.open}</td></tr>`).join('')}</table>` : '<p class="empty">Pas encore de prévision enregistrée.</p>'}
    <p class="hint">Calculé par l'app à partir des prévisions publiques relevées depuis le 9.12.2026. En dessous d'une vingtaine de prévisions échues par maison, le résultat relève du hasard : il faut 6 à 12 mois pour qu'il signifie quelque chose.</p>
    <p class="grp">Reconnaissance : StarMine (LSEG)</p>
    ${types.map(k => { const [y, ty] = k.split('|'); const rows = rec.filter(x => x.y === y && x.ty === ty).sort((a, b) => a.r - b.r);
      return `<table class="sc"><tr><th>${esc(ty)} ${esc(y)}</th><th>Score</th></tr>${rows.map(x => `<tr><td>${x.r}. ${x.h ? `<b>${esc(x.c)}</b>` : esc(x.c)}</td><td>${esc(x.sc)}</td></tr>`).join('')}</table>`; }).join('') || '<p class="empty">Classement indisponible.</p>'}
    <p class="hint">Prix annuels des prévisionnistes les plus précis dans les sondages Reuters, publiés par LSEG (<a href="${esc(research.recog_src)}" target="_blank" rel="noopener">source</a>), relus chaque semaine. En gras : maisons dont la recherche gratuite est suivie ici. Les classements Bloomberg ne sont pas repris : ils sont réservés aux abonnés et ne circulent que via les communiqués des gagnants.</p>`;
}

/* ---------- vu / à lire, annulation ---------- */
let undoTimer;
function act(ids, kind) {
  const orig = new Set(ids);
  ids = [...new Set(ids.flatMap(fam))];  // vu : toute la famille de doublons ; à lire : la seule publication choisie
  const prev = ids.map(id => ({id, r: st.read[id], s: st.saved[id]}));
  for (const id of ids) {
    st.read[id] = Date.now();
    if (kind === 'save' && orig.has(id)) st.saved[id] = news.items.find(i => i.id === id) || st.saved[id];
  }
  ui.newCount = Math.max(0, ui.newCount - orig.size);
  persist();
  const msg = kind === 'save' ? 'Ajoutée à « À lire »' : orig.size > 1 ? `${orig.size} news marquées vues` : 'Marquée vue';
  toast(msg, () => {
    for (const p of prev) {
      if (p.r) st.read[p.id] = p.r; else delete st.read[p.id];
      if (p.s) st.saved[p.id] = p.s; else delete st.saved[p.id];
    }
    persist(); if (triage) triage.i = Math.max(0, triage.i - 1); render(); if (triage) drawTriage();
  });
}
function toast(msg, undo) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button id="undo">Annuler</button>' : ''}`;
  t.hidden = false; t._undo = undo;
  clearTimeout(undoTimer); undoTimer = setTimeout(() => { t.hidden = true; t._undo = null; }, 5000);
}

/* ---------- tri rapide ---------- */
let triage = null;
function openTriage() {
  const q = newsFiltered(false).filter(i => !st.read[i.id])
    .sort((a, b) => prioOf(b) - prioOf(a) || (b.d > a.d ? 1 : -1));
  triage = {q, i: 0, done: 0};
  $('#triage').hidden = false; document.body.classList.add('noscroll'); drawTriage();
}
function closeTriage() { triage = null; $('#triage').hidden = true; document.body.classList.remove('noscroll'); render(); }
function drawTriage() {
  const box = $('#tr-card'), it = triage.q[triage.i], left = triage.q.length - triage.i;
  $('#tr-count').textContent = it ? `${left} restante${left > 1 ? 's' : ''}` : 'Terminé';
  if (!it) {
    box.innerHTML = `<div class="tr-end"><p>✓</p><p>File vidée.</p><button class="tool main" id="tr-close2">Retour à la Veille</button></div>`;
    $('#tr-actions').hidden = true; return;
  }
  $('#tr-actions').hidden = false;
  const p = prioOf(it);
  box.innerHTML = `<div class="tr-in lv${p}">
    <div class="it-h"><span class="z">${esc(it.z)}</span><span class="src">${esc(it.sn)}</span><span>· ${esc(rel(it.d))}</span></div>
    <p class="tr-t">${esc(it.t)}</p>
    ${it.ai && it.ai.p >= 2 ? `<p class="prio p${it.ai.p}">${it.ai.p === 3 ? 'Priorité haute' : 'À suivre'}${it.ai.w ? ' · ' + esc(it.ai.w) : ''}</p>` : it.ai ? `<p class="prio p0">${it.ai.p === 1 ? 'Intérêt faible' : 'Hors périmètre'}</p>` : ''}
    ${it.ai ? `<p class="tr-s">${esc(it.ai.s)}</p>` : ''}
    ${actHTML(it)}
    ${it.s && (!it.ai || it.s !== it.ai.s) ? `<p class="tr-s muted">${esc(it.s)}</p>` : ''}
    <div class="tags">${it.c.filter(c => c !== 'other').map(c => `<span class="tag">${esc(catLabel(c))}</span>`).join('')}</div></div>`;
  box.style.transform = '';
}
function triageDo(kind) {
  const it = triage.q[triage.i];
  if (!it) return;
  if (kind === 'open') { window.open(it.u, '_blank', 'noopener'); act([it.id], 'seen'); }
  else if (kind !== 'skip') act([it.id], kind);
  triage.i++; drawTriage();
}

/* ---------- glisser (Veille et tri rapide) ---------- */
let sw = null;
document.addEventListener('touchstart', e => {
  const el = e.target.closest('.swipe > .item, #tr-card');
  const x = e.touches[0].clientX;
  if (!el || x < 24 || x > innerWidth - 24) return; // bords : geste « retour » d'iOS
  sw = {el, x0: x, y0: e.touches[0].clientY, dx: 0, on: false};
}, {passive: true});
document.addEventListener('touchmove', e => {
  if (!sw) return;
  const dx = e.touches[0].clientX - sw.x0, dy = e.touches[0].clientY - sw.y0;
  if (!sw.on) { if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { sw = null; return; } if (Math.abs(dx) > 12) sw.on = true; else return; }
  e.preventDefault();
  sw.dx = dx; sw.el.style.transition = 'none'; sw.el.style.transform = `translateX(${dx}px)`;
  const wrap = sw.el.parentElement; wrap.classList.toggle('go-l', dx > 80); wrap.classList.toggle('go-r', dx < -80);
}, {passive: false});
document.addEventListener('touchend', () => {
  if (!sw) return;
  const {el, dx, on} = sw; sw = null;
  if (!on) return;
  el.style.transition = ''; el._swiped = Date.now();
  const kind = dx < -80 ? 'seen' : dx > 80 ? 'save' : null;
  el.parentElement.classList.remove('go-l', 'go-r');
  if (!kind) { el.style.transform = ''; return; }
  el.style.transform = `translateX(${dx < 0 ? -innerWidth : innerWidth}px)`;
  setTimeout(() => {
    if (el.id === 'tr-card') triageDo(kind);
    else { act([el.dataset.id], kind); render(); }
  }, 180);
});

/* ---------- interactions ---------- */
document.addEventListener('click', e => {
  const t = e.target.closest('button,a');
  if (!t) return;
  const d = t.dataset;
  const card = t.closest('.item, #tr-card');
  if (card && card._swiped && Date.now() - card._swiped < 400) { e.preventDefault(); return; }
  if (d.regnews) {
    e.preventDefault(); e.stopPropagation();
    if (st.regNews[d.regnews]) { delete st.regNews[d.regnews]; delete st.reg['n|' + d.regnews]; toast('Retiré du registre'); }
    else {
      const it = news.items.find(i => i.id === d.regnews) || st.saved[d.regnews];
      if (it) { const a = it.ai || {}; st.regNews[d.regnews] = {t: it.t, u: it.u, d: it.d, sn: it.sn, e: a.e || '', a: a.a || '', pr: a.pr || []}; toast('Ajouté au registre (onglet Agenda)'); }
    }
    persist(); render(); if (triage) drawTriage(); return;
  }
  if (d.regnote) {
    e.preventDefault(); e.stopPropagation();
    const cur = (st.reg[d.regnote] || {}).n || '';
    const n = prompt('Commentaire (reste sur cet iPhone, ne pas saisir d’information confidentielle) :', cur);
    if (n !== null) { st.reg[d.regnote] = {...(st.reg[d.regnote] || {}), n: n.trim()}; persist(); render(); }
    return;
  }
  if (t.id === 'reg-export') { exportCSV(); return; }
  if (t.id === 'reg-all') { st.regAll = !st.regAll; persist(); render(); return; }
  if (t.closest('#cal-f')) { st.calF = d.v; persist(); render(); return; }
  if (d.seen) { e.preventDefault(); e.stopPropagation(); act([d.seen], 'seen'); render(); return; }
  if (t.id === 'undo') { const u = $('#toast')._undo; $('#toast').hidden = true; if (u) u(); return; }
  if (t.id === 'seen-all') { act(newsFiltered(false).filter(i => !st.read[i.id]).map(i => i.id), 'seen'); render(); return; }
  if (t.id === 'compact') { st.compact = !st.compact; persist(); render(); return; }
  if (t.id === 'triage-open') { openTriage(); return; }
  if (t.id === 'tr-close' || t.id === 'tr-close2') { closeTriage(); return; }
  if (d.tr) { triageDo(d.tr); return; }
  if (d.star) {
    e.preventDefault(); e.stopPropagation();
    const item = news.items.find(i => i.id === d.star) || st.saved[d.star];
    if (st.saved[d.star]) delete st.saved[d.star]; else st.saved[d.star] = item;
    persist(); render(); return;
  }
  if (t.matches('a.item, a.dup')) { for (const x of fam(d.id)) st.read[x] = Date.now(); persist(); setTimeout(render, 300); return; }
  if (d.tab) {
    if (st.tab === 'news' && d.tab !== 'news') { st.lastSeen = news.updated; ui.newCount = 0; }
    st.tab = d.tab; persist(); render(); scrollTo(0, 0); return;
  }
  if (d.nzone) { ui.nZone = d.nzone; ui.nCat = 'all'; ui.limit = PAGE; render(); return; }
  if (d.ncat) { ui.nCat = d.ncat; ui.limit = PAGE; render(); return; }
  if (d.mzone) { ui.mZone = d.mzone; ui.mCat = 'all'; render(); return; }
  if (d.mcat) { ui.mCat = d.mcat; ui.tile = null; render(); return; }
  if (d.cmap) { ui.cmap = d.cmap; ui.tile = null; render(); return; }
  if (d.tile) { ui.tile = ui.tile === d.tile ? null : d.tile; render(); return; }
  if (d.mkm) { st.mkMode = d.mkm; ui.tile = null; ui.open = null; persist(); render(); return; }
  if (d.mkgo) { st.tab = 'markets'; st.mkMode = d.mkgo; persist(); render(); scrollTo(0, 0); return; }
  if (d.prio) { st.tab = 'news'; st.mode = 'prio'; ui.nZone = ui.nCat = 'all'; ui.limit = PAGE; persist(); render(); scrollTo(0, 0); return; }
  if (d.rsgo) { st.tab = 'research'; ui.rsView = d.rsgo; render(); scrollTo(0, 0); return; }
  if (d.fcat) { ui.fCat = d.fcat; render(); return; }
  if (d.fsort) { st.fSort = d.fsort; persist(); render(); return; }
  if (d.fopen) { ui.fOpen = ui.fOpen === d.fopen ? null : d.fopen; render(); return; }
  if (t.closest('#fd-dom')) { st.fDom = d.v; ui.fCat = 'all'; persist(); render(); return; }
  if (d.open) { ui.open = ui.open === d.open ? null : d.open; render(); return; }
  if (t.closest('#news-mode')) { st.mode = d.v; ui.limit = PAGE; persist(); render(); return; }
  if (t.closest('#rs-view')) { ui.rsView = d.v; render(); return; }
  if (d.rsf) { ui.rsF = d.rsf; render(); return; }
  if (t.closest('#mk-period')) { st.period = d.v; persist(); render(); return; }
  if (t.id === 'more') { ui.limit += PAGE; render(); return; }
  if (t.id === 'refresh') { load(); return; }
  if (t.id === 'mark-all') { for (const i of news.items) st.read[i.id] = 1; ui.newCount = 0; persist(); t.textContent = 'Tout est marqué comme lu'; return; }
  if (t.id === 'reset') { const saved = st.saved; st = {...defaults, saved, zones: Object.keys(news.zones || {})}; persist(); render(); }
});
document.addEventListener('change', e => {
  const d = e.target.dataset;
  if (d.zone) {
    const z = new Set(st.zones); e.target.checked ? z.add(d.zone) : z.delete(d.zone); st.zones = [...z];
    ui.nZone = ui.mZone = 'all';
  }
  if (e.target.id === 'show-stable') { st.showStable = e.target.checked; persist(); render(); return; }
  if (d.regst) { st.reg[d.regst] = {...(st.reg[d.regst] || {}), s: e.target.value}; persist(); render(); return; }
  if (e.target.id === 'auto-seen0') { st.autoSeen0 = e.target.checked; persist(); load(); return; }
  if (d.cat) {
    const c = new Set(st.hiddenCats); e.target.checked ? c.delete(d.cat) : c.add(d.cat); st.hiddenCats = [...c];
  }
  persist();
});
let qTimer;
$('#q').addEventListener('input', e => { clearTimeout(qTimer); qTimer = setTimeout(() => { ui.q = e.target.value; ui.limit = PAGE; renderNews(); }, 150); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });

/* Nettoyage : on oublie les « lus » de plus de 120 jours */
const old = Date.now() - 120 * 864e5;
for (const [k, v] of Object.entries(st.read)) if (v !== 1 && v < old) delete st.read[k];

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
load();
}
