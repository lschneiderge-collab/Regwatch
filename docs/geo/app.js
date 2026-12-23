'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const link = u => /^https?:\/\//i.test(u || '') ? esc(u) : '#';
const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const region = new Intl.DisplayNames(['fr'], { type: 'region' });
const country = cc => { try { return region.of(cc); } catch { return cc; } };
const TITLES = { map: 'Événements', image: 'Image', people: 'Personnes', company: 'Entreprises', tech: 'Technique', watch: 'Dossier', about: 'Sources' };
const KEY = 'geowatch';
const S = Object.assign({ tab: 'map', mode: 'map', win: 24, off: [], strict: true, sort: 'n', pass: true, countries: [], log: [], logOn: true }, read());
let D = null, map, land, dots, passes, osm, labels, shown = 40, opener = null;

function read() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } }
function store() { try { localStorage.setItem(KEY, JSON.stringify(S)); return true; } catch { toast('Stockage plein ou bloqué : modification non enregistrée'); return false; } }
function toast(t) { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => e.hidden = true, 2200); }
function ago(iso) {
  const m = Math.max(0, (Date.now() - new Date(iso)) / 6e4);
  return m < 60 ? `${Math.round(m)} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} j`;
}
const css = v => {   // Leaflet dessine sur un canvas : il lui faut la couleur calculée
  const e = document.createElement('i'); e.style.color = `var(--${v})`; document.body.append(e);
  const c = getComputedStyle(e).color; e.remove(); return c;
};
const label = id => D.categories.find(c => c.id === id)?.label || id;
const media = i => i.src >= 12 ? '12+ médias' : i.src > 1 ? `${i.src} médias` : 'Source unique';
const sick = i => i.haz && i.cat === 'health';
const weak = i => !i.haz && (i.ai ? !i.ai.r : i.src < 2 && !i.sure);   // contrôlé par l'IA : c'est elle qui décide
const head = i => sick(i) ? `${i.haz.k}, ${country(i.cc)}` : i.ai?.t || i.a[0].t;
const where = i => sick(i) ? country(i.cc) : i.haz ? i.place : [i.gt === 1 ? '' : i.place, country(i.cc)].filter((x, k, a) => x && a.indexOf(x) === k).join(', ');
const state = i => i.haz ? '' : !i.ai ? 'non contrôlé' : !i.ai.r ? `écarté par l'IA : ${i.ai.why}` : i.sure ? "contrôlé par l'IA" : "contrôlé par l'IA, lieu supposé";
const km = (a, b, c, d) => {
  const r = Math.PI / 180, h = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};

