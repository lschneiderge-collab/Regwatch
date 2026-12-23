'use strict';
/* Dossiers d'enquête : une affaire par sujet, chaque élément avec sa source, ses dates, sa cotation et son archive. Tout reste dans le navigateur. */
const REL = { A: 'Totalement fiable', B: 'Habituellement fiable', C: 'Assez fiable', D: 'Peu fiable', E: 'Non fiable', F: 'Fiabilité inconnue' };
const CRED = { 1: 'Confirmée par d\'autres sources', 2: 'Probable', 3: 'Possible', 4: 'Douteuse', 5: 'Improbable', 6: 'Impossible à juger' };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const stamp = d => new Date(d).toLocaleString('fr-CH', { dateStyle: 'short', timeStyle: 'short' });
const isUrl = u => /^https?:\/\/[^\s/]+\.[^\s/]+/i.test(u || '');
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const MAX_ITEMS = 300;

function newCase(name) { const c = { id: uid(), name, goal: '', notes: '', d: new Date().toISOString(), items: [] }; S.cases.unshift(c); S.cur = c.id; return c; }
const cur = () => S.cases.find(c => c.id === S.cur) || S.cases[0] || newCase('Mon dossier');
const fromEvent = i => ({ id: uid(), k: 'event', t: head(i), u: i.a[0].u, src: i.a[0].dom, d: i.d.slice(0, 10), seen: new Date().toISOString(), rel: '', cred: '', note: '', ev: i });

// ancienne version : un seul bloc-notes, des événements gardés et un historique communs
if (!S.cases) {
  S.cases = [];
  const c = newCase('Mon dossier');
  c.notes = S.notes || '';
  c.items = (S.saved || []).map(fromEvent);
  S.log.forEach(l => l.c ??= c.id);
  delete S.notes; delete S.saved; store();
}
const kept = id => cur().items.find(x => x.ev?.id === id);

function addItem(o) {
  const c = cur();
  if (c.items.length >= MAX_ITEMS) { toast(`Dossier plein (${MAX_ITEMS} éléments)`); return null; }
  const it = { id: uid(), k: 'note', t: '', u: '', src: '', d: '', seen: new Date().toISOString(), rel: '', cred: '', note: '', ...o };
  c.items.unshift(it);
  if (!store()) { c.items.shift(); return null; }
  return it;
}
function toggleEvent(i) {
  const c = cur(), x = kept(i.id);
  if (!x) return addItem(fromEvent(i)) && toast(`Ajouté à « ${c.name} »`);
  if ((x.rel || x.cred || x.note || x.arch) && !confirm('Retirer cet élément, avec sa cotation et ses remarques ?')) return;
  c.items = c.items.filter(y => y !== x); store(); toast('Retiré du dossier');
}

/* ---------- Vue ---------- */
function drawCase() {
  const c = cur();
  $('#case').innerHTML = S.cases.map(x => `<option value="${esc(x.id)}">${esc(x.name || 'Sans nom')} (${x.items.length})</option>`).join('');
  $('#case').value = c.id;
  $('#case-name').value = c.name; $('#case-goal').value = c.goal; $('#notes').value = c.notes; $('#log-on').checked = S.logOn;
  $('#items-h').textContent = `Éléments (${c.items.length})`;
  $('#items').innerHTML = c.items.map(x => `<button class="card" data-item="${esc(x.id)}"><span class="h"><b>${esc(x.src || (x.k === 'note' ? 'Note' : 'Source non indiquée'))}</b><time>${esc(x.d ? new Date(x.d + 'T12:00').toLocaleDateString('fr-CH') : 'sans date')}</time></span><span class="t">${esc(x.t || x.note || 'Sans titre')}</span><span class="f">${x.rel || x.cred ? `Cotation ${esc((x.rel || '–') + (x.cred || '–'))}` : 'Non coté'}${x.arch ? ' · archive enregistrée' : x.asked ? ' · archivage demandé' : ''}</span></button>`).join('')
    || '<p class="hint">Rien encore. « Garder » sur un événement, « Ajouter au dossier » sur un résultat, ou le bouton ci-dessus.</p>';
  const l = S.log.filter(x => x.c === c.id);
  $('#log').innerHTML = l.slice(0, 80).map(x => `<div class="row"><span><b>${esc(x.val || x.what)}</b><small>${esc(x.val ? x.what + ' · ' : '')}${esc(x.tool)} · ${stamp(x.d)}</small></span></div>`).join('') || '<p class="hint">Aucune recherche enregistrée dans ce dossier.</p>';
}
const pick = (name, o, v) => `<select class="field" data-f="${name}"><option value="">Non coté</option>${Object.entries(o).map(([k, t]) => `<option value="${k}"${String(v) === k ? ' selected' : ''}>${k} · ${esc(t)}</option>`).join('')}</select>`;
const archiveActs = u => isUrl(u) ? `<a href="https://web.archive.org/save/${esc(encodeURI(decodeURI2(u)))}" target="_blank" rel="noopener noreferrer" data-arch="1">Archiver (Wayback)</a><a href="https://archive.ph/?run=1&url=${encodeURIComponent(u)}" target="_blank" rel="noopener noreferrer" data-arch="1">Archiver (archive.today)</a><a href="https://web.archive.org/web/2/${esc(u)}" target="_blank" rel="noopener noreferrer">Dernière archive</a><a href="${link(u)}" target="_blank" rel="noopener noreferrer">Ouvrir la page</a>` : '';
const decodeURI2 = u => { try { return decodeURI(u); } catch { return u; } };   // évite un double encodage des liens déjà encodés

