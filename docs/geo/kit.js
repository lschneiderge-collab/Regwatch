'use strict';
/* Toolkit : ce qui se fait dans l'app (EXIF, empreinte, DNS, IP…) puis les outils externes préremplis. */
const FIELDS = {
  user: { ph: 'Pseudo', type: 'text', hint: 'Même pseudo ne veut pas dire même personne : recouper photo, bio et liens croisés.' },
  mail: { ph: 'nom@exemple.com', type: 'email', hint: 'Certains outils avertissent le titulaire ou gardent ta recherche.' },
  phone: { ph: '+41 22 000 00 00', type: 'tel', hint: 'Les outils « États-Unis » ne contiennent que des données américaines et bloquent souvent les connexions depuis l\'Europe.' },
  name: { ph: 'Prénom Nom ou société', type: 'text', hint: 'Les outils « États-Unis » ne contiennent que des données américaines et bloquent souvent les connexions depuis l\'Europe.' }
};
let who = 'user';
const vals = { user: '', mail: '', phone: '', name: '', tech: '', img: '' };

function fill(tpl, v) {
  return tpl.replace('{q}', encodeURIComponent(v)).replace('{raw}', encodeURI(v)).replace('{s}', encodeURIComponent(v.trim().replace(/\s+/g, '-'))).replace('{n}', v.replace(/\D/g, ''));
}
function tools(kind, v = '') {
  return TOOLS[kind].map(t => {
    const pre = v && t.q, how = !v ? '' : pre ? '' : t.t === 'Ordinateur' ? '' : 'à coller';
    return `<a class="row tool" href="${esc(pre ? fill(t.q, v) : t.u)}" target="_blank" rel="noopener noreferrer" data-tool="${esc(t.n)}" data-val="${esc(v)}"${how ? ' data-paste="1"' : ''}><span><b>${esc(t.n)}</b><small>${esc(t.d)}</small></span>${t.t ? `<span class="tagx">${esc(t.t)}</span>` : ''}${how ? `<span class="tagx">${how}</span>` : ''}</a>`;
  }).join('');
}
const facts = o => '<dl class="facts">' + Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('') + '</dl>';
async function json(u) { const r = await fetch(u, { referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(12000) }); if (r.status === 404) return null; if (!r.ok) throw new Error('réponse ' + r.status); return r.json(); }
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
/* Une réponse arrivée après une nouvelle recherche ne doit pas écraser celle-ci. */
let turn = 0;
async function block(el, title, src, fn) {
  const box = document.createElement('div'); box.className = 'panel';
  box.innerHTML = `<h3>${esc(title)}</h3><p class="hint">Recherche…</p>`; el.append(box);
  const mine = turn;
  let body; try { body = await fn(); } catch (e) { body = `<p class="hint err">Pas de réponse de ${esc(src)}. Ce n'est pas un résultat négatif.</p>`; }
  if (mine === turn) box.innerHTML = `<h3>${esc(title)}</h3>${body}<p class="hint">Source : ${esc(src)}</p>`;
}