/* ---------- Données ---------- */
async function load() {
  $('#refresh').classList.add('spin');
  try {
    const r = await fetch('../data/geo.json?t=' + Date.now());
    if (!r.ok) throw new Error(r.status);
    D = await r.json();
    D.incidents = corrected(D.incidents);
    // une catastrophe prend la forme d'un dossier, pour une seule liste et une seule carte
    D.all = D.incidents.concat(D.hazards.map(h => ({
      id: h.id, haz: h, cat: h.cat || 'natural', cc: h.cc || '', ...(h.cc && { gt: 1 }), place: h.k, lat: h.lat, lon: h.lon, d: h.d, n: 1, src: 1, sure: true, lvl: h.lvl,
      a: [{ t: h.t, u: h.u, dom: h.src, d: h.d }]
    }))).sort((a, b) => a.d < b.d ? 1 : -1);
    visit(); render();
    const cc = new URLSearchParams(location.search).get('pays');   // lien d'une alerte ntfy
    if (/^[A-Z]{2}$/.test(cc || '')) { history.replaceState(null, '', location.pathname); S.tab = 'map'; render(); openCountry(cc); }
  } catch (e) {
    if (!D) { $('#meta').textContent = 'Données indisponibles. Vérifie la connexion, puis actualise.'; $('#meta').classList.add('warn'); }
    else toast('Actualisation impossible');
  } finally { $('#refresh').classList.remove('spin'); }
}
// Applique les corrections de l'IA, puis réunit les dossiers qui décrivent désormais le même lieu, le même jour.
function corrected(list) {
  const by = new Map(), out = [];
  for (const i of list) {
    if (i.ai?.r && i.a.some(a => a.x) && i.a.some(a => !a.x)) {   // articles d'un autre fait : relégués, et non comptés quand on les connaît tous
      i.a.sort((a, b) => (a.x || 0) - (b.x || 0));
      if (i.n <= i.a.length) { const own = i.a.filter(a => !a.x); i.src = Math.min(i.src, new Set(own.map(a => a.dom)).size); i.dom = [...new Set(own.map(a => a.dom))]; }
    }
    if (i.ai?.r) { const { r, t, n, ...fix } = i.ai; i.was = [i.place, i.cc, i.cat, i.gt]; Object.assign(i, fix); }
    if (!i.ai?.r) { out.push(i); continue; }
    const k = [i.cat, i.cc, i.lat, i.lon, i.d0.slice(0, 10)].join('|'), o = by.get(k);
    if (!o) { by.set(k, i); out.push(i); continue; }
    const [big, sm] = i.src > o.src ? [i, o] : [o, i];
    const urls = new Set(big.a.map(a => a.u));
    big.a = [...big.a, ...sm.a.filter(a => !urls.has(a.u))].slice(0, 8);
    big.n += sm.n; big.dom = [...new Set([...big.dom, ...sm.dom])]; big.ti = [...new Set([...big.ti, ...sm.ti])];
    big.src = Math.min(12, big.dom.length, big.ti.length); big.sure ||= sm.sure; if (sm.d > big.d) big.d = sm.d;
    big.also = [...(big.also || []), sm.id, ...(sm.also || [])];
    if (big !== o) { by.set(k, big); out[out.indexOf(o)] = big; }
  }
  return out;
}
// une épidémie dure : les bulletins de l'OMS (30 jours) restent affichés quelle que soit la période
const inWindow = () => { const min = Date.now() - S.win * 36e5; return D.all.filter(i => (sick(i) || new Date(i.d) >= min) && !(S.strict && weak(i))); };
const visible = () => inWindow().filter(i => !S.off.includes(i.cat));

/* ---------- Rendu ---------- */
function render() {
  $('#title').textContent = TITLES[S.tab];
  const view = S.tab === 'map' ? S.mode : S.tab;
  $$('.view').forEach(v => v.hidden = v.id !== 'v-' + view);
  $$('#tabs button').forEach(b => { const on = b.dataset.tab === S.tab; b.classList.toggle('on', on); on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); });
  $('#filters').hidden = S.tab !== 'map';
  $$('#mode button').forEach(b => press(b, b.dataset.v === S.mode));
  ({ image: drawImage, people: drawPeople, company: drawCompany, tech: drawTech, watch: drawWatch })[S.tab]?.();   // utilisables sans les données d'actualité
  $('#meta').hidden = $('#refresh').hidden = !['map', 'about'].includes(S.tab);
  if (!D) return;
  const old = Date.now() - new Date(D.updated) > 6 * 36e5;
  $('#meta').textContent = `Données d'il y a ${ago(D.updated)}` + (old ? ' : collecte en retard' : '');
  $('#meta').classList.toggle('warn', old);
  $('#win').value = S.win;
  $$('#sort button').forEach(b => press(b, b.dataset.v === S.sort));
  const all = inWindow();
  const left = $('#cats').scrollLeft;
  $('#cats').innerHTML = D.categories.map(c => `<button class="chip" data-cat="${esc(c.id)}" aria-pressed="${!S.off.includes(c.id)}"><i class="c" style="--k:var(--${esc(c.id)})"></i>${esc(c.label)} ${all.filter(i => i.cat === c.id).length}</button>`).join('');
  $('#cats').scrollLeft = left;
  ({ map: drawMap, feed: drawFeed, countries: drawCountries, about: drawAbout })[view]?.();
}
function press(b, on) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }

function card(i) {
  const foot = i.haz ? [i.haz.src, i.haz.s].filter(Boolean).join(' · ') : `${media(i)} · ${state(i)}`;
  return `<button class="card" data-open="${esc(i.id)}"><span class="h"><i class="c" style="--k:var(--${esc(i.cat)})"></i><b>${esc(where(i))}</b><time>${ago(i.d)}</time></span><span class="t">${esc(head(i))}</span><span class="f">${esc(label(i.cat))} · ${esc(foot)}</span></button>`;
}
const cards = (l, none) => l.length ? l.map(card).join('') : `<p class="empty">${none}</p>`;