let edit = null;
function openItem(id) {
  const x = cur().items.find(i => i.id === id); if (!x) return;
  edit = x;
  sheet('Élément du dossier', `<form id="item">
    <label>Intitulé<input class="field" data-f="t" value="${esc(x.t)}" autocomplete="off"></label>
    <label>Lien<input class="field" data-f="u" type="url" inputmode="url" value="${esc(x.u)}" placeholder="https://" autocomplete="off" autocapitalize="none"></label>
    <div class="acts" id="arch">${archiveActs(x.u)}</div>
    <label>Lien de l'archive obtenue<input class="field" data-f="arch" type="url" inputmode="url" value="${esc(x.arch)}" placeholder="À coller une fois la page archivée" autocomplete="off" autocapitalize="none"></label>
    <p class="hint" id="arch-hint">${x.asked ? `Archivage demandé le ${stamp(x.asked)}. Vérifie qu'il a abouti.` : 'Une archive est publique et durable : pas de page privée, ni de lien contenant un code d\'accès.'}</p>
    <div class="two"><label>Source<input class="field" data-f="src" value="${esc(x.src)}" autocomplete="off"></label><label>Date de l'information<input class="field" data-f="d" type="date" value="${esc(x.d)}"></label></div>
    <label>Fiabilité de la source${pick('rel', REL, x.rel)}</label>
    <label>Crédibilité de l'information${pick('cred', CRED, x.cred)}</label>
    <label>Remarques<textarea class="field" data-f="note" rows="4" placeholder="Ce que cela montre, ce qui reste à recouper">${esc(x.note)}</textarea></label>
    <p class="hint">Ajouté le ${stamp(x.seen)}. Enregistrement automatique.</p>
    <div class="acts">${x.ev ? `<button type="button" data-open="${esc(x.ev.id)}">Fiche de l'événement</button>` : ''}<button type="button" data-case="del">Supprimer l'élément</button></div></form>`);
}
function delItem() {
  if (!confirm('Supprimer cet élément du dossier ?')) return;
  const c = cur(); c.items = c.items.filter(x => x !== edit); edit = null; store(); closeSheet();
}