/* ---------- Image ---------- */
let photo = null;
function drawImage() { if (!$('#rev').children.length) drawReverse(); if (!$('#locate').children.length) { $('#locate').innerHTML = tools('locate'); $('#verify').innerHTML = tools('verify'); } }
function drawReverse() {
  const v = vals.img = $('#img-url').value.trim(), ok = /^https?:\/\/\S+\.\S+/i.test(v);
  $('#rev').innerHTML = tools('image', ok ? v : '');
  $('#rev-hint').textContent = v && !ok ? 'Il faut un lien complet, commençant par https://.' : ok ? 'Chaque outil s\'ouvre avec l\'image déjà chargée.' : 'Sans lien, l\'outil s\'ouvre et tu y déposes la photo toi-même. Elle est alors envoyée à ce service.';
}
async function readPhoto(file) {
  const out = $('#exif'); photo = { file }; out.innerHTML = '<p class="hint">Lecture…</p>';
  const mine = photo, buf = await file.arrayBuffer(), sha = hex(await crypto.subtle.digest('SHA-256', buf));
  let x = null; try { x = await exifr.parse(buf, { tiff: true, exif: true, gps: true, xmp: true, iptc: true, icc: false, translateValues: true }); } catch { /* format sans métadonnées lisibles */ }
  if (mine !== photo) return;
  const lat = x?.latitude, lon = x?.longitude, gps = Number.isFinite(lat) && Number.isFinite(lon);
  photo.sha = sha; photo.pos = gps ? [+lat.toFixed(6), +lon.toFixed(6)] : null;
  const when = d => d instanceof Date && !isNaN(d) ? d.toLocaleString('fr-CH', { dateStyle: 'long', timeStyle: 'medium' }) : d;
  const url = URL.createObjectURL(file);
  out.innerHTML = `<div class="panel"><img class="thumb" alt="Aperçu de la photo" src="${url}">
    ${facts({ Fichier: file.name, Taille: `${(file.size / 1024).toLocaleString('fr-CH', { maximumFractionDigits: 0 })} Ko`, Appareil: [x?.Make, x?.Model].filter(Boolean).join(' '), Objectif: x?.LensModel,
      'Prise le': when(x?.DateTimeOriginal), 'Décalage horaire': x?.OffsetTimeOriginal, 'Modifiée le': when(x?.ModifyDate), Logiciel: x?.Software, Auteur: x?.Artist || x?.creator, Position: gps ? photo.pos.join(', ') : '' })}
    ${x ? '' : '<p class="hint">Aucune métadonnée. C\'est normal pour une image reçue par WhatsApp, Instagram, X ou une capture d\'écran.</p>'}
    ${x && !gps ? '<p class="hint">Pas de position. Si la photo vient de ta photothèque, iOS a pu la retirer : dans le sélecteur, touche « Options » et active « Position ».</p>' : ''}
    <div class="acts">${gps ? '<button class="main" data-kit="pin">Voir sur la carte</button><button data-kit="coord">Outils pour ce lieu</button>' : ''}<button data-kit="clean">Copie sans métadonnées</button><button data-kit="sha">Chercher l'empreinte</button></div>
    ${x ? `<details><summary>Toutes les métadonnées (${Object.keys(x).length})</summary>${facts(Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v instanceof Date ? when(v) : typeof v === 'object' ? JSON.stringify(v)?.slice(0, 200) : String(v).slice(0, 200)])))}</details>` : ''}
    <p class="hint">Lecture sur l'iPhone, rien n'est envoyé. Les métadonnées se falsifient facilement : c'est un indice, pas une preuve.</p></div>`;
  out.querySelector('img').onload = e => { photo.w = e.target.naturalWidth; };
  log('Photo analysée', file.name + (gps ? ` (${photo.pos.join(', ')})` : ''), 'EXIF');
}
async function cleanPhoto() {
  try {
    const bmp = await createImageBitmap(photo.file), c = document.createElement('canvas');
    c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .92));
    if (!blob) throw new Error();
    const f = new File([blob], 'photo-sans-metadonnees.jpg', { type: 'image/jpeg' });
    if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f] });
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); }
  } catch (e) { if (e.name !== 'AbortError') toast('Copie impossible pour ce format'); }
}