function drawFeed() {
  const q = fold($('#q').value.trim());
  const l = visible().filter(i => !q || fold(`${i.place} ${i.cc && country(i.cc)} ${head(i)} ${i.a.map(a => a.t).join(' ')}`).includes(q));
  let day = '', h = '';
  for (const i of l.slice(0, shown)) {
    const d = new Date(i.d).toLocaleDateString('fr-CH', { weekday: 'long', day: 'numeric', month: 'long' });
    if (d !== day) h += `<p class="day">${day = d}</p>`;
    h += card(i);
  }
  $('#feed').innerHTML = (q ? '' : recapButton()) + (h || '<p class="empty">Aucun signal. Élargis la période ou réactive des catégories.</p>')
    + (l.length > shown ? `<button class="more" id="more">Afficher plus (${l.length - shown})</button>` : '');
}

function near(p) { return visible().filter(i => !sick(i) && km(p.lat, p.lon, i.lat, i.lon) <= D.chokepoint_km); }
function drawCountries() {
  $('#passages').innerHTML = D.chokepoints.map(p => ({ p, n: near(p).length })).sort((a, b) => b.n - a.n)
    .map(({ p, n }) => `<button class="row" data-pass="${esc(p.id)}"><span><b>${esc(p.name)}</b><small>${esc(p.why)}</small></span><span class="num">${n}<small>signaux</small></span></button>`).join('');
  const by = {};
  for (const i of visible()) if (i.cc) (by[i.cc] ??= { n: 0, k: 0 }, by[i.cc].n += i.haz ? 0 : i.n, by[i.cc].k++);
  const val = { n: cc => by[cc]?.n || 0, x: cc => D.risk[cc]?.x || 0, l: cc => D.advisories[cc]?.l || 0 };
  const ccs = [...new Set([...Object.keys(by), ...(S.sort === 'l' ? Object.keys(D.advisories) : [])])].filter(cc => S.sort !== 'x' || D.risk[cc])
    .sort((a, b) => val[S.sort](b) - val[S.sort](a) || val.n(b) - val.n(a));
  $('#risk-hint').textContent = {
    n: "Nombre d'articles retenus sur la période, dans les catégories actives.",
    x: Object.keys(D.risk).length ? 'Dernier jour complet comparé aux jours précédents (7 au plus), corrigé du volume mondial. ×2 = deux fois plus que d\'habitude. Toutes catégories.' : "Il faut 5 jours d'historique pour calculer la tendance.",
    l: 'Avis du Département d\'État américain : 1 = précautions normales, 4 = ne pas voyager.'
  }[S.sort];
  $('#countries').innerHTML = ccs.slice(0, 60).map(cc => {
    const r = D.risk[cc], a = D.advisories[cc];
    return `<button class="row" data-cc="${esc(cc)}"><span><b>${esc(country(cc))}</b><small>${by[cc]?.k || 0} dossiers</small></span>`
      + (r ? `<span class="num ${r.x >= 1.5 ? 'up' : ''}">×${r.x.toLocaleString('fr-CH', { maximumFractionDigits: 1 })}<small>tendance</small></span>` : '')
      + `<span class="num">${by[cc]?.n || 0}<small>articles</small></span>` + (a ? `<span class="lvl l${+a.l}" aria-label="Niveau US ${+a.l}">${+a.l}</span>` : '') + '</button>';
  }).join('') || '<p class="empty">Aucun pays pour ces filtres.</p>';
}

function drawWatch() {
  drawCase();
  if (!D) return;
  const l = visible().filter(i => S.countries.includes(i.cc));
  $('#watch').innerHTML = (S.countries.length ? '<h2>Pays suivis</h2>' + S.countries.map(cc => `<button class="row" data-cc="${esc(cc)}"><span><b>${esc(country(cc))}</b></span><span class="num">${l.filter(i => i.cc === cc).length}<small>dossiers</small></span></button>`).join('') : '')
    + (S.countries.length ? '<h2>Derniers signaux</h2>' + cards(l.slice(0, 50), 'Rien sur la période dans les pays suivis.') : '')
    || '<h2>Pays suivis</h2><p class="hint">Aucun. Depuis la carte, touche un pays, puis « Suivre ».</p>';
}

