'use strict';
/* Depuis ta dernière visite : compare les données affichées avec celles du passage précédent. Tout reste dans le navigateur. */
const SEEN = 'geowatch-seen', GAP = 36e5;   // moins d'une heure d'absence : c'est la même visite
let seen = null;
try { seen = JSON.parse(localStorage.getItem(SEEN)); } catch { /* stockage bloqué : pas de comparaison */ }
const keepSeen = () => { try { localStorage.setItem(SEEN, JSON.stringify(seen)); } catch { /* idem */ } };
function forget() { seen = null; try { localStorage.removeItem(SEEN); } catch { /* idem */ } }

const snapshot = () => ({
  ids: D.all.filter(i => !weak(i)).flatMap(i => [i.id, ...(i.also || [])]),
  risk: Object.fromEntries(Object.entries(D.risk).map(([cc, r]) => [cc, r.x])),
  adv: Object.fromEntries(Object.entries(D.advisories).map(([cc, a]) => [cc, a.l]))
});
function visit() {
  const now = Date.now(), cur = snapshot();
  if (!seen) seen = { base: null };
  else if (now - seen.at > GAP) seen.base = { ...seen.cur, t: seen.at };
  seen.cur = cur; seen.at = now; keepSeen();
}
function recap() {
  const b = seen?.base; if (!b) return null;
  const known = new Set(b.ids), rank = i => (S.countries.includes(i.cc) ? 100 : 0) + (i.haz ? i.haz.lvl * 3 : i.src);
  return {
    t: b.t,
    // un vieux fait que l'IA vient seulement de contrôler n'est pas une nouvelle
    news: D.all.filter(i => !weak(i) && !S.off.includes(i.cat) && ![i.id, ...(i.also || [])].some(x => known.has(x)) && new Date(i.d) > b.t - (sick(i) ? 30 : 1) * 864e5).sort((x, y) => rank(y) - rank(x)),
    up: Object.entries(D.risk).filter(([cc, r]) => r.x >= 1.5 && r.x - (b.risk[cc] ?? 1) >= .3).sort((x, y) => y[1].x - x[1].x).slice(0, 5),
    adv: Object.entries(D.advisories).filter(([cc, a]) => b.adv[cc] && a.l > b.adv[cc])
  };
}
function recapButton() {
  const r = recap(), n = r && r.news.length + r.up.length + r.adv.length;
  return n ? `<button class="recap" data-recap="open">${r.news.length ? `${r.news.length} nouveau${r.news.length > 1 ? 'x' : ''}` : 'Du nouveau'} depuis ta visite</button>` : '';
}
function openRecap() {
  const r = recap(); if (!r) return;
  const row = (cc, small, num) => `<button class="row" data-cc="${esc(cc)}"><span><b>${esc(country(cc))}</b><small>${small}</small></span>${num}</button>`;
  const x = v => '×' + v.toLocaleString('fr-CH', { maximumFractionDigits: 1 });
  sheet('Depuis ta dernière visite', `<p class="hint">Le ${stamp(r.t)}, il y a ${ago(new Date(r.t))}. Catégories actives, signaux faibles exclus.</p><div class="acts"><button data-recap="ok">Tout marquer comme vu</button></div>`
    + (r.up.length ? '<h3>Pays en hausse</h3>' + r.up.map(([cc, k]) => row(cc, seen.base.risk[cc] ? `${x(seen.base.risk[cc])} à ta dernière visite` : 'pas de tendance à ta dernière visite', `<span class="num up">${x(k.x)}<small>tendance</small></span>`)).join('') : '')
    + (r.adv.length ? '<h3>Avis américain relevé</h3>' + r.adv.map(([cc, a]) => row(cc, `Niveau ${+seen.base.adv[cc]} avant`, `<span class="lvl l${+a.l}">${+a.l}</span>`)).join('') : '')
    + `<h3>${r.news.length > 20 ? `Les 20 plus repris sur ${r.news.length} nouveaux` : `Nouveaux événements (${r.news.length})`}</h3>`
    + cards(r.news.slice(0, 20), 'Aucun nouvel événement.') + (S.countries.length ? '<p class="hint">Tes pays suivis passent en premier.</p>' : ''));
}
document.addEventListener('click', e => {
  const a = e.target.closest('[data-recap]')?.dataset.recap; if (!a || !D) return;
  if (a === 'open') return openRecap();
  seen.base = { ...seen.cur, t: Date.now() }; keepSeen(); closeSheet(); render();
});
document.addEventListener('visibilitychange', () => {
  if (!D || !seen) return;
  if (document.hidden) { seen.at = Date.now(); keepSeen(); }
  else if (Date.now() - seen.at > GAP) { visit(); render(); }
});