/* ---------- Personnes ---------- */
function drawPeople() {
  $$('#who button').forEach(b => press(b, b.dataset.v === who));
  const f = FIELDS[who], i = $('#who-q');
  if (i.dataset.who !== who) { i.dataset.who = who; i.type = f.type; i.placeholder = f.ph; i.setAttribute('aria-label', f.ph); i.value = vals[who]; $('#who-live').innerHTML = ''; }
  const v = clean(who, vals[who]);
  $('#who-hint').textContent = f.hint;
  $('#who-go').hidden = who === 'phone' || who === 'name';
  $('#pwd').hidden = who !== 'mail';
  $('#who-tools').innerHTML = (who === 'user' && v ? `<h2>Profils possibles</h2><div class="acts">${Object.entries(PROFILES).map(([n, u]) => `<a href="${esc(fill(u, v))}" target="_blank" rel="noopener noreferrer" data-tool="${n}" data-val="${esc(v)}">${n}</a>`).join('')}</div>` : '') + '<h2>Outils</h2>' + tools(who, v);
}
const clean = (k, v) => { v = v.trim(); return k === 'user' ? v.replace(/^@/, '').replace(/\s+/g, '') : k === 'mail' ? v.toLowerCase() : v; };
async function checkPerson() {
  const v = clean(who, vals[who]), el = $('#who-live'); if (!v) return $('#who-q').focus();
  turn++; el.innerHTML = '';
  const e = encodeURIComponent(v);
  if (who === 'user') {
    log('Pseudo vérifié', v, 'GeoIntel');
    const sites = [
      ['GitHub', `https://api.github.com/users/${e}`, d => d?.login && [d.html_url, [d.name, d.location, d.company, d.blog, 'créé ' + d.created_at?.slice(0, 10)]]],
      ['GitLab', `https://gitlab.com/api/v4/users?username=${e}`, d => d?.[0] && [d[0].web_url, [d[0].name]]],
      ['Hacker News', `https://hacker-news.firebaseio.com/v0/user/${e}.json`, d => d?.id && [`https://news.ycombinator.com/user?id=${e}`, ['créé ' + new Date(d.created * 1000).toISOString().slice(0, 10)]]],
      ['Bluesky', `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(v.includes('.') ? v : v + '.bsky.social')}`, d => d?.handle && [`https://bsky.app/profile/${encodeURIComponent(d.handle)}`, [d.displayName, d.description?.slice(0, 80)]]]
    ];
    await block(el, 'Vérification directe', 'GitHub, GitLab, Hacker News, Bluesky', async () => (await Promise.all(sites.map(async ([n, u, f]) => {
      let r, bad = false;
      try { r = f(await json(u)); } catch (err) { bad = err.message !== 'réponse 400'; }   // Bluesky répond 400 pour un compte inconnu
      return r ? `<a class="row" href="${link(r[0])}" target="_blank" rel="noopener noreferrer"><span><b>${n}</b><small>${esc(r[1].filter(Boolean).join(' · ') || 'Compte trouvé')}</small></span><span class="tagx yes">Trouvé</span></a>`
        : `<div class="row"><span><b>${n}</b></span><span class="tagx">${bad ? 'Pas de réponse' : 'Aucun compte'}</span></div>`;
    }))).join(''));
  } else {
    const m = v.match(/^[^\s@]+@([^\s@]+\.[^\s@]+)$/);
    if (!m) { el.innerHTML = '<p class="hint err">Adresse incomplète.</p>'; return; }
    log('E-mail vérifié', v, 'GeoIntel');
    const h = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)));
    const has = await new Promise(r => { const i = new Image(); i.referrerPolicy = 'no-referrer'; i.onload = () => r(true); i.onerror = () => r(false); i.src = `https://gravatar.com/avatar/${h}?d=404&s=160`; });
    const p = document.createElement('div'); p.className = 'panel';
    p.innerHTML = '<h3>Photo publique (Gravatar)</h3>' + (has ? `<img class="ava" alt="Photo Gravatar" src="https://gravatar.com/avatar/${h}?s=160" referrerpolicy="no-referrer"><div class="acts"><a href="https://gravatar.com/${h}" target="_blank" rel="noopener noreferrer">Profil Gravatar</a></div>` : '<p class="hint">Aucune photo trouvée, ou service injoignable.</p>');
    el.append(p);
    await block(el, `Messagerie de ${m[1]}`, 'Google DNS', async () => {
      const mx = await dns(m[1], 'MX');
      return mx.length ? facts({ 'Reçoit du courrier': 'oui', Serveurs: mx.map(s => s.replace(/^\d+ /, '').replace(/\.$/, '')).join(', ') }) + '<p class="hint">Le domaine reçoit des messages. Cela ne prouve pas que cette adresse existe.</p>' : '<p>Aucun serveur de messagerie : adresse très probablement invalide.</p>';
    });
    await block(el, `Fuites du site ${m[1]}`, 'Have I Been Pwned', () => breaches(m[1]));
  }
}
async function breaches(domain) {
  const l = await json(`https://haveibeenpwned.com/api/v3/breaches?domain=${encodeURIComponent(domain)}`) || [];
  return l.length ? l.map(b => `<div class="row"><span><b>${esc(b.Title)}, ${esc(b.BreachDate)}</b><small>${(+b.PwnCount).toLocaleString('fr-CH')} comptes · ${esc((b.DataClasses || []).slice(0, 5).join(', '))}</small></span></div>`).join('')
    : '<p>Aucune fuite connue de ce site.</p>';
}
async function checkPassword() {
  const i = $('#pwd-q'), out = $('#pwd-out'); if (!i.value) return i.focus();
  out.textContent = 'Recherche…';
  try {
    const h = hex(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(i.value))).toUpperCase();
    const r = await fetch('https://api.pwnedpasswords.com/range/' + h.slice(0, 5), { headers: { 'Add-Padding': 'true' }, referrerPolicy: 'no-referrer' });
    if (!r.ok) throw new Error();
    const n = +((await r.text()).split(/\r?\n/).find(l => l.startsWith(h.slice(5)))?.split(':')[1] || 0);
    out.textContent = n ? `Exposé : vu ${n.toLocaleString('fr-CH')} fois dans des fuites. À ne plus utiliser.` : 'Absent des fuites connues.';
  } catch { out.textContent = 'Pas de réponse. Ce n\'est pas un résultat négatif.'; }
  i.value = '';
}