function drawAbout() {
  $('#strict').checked = S.strict;
  $('#sources').innerHTML = D.status.map(s => s.id === 'ai' ? aiRow(s) : s.id === 'ntfy' ? bellRow(s) : `<a class="row" style="color:inherit;text-decoration:none" href="${link(s.url)}" target="_blank" rel="noopener"><span><b>${esc(s.name)}</b><small class="${s.ok ? '' : 'err'}">${s.ok ? `${+s.n} éléments à la dernière collecte` + (s.failed ? `, ${+s.failed} fichiers illisibles` : '') + (s.wide ? `, ${+s.wide} bulletins régionaux ou mondiaux non placés` : '') : 'En panne' + (s.last_ok ? `, dernière réponse il y a ${ago(s.last_ok)}` : ', jamais joint') + ' : ' + esc(String(s.err).slice(0, 80))}</small></span></a>`).join('');
}

function aiRow(s) {
  const t = s.checked ? `${+s.checked} événements contrôlés, dont ${+s.off} écartés. ${+s.pending} en attente.` : 'Aucun événement contrôlé pour l\'instant.';
  return `<div class="row"><span><b>${esc(s.name)}</b><small>${t}</small>${s.err ? `<small class="err">Dernier passage : ${esc(String(s.err).slice(0, 100))}</small>` : ''}</span></div>`;
}

function bellRow(s) {
  const t = s.ok ? `Actives. ${+s.n} envoyée${s.n > 1 ? 's' : ''} au dernier passage. ${s.watched ? 'Seuils abaissés pour tes pays.' : 'Aucun pays suivi réglé dans GitHub.'}` : 'Inactives : ' + esc(String(s.err).slice(0, 80));
  return `<div class="row"><span><b>${esc(s.name)}</b><small class="${s.ok ? '' : 'err'}">${t}</small></span></div>`;
}

