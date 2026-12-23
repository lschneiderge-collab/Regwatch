'use strict';
/* Recherche avancée : un formulaire, une requête écrite dans la syntaxe de chaque moteur. Rien ne part avant l'ouverture d'un moteur. */
const TYPES = { pdf: ['pdf'], doc: ['docx', 'doc'], xls: ['xlsx', 'xls', 'csv'], ppt: ['pptx', 'ppt'] };
const PRESETS = {
  pdf: ['Rapports PDF', { type: 'pdf', any: 'rapport, report, étude, study' }],
  month: ['30 derniers jours', { from: () => iso(-30), to: () => '' }],
  li: ['Profils LinkedIn', { site: 'linkedin.com/in', type: '' }],
  ch: ['Administration suisse', { site: 'admin.ch' }],
  eu: ['Institutions de l\'UE', { site: 'europa.eu' }]
};
const iso = n => new Date(Date.now() + n * 864e5).toLocaleDateString('sv');
const list = s => (s || '').split(/[,;\n]/).map(x => x.trim()).filter(Boolean);
const bare = s => s.replace(/["“”«»]/g, ' ').replace(/\s+/g, ' ').trim();
const quote = s => /\s/.test(bare(s)) ? `"${bare(s)}"` : bare(s);
const siteOf = s => s.replace(/^site:/i, '').replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/[\s?#].*$/, '').replace(/\/+$/, '');
const isSite = s => /^(https?:\/\/)?([\p{L}\d-]+\.)+\p{L}{2,}(\/\S*)?$/u.test(s);

/* Chaque moteur : or = syntaxe du « ou » (vide = non garanti), ce qu'il ne sait pas faire est signalé et non envoyé. */
const ENGINES = [
  { n: 'Google', or: ' OR ', type: 'filetype', title: 'intitle', url: 'inurl', date: 'op', link: (q, f) => `https://www.google.com/search?q=${q}${f.lang ? '&lr=lang_' + (f.lang === 'zh' ? 'zh-CN' : f.lang) : ''}`, lang: 'link' },
  { n: 'Google Actualités', or: ' OR ', type: '', title: 'intitle', url: 'inurl', date: 'op', link: (q, f) => `https://www.google.com/search?tbm=nws&q=${q}${f.lang ? '&lr=lang_' + (f.lang === 'zh' ? 'zh-CN' : f.lang) : ''}`, lang: 'link' },
  { n: 'Bing', or: ' OR ', type: 'filetype', title: 'intitle', url: '', date: '', lang: 'language', link: q => `https://www.bing.com/search?q=${q}` },
  { n: 'DuckDuckGo', or: '', type: 'filetype', title: 'intitle', url: 'inurl', date: 'link', lang: '', link: (q, f) => `https://duckduckgo.com/?q=${q}${f.from || f.to ? `&df=${f.from || '1990-01-01'}..${f.to || iso(0)}` : ''}` },
  { n: 'Yandex', or: ' | ', type: 'mime', title: 'title', url: '', date: 'yandex', lang: 'lang', link: q => `https://yandex.com/search/?text=${q}` }
];
function compose(f, e) {
  const p = [], miss = [], group = l => l.length > 1 ? `(${l.join(e.or)})` : l[0];
  const pick = (l, what) => { if (e.or || l.length < 2) return group(l); miss.push(what); return l[0]; };
  if (bare(f.phrase)) p.push(`"${bare(f.phrase)}"`);
  if (f.words.trim()) p.push(f.words.trim().replace(/\s+/g, ' '));
  const any = list(f.any).map(quote).filter(Boolean);
  if (any.length) { p.push(e.or ? group(any) : any.join(' ')); if (!e.or && any.length > 1) miss.push('« au moins un » approximatif'); }
  for (const x of list(f.not)) p.push(isSite(x) ? '-site:' + siteOf(x) : '-' + quote(x));
  const sites = list(f.site).map(siteOf).filter(Boolean);
  if (sites.length) p.push(pick(sites.map(x => 'site:' + x), 'un seul site pris en compte'));
  if (f.type) e.type ? p.push(e.or ? group(TYPES[f.type].map(x => `${e.type}:${x}`)) : `${e.type}:${TYPES[f.type][0]}`) : miss.push('type de fichier ignoré');
  for (const [k, lab] of [['title', 'titre'], ['url', 'adresse']]) {
    const w = bare(f[k]).split(' ').filter(Boolean); if (!w.length) continue;
    e[k] ? p.push(...w.map(x => `${e[k]}:${x}`)) : miss.push(lab + ' ignoré' + (k === 'url' ? 'e' : ''));
  }
  if (f.from || f.to) {
    if (e.date === 'op') { if (f.from) p.push('after:' + f.from); if (f.to) p.push('before:' + f.to); }
    else if (e.date === 'yandex') p.push(`date:${(f.from || '1990-01-01').replace(/-/g, '')}..${(f.to || iso(0)).replace(/-/g, '')}`);
    else if (!e.date) miss.push('dates ignorées');
  }
  if (f.lang) { if (!e.lang) miss.push('langue ignorée'); else if (e.lang !== 'link') p.push(`${e.lang}:${f.lang}`); }
  const q = p.join(' '); return { q, miss, href: e.link(encodeURIComponent(q), f) };
}

let techMode = 'item';
const advForm = () => Object.fromEntries(['phrase', 'words', 'any', 'not', 'site', 'type', 'lang', 'title', 'url', 'from', 'to'].map(k => [k, $('#adv').elements['a-' + k].value]));
function drawAdv() {
  const f = advForm(), out = $('#adv-out');
  if (!$('#adv-pre').children.length) $('#adv-pre').innerHTML = Object.entries(PRESETS).map(([k, [n]]) => `<button type="button" class="chip" data-preset="${k}">${esc(n)}</button>`).join('');
  if (f.from && f.to && f.from > f.to) { out.innerHTML = '<p class="hint err">La date de début est après la date de fin.</p>'; return; }
  if (![f.phrase, f.words, f.any, f.site, f.title, f.url].some(x => x.trim())) { out.innerHTML = '<p class="hint">Remplis au moins un champ : la requête s\'écrit ici au fur et à mesure.</p>'; return; }
  const g = compose(f, ENGINES[0]).q;
  out.innerHTML = `<div class="panel"><h3>Requête</h3><p id="adv-q">${esc(g)}</p>${f.lang ? `<p>Langue : ${esc($('#adv').elements['a-lang'].selectedOptions[0].textContent)}</p>` : ''}<p class="hint">Syntaxe Google. Chaque moteur ci-dessous reçoit la sienne.</p><div class="acts"><button type="button" data-advdo="copy">Copier</button><button type="button" data-case="keep" data-t="Recherche avancée" data-src="GeoIntel">Ajouter au dossier</button></div></div>`
    + ENGINES.map(e => { const { q, miss, href } = compose(f, e); return `<a class="row tool" href="${esc(href)}" target="_blank" rel="noopener noreferrer" data-tool="${esc(e.n)}" data-val="${esc(q)}"><span><b>${esc(e.n)}</b><small class="${miss.length ? 'err' : ''}">${esc(miss.length ? miss.join(', ').replace(/^./, c => c.toUpperCase()) : 'Tous les critères sont transmis')}</small></span></a>`; }).join('')
    + '<p class="hint">Quand rien ne correspond, un moteur peut abandonner un critère sans le dire : vérifie le site et la date de chaque résultat. Les dates sont celles estimées par le moteur.</p><p class="hint">Un document confidentiel exposé par erreur reste confidentiel : ne le télécharge pas, signale-le à son propriétaire.</p>';
}
function drawMove() { const v = $('#mv-q').value.trim(); $('#mv-tools').innerHTML = '<h2>Avions</h2>' + tools('plane', v) + '<h2>Navires</h2>' + tools('ship', v) + '<h2>Terrain et satellites</h2>' + tools('ground'); }
function drawTechMode() {
  $$('#tech-mode button').forEach(b => press(b, b.dataset.v === techMode));
  for (const k of ['item', 'adv', 'move']) $('#m-' + k).hidden = k !== techMode;
  if (techMode === 'adv') drawAdv(); if (techMode === 'move') drawMove();
}
const advLink = v => v ? `<div class="acts"><button type="button" data-adv="${esc(v)}">Recherche avancée sur ce nom</button></div>` : '';

document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.closest('#tech-mode')) { techMode = b.dataset.v; drawTechMode(); }
  else if (b.dataset.adv) { $('#adv').reset(); $('#adv').elements['a-phrase'].value = b.dataset.adv; if (!$('#sheet').hidden) closeSheet(); techMode = 'adv'; S.tab = 'tech'; store(); render(); }
  else if (b.dataset.preset) { for (const [k, v] of Object.entries(PRESETS[b.dataset.preset][1])) { const el = $('#adv').elements['a-' + k]; if (k !== 'any' || !el.value.trim()) el.value = typeof v === 'function' ? v() : v; } drawAdv(); }
  else if (b.dataset.advdo === 'copy') navigator.clipboard?.writeText($('#adv-q').textContent).then(() => toast('Requête copiée'), () => toast('Copie refusée par le navigateur'));
  else if (b.id === 'adv-clear') { $('#adv').reset(); drawAdv(); }
});
$('#adv').addEventListener('input', drawAdv);
$('#adv').addEventListener('submit', e => { e.preventDefault(); document.activeElement?.blur(); });
$('#mv-q').addEventListener('input', drawMove);