/* ---------- Technique ---------- */
const KINDS = { ip: 'Adresse IP', domain: 'Domaine', url: 'Lien', hash: 'Empreinte de fichier', crypto: 'Adresse crypto', coord: 'Coordonnées' };
function detect(v) {
  v = v.trim().replace(/\[\.\]/g, '.').replace(/^hxxp/i, 'http');   // liens neutralisés des rapports de sécurité
  const c = v.match(/^\(?\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*\)?$/);
  if (c && Math.abs(c[1]) <= 90 && Math.abs(c[2]) <= 180) return ['coord', `${+c[1]},${+c[2]}`];
  if (/^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.|$)){4}$/.test(v) || (/^[0-9a-f:]+$/i.test(v) && (v.match(/:/g) || []).length >= 2)) return ['ip', v];
  if (/^(?:[0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{64})$/i.test(v)) return ['hash', v.toLowerCase()];
  if (/^(?:0x[0-9a-f]{40}|bc1[0-9a-z]{25,62}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/i.test(v)) return ['crypto', v];
  if (/^https?:\/\//i.test(v)) { try { const u = new URL(v); return u.pathname === '/' && !u.search ? ['domain', u.hostname] : ['url', u.href]; } catch { return [null, v]; } }
  if (/^(?:[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?\.)+[\p{L}][\p{L}\d-]+$/u.test(v)) return ['domain', v.toLowerCase()];
  return [null, v];
}
const dns = async (n, t) => ((await json(`https://dns.google/resolve?name=${encodeURIComponent(n)}&type=${t}`))?.Answer || []).filter(a => a.type === { A: 1, NS: 2, MX: 15, TXT: 16, AAAA: 28, PTR: 12 }[t]).map(a => a.data);
function drawTech() {
  const [k, v] = detect(vals.tech);
  $('#tech-kind').textContent = k ? `Reconnu : ${KINDS[k]}` : vals.tech.trim() ? 'Format non reconnu.' : 'Accepte une IP, un domaine, un lien, une empreinte MD5, SHA-1 ou SHA-256, une adresse crypto ou des coordonnées.';
  $('#tech-go').hidden = !['ip', 'domain', 'url', 'coord'].includes(k);
  $('#tech-go').textContent = k === 'coord' ? 'Voir sur la carte' : 'Analyser';
  $('#tech-tools').innerHTML = k ? (k === 'url' ? `<h2>Lien</h2>${tools('url', v)}<h2>Domaine ${esc(new URL(v).hostname)}</h2>${tools('domain', new URL(v).hostname)}` : `<h2>Outils</h2>${tools(k, v)}`) : '';
}
async function checkTech() {
  let [k, v] = detect(vals.tech); const el = $('#tech-live'); if (!k) return $('#tech-q').focus();
  turn++; el.innerHTML = '';
  if (k === 'coord') return pin(v.split(',').map(Number), 'Coordonnées');
  if (k === 'url') { v = new URL(v).hostname; k = 'domain'; }
  log(KINDS[k] + ' analysé' + (k === 'ip' ? 'e' : ''), v, 'GeoIntel');
  if (k === 'ip') return ipBlock(el, v);
  block(el, 'Enregistrement', 'RDAP', async () => {
    // le registre connaît le domaine principal, pas ses sous-domaines
    let d = null, fail = null, seen = false;
    for (let p = v.split('.'); p.length > 1 && !d; p = p.slice(1)) {
      try { d = await json('https://rdap.org/domain/' + encodeURIComponent(p.join('.'))); seen = true; } catch (e) { fail = e; }
    }
    if (!d && fail && !seen) throw fail;
    if (!d) return '<p>Domaine inconnu du registre, ou extension sans service RDAP.</p>';
    const ev = n => d.events?.find(e => e.eventAction === n)?.eventDate?.slice(0, 10), age = ev('registration') && (Date.now() - new Date(ev('registration'))) / 864e5;
    const reg = d.entities?.find(e => e.roles?.includes('registrar'))?.vcardArray?.[1]?.find(x => x[0] === 'fn')?.[3];
    return facts({ Domaine: d.ldhName?.toLowerCase(), 'Créé le': ev('registration'), 'Expire le': ev('expiration'), 'Bureau d\'enregistrement': reg }) + (age && age < 90 ? '<p class="err">Domaine de moins de 3 mois : prudence.</p>' : '');
  });
  block(el, 'DNS', 'Google DNS', async () => {
    const [a, mx, ns, txt] = await Promise.all(['A', 'MX', 'NS', 'TXT'].map(t => dns(v, t)));
    return facts({ Adresses: a.join(', '), Messagerie: mx.join(', '), 'Serveurs DNS': ns.join(', '), SPF: txt.find(t => /v=spf1/.test(t)) })
      + (a.length ? `<div class="acts">${a.slice(0, 4).map(i => `<button data-kit="ip" data-v="${esc(i)}">Analyser ${esc(i)}</button>`).join('')}</div>` : '<p>Aucune adresse : domaine inactif ou inexistant.</p>');
  });
  block(el, 'Fuites connues', 'Have I Been Pwned', () => breaches(v.replace(/^www\./, '')));
}
function ipBlock(el, v) {
  return block(el, `Position de ${v}`, 'RIPEstat (MaxMind GeoLite, routage)', async () => {
    const q = encodeURIComponent(v), [g, n, r] = await Promise.all([json(`https://stat.ripe.net/data/maxmind-geo-lite/data.json?resource=${q}`), json(`https://stat.ripe.net/data/prefix-overview/data.json?resource=${q}`).catch(() => null), json(`https://stat.ripe.net/data/reverse-dns-ip/data.json?resource=${q}`).catch(() => null)]);
    const loc = g?.data?.located_resources?.[0]?.locations?.[0], as = n?.data?.asns?.[0];
    return facts({ Pays: loc?.country && country(loc.country), Ville: loc?.city, Opérateur: as && `${as.holder} (AS${as.asn})`, Bloc: n?.data?.resource, 'Nom inverse': r?.data?.result?.join(', ') })
      + (loc?.city ? `<div class="acts"><button data-kit="map" data-v="${+loc.latitude},${+loc.longitude}">Voir sur la carte</button></div>` : loc?.country ? '<p>Ville inconnue : seul le pays est fiable, donc pas de point sur la carte.</p>' : '<p>Position inconnue.</p>')
      + '<p class="hint">Précision au niveau de la ville au mieux, et c\'est l\'opérateur ou le VPN qui est localisé, jamais une adresse postale.</p>';
  });
}

/* ---------- Dossier ---------- */
function log(what, val, tool) { if (!S.logOn) return; S.log = [{ d: new Date().toISOString(), what, val, tool }, ...S.log].slice(0, 500); store(); }
function drawLog() {
  $('#notes').value = S.notes; $('#log-on').checked = S.logOn;
  $('#log').innerHTML = S.log.slice(0, 80).map(l => `<div class="row"><span><b>${esc(l.val || l.what)}</b><small>${esc(l.val ? l.what + ' · ' : '')}${esc(l.tool)} · ${new Date(l.d).toLocaleString('fr-CH', { dateStyle: 'short', timeStyle: 'short' })}</small></span></div>`).join('') || '<p class="hint">Aucune recherche enregistrée.</p>';
}
async function exportCase() {
  const t = ['# Dossier GeoIntel', `Exporté le ${new Date().toLocaleString('fr-CH')}`, '', '## Notes', S.notes || '(vide)', '', '## Événements gardés',
    ...S.saved.map(i => `- ${i.d.slice(0, 16).replace('T', ' ')} UTC · ${i.place}${i.cc ? ', ' + country(i.cc) : ''} · ${i.a[0].t} · ${i.a[0].u}`), '', '## Recherches', ...S.log.map(l => `- ${l.d.slice(0, 16).replace('T', ' ')} UTC · ${l.what} · ${l.val} · ${l.tool}`)].join('\n');
  const f = new File([t], 'dossier-geointel.txt', { type: 'text/plain' });
  try {
    if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f] });
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); }
  } catch (e) { if (e.name !== 'AbortError') toast('Export impossible'); }
}