/* ---------- Carte ---------- */
const polys = f => f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
const inRing = (x, y, r) => {
  let odd = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) odd = !odd;
  return odd;
};
// Le canvas des points couvre celui des pays : on cherche le pays touché par calcul.
function tapCountry({ latlng }) {
  const { lat, lng } = latlng.wrap();
  land?.eachLayer(l => {
    const cc = D?.iso[l.feature.id];
    if (cc && [lng, lng - 360, lng + 360].some(x => polys(l.feature).some(p => inRing(x, lat, p[0]) && !p.slice(1).some(h => inRing(x, lat, h))))) openCountry(cc);
  });
}
async function initMap() {
  map = L.map('map', { zoomControl: false, worldCopyJump: true, minZoom: 1, maxZoom: 12, zoomSnap: .25, renderer: L.canvas({ tolerance: 8 }) }).setView([26, 30], 1.75);
  map.attributionControl.setPrefix(false).addAttribution('Natural Earth · GDELT');
  map.createPane('land').style.zIndex = 250;
  map.createPane('labels').style.zIndex = 450;
  $('#map .leaflet-labels-pane').style.pointerEvents = 'none';
  dots = L.layerGroup().addTo(map); passes = L.layerGroup().addTo(map); labels = L.layerGroup().addTo(map);
  map.on('moveend', drawLabels); map.on('click', tapCountry);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { styleLand(); if (D && S.tab === 'map' && S.mode === 'map') drawMap(); });
  try {
    const topo = await (await fetch('lib/countries-50m.json')).json();
    const world = topojson.feature(topo, topo.objects.countries);
    world.features = world.features.filter(f => f.id !== '010');   // Antarctique : inutile ici, et indessinable en Mercator
    // Russie, Fidji : un contour qui franchit 180° tracerait une ligne à travers toute la carte
    for (const f of world.features) for (const p of polys(f)) for (const r of p)
      for (let k = 1; k < r.length; k++) { const gap = r[k][0] - r[k - 1][0]; if (Math.abs(gap) > 180) r[k] = [r[k][0] - 360 * Math.round(gap / 360), r[k][1]]; }
    land = L.geoJSON(world, { pane: 'land', interactive: false, renderer: L.canvas({ pane: 'land' }) }).addTo(map);
    land.eachLayer(l => { const b = l.getBounds(); l.size = (b.getEast() - b.getWest()) * (b.getNorth() - b.getSouth()); });
    styleLand(); drawLabels();
  } catch { toast('Fond de carte indisponible'); }
}
function styleLand() { land?.setStyle({ color: css('line'), weight: .8, fillColor: css('land'), fillOpacity: osm ? 0 : 1, opacity: osm ? 0 : 1 }); }
function drawLabels() {
  labels.clearLayers();
  const z = map.getZoom();
  if (!land || !D || osm || z < 3) return;
  const view = map.getBounds();
  land.eachLayer(l => {
    const cc = D.iso[l.feature.id];
    if (!cc || l.size * 4 ** z < 9000) return;
    // centre du plus grand polygone : évite de poser « France » au milieu de l'Atlantique
    l.mid ??= (() => {
      const rings = polys(l.feature).map(p => p[0]);
      const box = r => { const x = r.map(p => p[0]), y = r.map(p => p[1]); return [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)]; };
      const b = rings.map(box).sort((a, b) => (b[1] - b[0]) * (b[3] - b[2]) - (a[1] - a[0]) * (a[3] - a[2]))[0];
      return [(b[2] + b[3]) / 2, (b[0] + b[1]) / 2];
    })();
    if (view.contains(l.mid)) L.marker(l.mid, { pane: 'labels', interactive: false, keyboard: false, icon: L.divIcon({ className: 'lb', html: esc(country(cc)) }) }).addTo(labels);
  });
}
function drawMap() {
  map.invalidateSize();
  dots.clearLayers(); passes.clearLayers();
  const l = visible(), groups = {}, col = {};
  D.categories.forEach(c => col[c.id] = css(c.id));
  for (const i of l) (groups[`${i.lat.toFixed(1)},${i.lon.toFixed(1)}`] ??= []).push(i);
  const edge = css('bg');
  Object.values(groups).map(g => {
    const w = {}; let n = 0;
    for (const i of g) { const k = i.haz ? i.lvl * 3 : i.src; w[i.cat] = (w[i.cat] || 0) + k; n += k; }
    return { g, n, wide: g.every(i => i.gt === 1), cat: Object.keys(w).sort((a, b) => w[b] - w[a])[0] };
  }).sort((a, b) => b.n - a.n).forEach(({ g, n, cat, wide }) => {   // les petits par-dessus les gros
    L.circleMarker([g[0].lat, g[0].lon], { radius: Math.min(20, 3.5 + 1.7 * Math.sqrt(n)), ...(wide ? { color: col[cat], weight: 2, dashArray: '3 4', fillOpacity: .15 } : { color: edge, weight: 1, fillOpacity: .78 }), fillColor: col[cat], bubblingMouseEvents: false })
      .on('click', () => openPlace(g)).addTo(dots);
  });
  if (S.pass) for (const p of D.chokepoints)
    L.marker([p.lat, p.lon], { title: p.name, alt: p.name, icon: L.divIcon({ className: 'pass', html: '<b></b>', iconSize: [36, 36] }) }).on('click', () => openPass(p)).addTo(passes);
  $('#b-pass').setAttribute('aria-pressed', S.pass);
  $('#map-count').textContent = `${l.length} dossiers, ${Object.keys(groups).length} lieux`;
  $('#new').innerHTML = recapButton();
  drawLabels();
}

/* ---------- Fiches ---------- */
function sheet(title, body) {
  if ($('#sheet').hidden) opener = document.activeElement;
  $('#sh-title').textContent = title; $('#sh-body').innerHTML = body;
  $('#sheet').hidden = $('#shade').hidden = false; $('#sheet').scrollTop = 0; $('#sh-title').focus();
}
function closeSheet() { $('#sheet').hidden = $('#shade').hidden = true; opener?.focus?.(); if (S.tab === 'watch') drawWatch(); }
// World Monitor : adresse vérifiée, elle accepte position, zoom et couches
const WM = { conflict: 'conflicts,hotspots,military', terror: 'conflicts,hotspots', unrest: 'protests,hotspots', posture: 'military,bases,flights', sanctions: 'sanctions,waterways', cyber: 'cyberThreats,outages', natural: 'natural,weather,fires', health: 'diseaseOutbreaks', country: 'conflicts,hotspots,protests,natural,diseaseOutbreaks', pass: 'waterways,ais,military' };
const wm = (at, zoom, kind) => at ? `<a href="https://www.worldmonitor.app/dashboard?lat=${+at[0]}&lon=${+at[1]}&zoom=${zoom}&view=global&timeRange=7d&layers=${WM[kind]}" target="_blank" rel="noopener noreferrer">World Monitor</a>` : '';
const find = id => D?.all.find(i => i.id === id || i.also?.includes(id)) || S.cases.flatMap(c => c.items).find(x => x.ev?.id === id)?.ev;