/* ---------- Historique et export ---------- */
function log(what, val, tool) { if (!S.logOn) return; S.log = [{ d: new Date().toISOString(), what, val, tool, c: cur().id }, ...S.log].slice(0, 500); store(); }
const utc = d => new Date(d).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
function caseText(c) {
  const line = (n, v) => v ? [`   ${n} : ${String(v).replace(/\n/g, '\n   ')}`] : [];
  return [`# ${c.name || 'Dossier'}`, `Créé le ${utc(c.d)}, exporté le ${utc(Date.now())} (GeoIntel)`, ...(c.goal ? [`But : ${c.goal}`] : []), '', '## Notes', c.notes || '(vide)', '', `## Éléments (${c.items.length})`,
    ...c.items.flatMap((x, n) => ['', `${n + 1}. ${x.t || 'Sans titre'}`, ...line('Source', x.src), ...line('Lien', x.u), ...line('Archive', x.arch || (x.asked && `demandée le ${utc(x.asked)}, résultat non enregistré`)),
      ...line('Date de l\'information', x.d), ...line('Consulté le', utc(x.seen)), ...line('Fiabilité de la source', x.rel && `${x.rel}, ${REL[x.rel]}`), ...line('Crédibilité', x.cred && `${x.cred}, ${CRED[x.cred]}`),
      ...line('Lieu', x.ev && `${where(x.ev)} (${x.ev.lat}, ${x.ev.lon})`), ...line('Remarques', x.note)]),
    '', '## Recherches', ...S.log.filter(l => l.c === c.id).map(l => `- ${utc(l.d)} · ${l.what} · ${l.val} · ${l.tool}`)].join('\n');
}
async function exportCase() {
  const c = cur(), slug = fold(c.name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'dossier';
  const f = new File([caseText(c)], `${slug}-${new Date().toISOString().slice(0, 10)}.txt`, { type: 'text/plain' });
  try {
    if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f] });
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); }
  } catch (e) { if (e.name !== 'AbortError') toast('Export impossible'); }
}

/* ---------- Écouteurs ---------- */
document.addEventListener('click', e => {
  if (e.target.closest('a[data-arch]') && edit) {
    edit.asked = new Date().toISOString(); store();
    $('#arch-hint').textContent = 'Archivage demandé. Copie ensuite le lien obtenu ci-dessus.'; return;
  }
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.item) return openItem(b.dataset.item);
  const act = {
    new: () => { newCase('Nouveau dossier'); store(); drawCase(); $('#case-name').focus(); $('#case-name').select(); },
    add: () => { const x = addItem({}); if (x) { drawCase(); openItem(x.id); } },
    export: exportCase, del: delItem,
    drop: () => {
      const c = cur(); if (!confirm(`Supprimer « ${c.name} », ses ${c.items.length} éléments et son historique ? C'est définitif.`)) return;
      S.cases = S.cases.filter(x => x !== c); S.log = S.log.filter(l => l.c !== c.id); S.cur = cur().id; store(); drawCase(); toast('Dossier supprimé');
    },
    keep: () => {   // panneau de résultat : on garde le texte affiché, avec la source et l'heure
      const p = b.closest('.panel'), t = p.querySelector('h3').textContent;
      const txt = [...p.querySelectorAll('dl div, .row, p:not(.hint)')].filter(n => !n.closest('details')).map(n => n.matches('dl div') ? `${n.children[0].textContent} : ${n.children[1].textContent}` : [...n.querySelectorAll('b, small, .tagx')].map(z => z.textContent).join(' · ') || n.textContent).join('\n');
      if (addItem({ k: 'result', t: b.dataset.t || t, src: b.dataset.src || '', d: new Date().toLocaleDateString('sv'), note: (b.dataset.note ? b.dataset.note + '\n' : '') + txt.slice(0, 4000) })) { b.disabled = true; b.textContent = 'Ajouté'; toast(`Ajouté à « ${cur().name} »`); }
    }
  }[b.dataset.case];
  act?.();
});
document.addEventListener('submit', e => { if (e.target.id === 'item') e.preventDefault(); });
document.addEventListener('input', e => {
  const f = e.target.dataset.f;
  if (f && edit) {
    edit[f] = e.target.value.trim();
    if (f === 'u') { $('#arch').innerHTML = archiveActs(edit.u); if (!edit.src && host(edit.u)) $('[data-f=src]').value = edit.src = host(edit.u); }
    store();
  } else if (e.target.id === 'case-name') { cur().name = e.target.value.trim(); store(); $('#case').selectedOptions[0].textContent = `${cur().name || 'Sans nom'} (${cur().items.length})`; }
  else if (e.target.id === 'case-goal') { cur().goal = e.target.value.trim(); store(); }
  else if (e.target.id === 'notes') { cur().notes = e.target.value; store(); }
});
$('#case').addEventListener('change', e => { S.cur = e.target.value; store(); drawCase(); });
$('#log-on').addEventListener('change', e => { S.logOn = e.target.checked; store(); });