/* ---------- Écouteurs ---------- */
let mark = null;
function pin(pos, title) {
  closeSheet(); S.tab = 'map'; S.mode = 'map'; render();
  mark?.remove(); mark = L.marker(pos, { alt: title, icon: L.divIcon({ className: 'pin', html: '<b></b>', iconSize: [30, 30] }) }).addTo(map);
  mark.on('click', () => { mark.remove(); mark = null; }); map.setView(pos, 7);
  toast('Toucher le repère pour l\'enlever');
}
function toTech(v) { vals.tech = $('#tech-q').value = v; $('#tech-live').innerHTML = ''; S.tab = 'tech'; render(); }
document.addEventListener('click', e => {
  const a = e.target.closest('a[data-tool]');
  if (a) {   // le site s'ouvre par le lien lui-même : iOS bloquerait une ouverture par script
    if (a.dataset.paste) navigator.clipboard?.writeText(a.dataset.val).then(() => toast('Copié : à coller dans ' + a.dataset.tool), () => {});
    log(a.dataset.val ? 'Outil ouvert' : 'Outil ouvert sans valeur', a.dataset.val, a.dataset.tool); return;
  }
  const b = e.target.closest('button'); if (!b) return;
  if (b.closest('#who')) { who = b.dataset.v; turn++; drawPeople(); return; }
  if (b.id === 'log-export') return exportCase();
  if (b.id === 'log-clear') { if (confirm('Effacer les notes et l\'historique des recherches ? Les événements gardés restent.')) { S.log = []; S.notes = ''; store(); drawLog(); } return; }
  ({ pin: () => pin(photo.pos, 'Position de la photo'), coord: () => toTech(photo.pos.join(', ')), clean: cleanPhoto, sha: () => toTech(photo.sha),
    ip: () => { toTech(b.dataset.v); checkTech(); }, map: () => pin(b.dataset.v.split(',').map(Number), 'Position de l\'IP') })[b.dataset.kit]?.();
});
$('#file').addEventListener('change', e => { const f = e.target.files[0]; if (f) readPhoto(f).catch(() => { $('#exif').innerHTML = '<p class="hint err">Fichier illisible.</p>'; }); e.target.value = ''; });
$('#img-url').addEventListener('input', drawReverse);
$('#who-q').addEventListener('input', e => { vals[who] = e.target.value; turn++; $('#who-live').innerHTML = ''; drawPeople(); });
$('#tech-q').addEventListener('input', e => { vals.tech = e.target.value; turn++; $('#tech-live').innerHTML = ''; drawTech(); });
$('#who-f').addEventListener('submit', e => { e.preventDefault(); $('#who-q').blur(); if (who === 'user' || who === 'mail') checkPerson(); });
$('#tech-f').addEventListener('submit', e => { e.preventDefault(); $('#tech-q').blur(); checkTech(); });
$('#pwd').addEventListener('submit', e => { e.preventDefault(); checkPassword(); });
$('#notes').addEventListener('input', e => { S.notes = e.target.value; store(); });
$('#log-on').addEventListener('change', e => { S.logOn = e.target.checked; store(); });
render(); initMap(); load();