function openPlace(g) {
  if (g.length === 1) return openOne(g[0].id);
  sheet(g[0].haz && !sick(g[0]) ? 'Même lieu' : where(g[0]), g.map(card).join(''));
}
function openPass(p) { sheet(p.name, `<p class="hint">${esc(p.why)}. Signaux à moins de ${+D.chokepoint_km} km.</p><div class="acts">${wm([p.lat, p.lon], 6, 'pass')}</div>` + cards(near(p).slice(0, 60), 'Aucun signal sur la période.')); }
function openCountry(cc) {
  const l = visible().filter(i => i.cc === cc), a = D.advisories[cc], r = D.risk[cc];
  sheet(country(cc), `<div class="acts"><button class="main" data-follow="${esc(cc)}">${S.countries.includes(cc) ? 'Ne plus suivre' : 'Suivre'}</button>${a ? `<a href="${link(a.u)}" target="_blank" rel="noopener">Avis US : niveau ${+a.l} sur 4</a>` : ''}${wm(D.centers?.[cc], 4, 'country')}</div>`
    + (r ? `<p class="hint">${+r.n} articles le ${new Date(r.day + 'T12:00').toLocaleDateString('fr-CH', { day: 'numeric', month: 'long' })}, soit ×${r.x.toLocaleString('fr-CH')} par rapport aux jours précédents.</p>` : '')
    + cards(l.slice(0, 60), 'Aucun signal sur la période, avec les filtres actifs.'));
}
function openOne(id) {
  const i = find(id); if (!i) return;
  const la = +i.lat, lo = +i.lon;
  const day = new Date(i.d), from = new Date(day - 12 * 864e5).toISOString().slice(0, 10), to = new Date(+day + 864e5).toISOString().slice(0, 10);
  const vague = i.gt === 1 ? 'pays entier' : i.gt === 2 || i.gt === 5 ? 'région' : '';
  const moved = i.was && (i.was[0] !== i.place || i.was[1] !== i.cc) ? `Placé d'abord par GDELT : ${where({ place: i.was[0], cc: i.was[1], gt: i.was[3] })}. ` : '';
  sheet(sick(i) ? head(i) : i.haz ? i.haz.k : where(i), `<p class="hint">${esc(i.haz ? `${label(i.cat)} · ${i.haz.src}${sick(i) ? '. Point posé au centre du pays' : ''}` : `${country(i.cc)} · ${label(i.cat)} · ${media(i)}`)}. ${i.haz ? '' : (i.ai?.r ? (i.sure ? "Lieu et catégorie contrôlés par une IA, qui peut se tromper. " : "Lieu supposé par une IA, à confirmer. ") + moved : i.ai ? `Écarté par l'IA (${i.ai.why}). ` : 'Pas encore contrôlé par l\'IA : lieu et catégorie automatiques, souvent faux. ') + (vague ? `Position approximative (${vague}).` : '')}</p>
    <div class="acts"><button class="main" data-keep="${esc(id)}">${kept(id) ? 'Retirer du dossier' : 'Garder'}</button><button data-share="${esc(id)}">Partager</button>${i.cc ? `<button data-cc="${esc(i.cc)}">${esc(country(i.cc))}</button>` : ''}</div>
    ${i.ai?.t ? `<p class="lead">${esc(i.ai.t)}</p><p class="hint">Résumé par IA à partir des titres ci-dessous.</p>` : ''}
    ${i.haz?.x ? `<p>${esc(i.haz.x)}</p><p class="hint">Début du bulletin de l'OMS, en anglais.</p>` : ''}
    <h3>${i.haz ? 'Source' : i.n > i.a.length ? `Articles (${i.a.length} sur ${+i.n})` : 'Articles'}</h3>
    ${i.a.map(a => `<a class="card" href="${link(a.u)}" target="_blank" rel="noopener"><span class="h"><b>${esc(a.dom)}</b><time>${a.x ? 'autre fait · ' : ''}${ago(a.d)}</time></span><span class="t">${esc(a.t)}</span></a>`).join('')}
    <h3>Vérifier par toi-même</h3>
    <div class="acts">${wm([la, lo], i.gt === 1 ? 4 : 6, i.cat)}${sick(i) ? '' : `
      <a href="https://browser.dataspace.copernicus.eu/?zoom=12&lat=${la}&lng=${lo}&fromTime=${from}T00:00:00.000Z&toTime=${to}T23:59:59.999Z" target="_blank" rel="noopener">Satellite récent</a>
      <a href="https://firms.modaps.eosdis.nasa.gov/map/#d:24hrs;@${lo},${la},9z" target="_blank" rel="noopener">Points chauds NASA</a>
      <a href="https://maps.apple.com/?ll=${la},${lo}&z=12&t=k" target="_blank" rel="noopener">Plans</a>`}
      <a href="https://news.google.com/search?q=${encodeURIComponent(sick(i) ? `${i.haz.k.replace(/[()]/g, '')} ${country(i.cc)}` : i.haz ? i.a[0].t : `${i.place} ${country(i.cc)}`)}&hl=fr&gl=CH&ceid=CH:fr" target="_blank" rel="noopener">Presse en français</a>
      <button data-copy="${la}, ${lo}">Copier ${la}, ${lo}</button>
    </div>`);
}
async function share(id) {
  const i = find(id);
  const text = `${sick(i) || !i.haz ? where(i) : i.haz.k} · ${label(i.cat)}\n${head(i)}\n${i.haz ? i.haz.src : `${media(i)}, ${state(i)}`}\n${i.lat}, ${i.lon}\n${i.a[0].u}`;
  try { if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); toast('Texte copié'); } }
  catch (e) { if (e.name !== 'AbortError') toast('Partage impossible'); }
}

/* ---------- Actions ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  if (d.tab) { if ($('#sheet').hidden === false) closeSheet(); S.tab = d.tab; shown = 40; store(); render(); return; }
  if (b.id === 'sh-close') return closeSheet();   // les fiches du dossier s'ouvrent aussi sans données
  if (d.open && !D) return openOne(d.open);
  if (!D) { if (b.id === 'refresh') load(); return; }
  if (d.cat) { S.off = S.off.includes(d.cat) ? S.off.filter(x => x !== d.cat) : [...S.off, d.cat]; store(); render(); $(`#cats [data-cat="${d.cat}"]`)?.focus({ preventScroll: true }); }
  else if (d.open) openOne(d.open);
  else if (d.cc) openCountry(d.cc);
  else if (d.pass) openPass(D.chokepoints.find(p => p.id === d.pass));
  else if (d.follow) { S.countries = S.countries.includes(d.follow) ? S.countries.filter(x => x !== d.follow) : [...S.countries, d.follow]; store(); openCountry(d.follow); }
  else if (d.keep) { const i = find(d.keep); if (i) { toggleEvent(i); b.textContent = kept(i.id) ? 'Retirer du dossier' : 'Garder'; } }
  else if (d.share) share(d.share);
  else if (d.copy) navigator.clipboard.writeText(d.copy).then(() => toast('Coordonnées copiées'), () => toast('Copie impossible'));
  else if (b.closest('#mode')) { S.mode = d.v; shown = 40; store(); render(); }
  else if (b.closest('#sort')) { S.sort = d.v; store(); render(); }
  else if (b.id === 'more') { shown += 40; drawFeed(); }
  else if (b.id === 'refresh') load();
  else if (b.id === 'b-world') map.setView([26, 30], 1.75);
  else if (b.id === 'b-pass') { S.pass = !S.pass; store(); drawMap(); }
  else if (b.id === 'b-osm') {
    if (osm) { osm.remove(); osm = null; } else osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
    b.setAttribute('aria-pressed', !!osm); styleLand(); drawLabels();
  }
});
$('#shade').addEventListener('click', closeSheet);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });
$('#q').addEventListener('input', () => { shown = 40; if (D) drawFeed(); });
$('#strict').addEventListener('change', e => { S.strict = e.target.checked; store(); });
// l'app revient au premier plan après une longue absence : on recharge
document.addEventListener('visibilitychange', () => { if (!document.hidden && D && Date.now() - new Date(D.updated) > 2 * 36e5) load(); });

$('#win').addEventListener('change', e => { S.win = +e.target.value; shown = 40; store(); if (D) render(); });
// ouvert depuis RegWatch installé : pas de barre Safari, il faut un bouton de retour
$('#back').hidden = new URLSearchParams(location.search).get('from') !== 'regwatch';
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
