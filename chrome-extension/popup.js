// Finestrella dell'estensione: collegamento, sblocco, voci del sito aperto, ricerca, impostazioni.
const $ = (s, r = document) => r.querySelector(s);
const main = $('#main');
const send = m => chrome.runtime.sendMessage(m).then(r => { if (!r || !r.ok) throw new Error((r && r.error) || 'Errore'); return r; });
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LOCKS = [[5, '5 minuti'], [15, '15 minuti'], [30, '30 minuti'], [60, '1 ora'], [240, '4 ore'], [0, 'Solo alla chiusura di Chrome']];

let S = null;
let q = '';

async function load(refresh = false) {
  try { S = await send({ t: 'status', refresh }); } catch (e) { main.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  render();
}

function render() {
  $('#site').textContent = S.paired ? S.site : '';
  $('#lockBtn').hidden = !(S.paired && S.unlocked);
  if (!S.paired) return S.pairing ? renderPairPw() : renderPair();
  if (!S.unlocked) return renderLocked();
  renderOpen();
}

// ---------- collegamento ----------
function renderPair() {
  main.innerHTML = `<h2>Collega a ZNoteKeeper</h2>
    <p class="muted">Apri ZNoteKeeper sul tuo sito › Impostazioni › App sul telefono e sul PC › Estensione Chrome › <b>Collega</b>, copia il codice e incollalo qui.</p>
    <form id="f"><textarea id="code" rows="4" placeholder="ZNK1.…" aria-label="Codice di collegamento" autofocus></textarea>
    <div class="err" id="er"></div><div class="row"><button class="btn p">Avanti</button></div></form>`;
  $('#f').addEventListener('submit', async e => {
    e.preventDefault();
    const b = $('button', e.target); b.disabled = true; $('#er').textContent = '';
    try { await send({ t: 'pairStart', code: $('#code').value }); await load(); } catch (x) { $('#er').textContent = x.message; b.disabled = false; }
  });
}
function renderPairPw() {
  const p = S.pairing;
  main.innerHTML = `<h2>Ultimo passo</h2>
    <p class="muted">${p.name ? `Account di <b>${esc(p.name)}</b>${p.site ? ' su ' + esc(p.site) : ''}. ` : ''}Inserisci la password ${p.zl ? 'dei segreti' : 'delle note'}: sarà quella che apre l'estensione.</p>
    <form id="f"><input id="pw" type="password" autocomplete="off" placeholder="Password ${p.zl ? 'dei segreti' : 'delle note'}" autofocus>
    <div class="err" id="er"></div><div class="row"><button type="button" class="btn" id="cancel">Annulla</button><button class="btn p">Collega</button></div></form>`;
  $('#cancel').addEventListener('click', async () => { await send({ t: 'pairCancel' }); load(); });
  $('#f').addEventListener('submit', async e => {
    e.preventDefault();
    const b = $('button.p', e.target); b.disabled = true; $('#er').textContent = 'Controllo la password…';
    try { await send({ t: 'pairFinish', password: $('#pw').value }); await load(); } catch (x) { $('#er').textContent = x.message; b.disabled = false; }
  });
}

// ---------- sblocco ----------
function renderLocked() {
  const kind = S.zl ? 'dei segreti' : 'delle note';
  main.innerHTML = `${askHTML()}<form id="f"><h2>Sblocca</h2><input id="pw" type="password" autocomplete="off" placeholder="Password ${kind}" aria-label="Password ${kind}" autofocus>
    <div class="err" id="er">${S.wait ? `Troppi tentativi errati: riprova tra ${S.wait} secondi.` : ''}</div><div class="row"><button class="btn p">Sblocca</button></div></form>
    <footer><a href="#" id="app">Apri ZNoteKeeper</a><span class="muted">${esc(S.name || '')}</span></footer>`;
  bindCommon();
  $('#f').addEventListener('submit', async e => {
    e.preventDefault();
    const b = $('button', e.target); b.disabled = true; $('#er').textContent = 'Apro…';
    try { await send({ t: 'unlock', password: $('#pw').value }); await load(); } catch (x) { $('#er').textContent = x.message; b.disabled = false; $('#pw').select(); }
  });
}

function askHTML() {
  const a = S.ask;
  if (!a) return '';
  const who = a.user ? `${esc(a.user)} su ${esc(a.host)}` : esc(a.host);
  if (a.type === 'locked') return `<div class="card ask">Password da salvare per ${who}: sblocca e poi scegli «Salva».</div>`;
  return `<div class="card ask">${a.type === 'update' ? `La password di «${esc(a.title)}» (${who}) è cambiata.` : `Password nuova per ${who}.`}
    <div class="row"><button class="btn s" data-a="drop">Non ora</button><button class="btn p s" data-a="save">${a.type === 'update' ? 'Aggiorna' : 'Salva'}</button></div></div>`;
}

// ---------- voci ----------
function entRow(e, here) {
  return `<div class="ent" data-id="${esc(e.id)}"><div class="g"><div class="t">${esc(e.title)}</div><div class="u">${esc(e.user || '(senza utente)')}${e.host && !here ? ' · ' + esc(e.host) : ''}</div>${(e.tags || []).length ? `<div class="tg">${e.tags.slice(0, 4).map(t => `<span>#${esc(t)}</span>`).join('')}</div>` : ''}${e.ok ? '' : '<div class="warn">Firma non valida: non viene compilata in automatico.</div>'}</div>
    <div class="a">${here && e.ok && S.tab && S.tab.fillable ? '<button class="btn p s" data-a="fill" title="Compila nella pagina">Compila</button>' : ''}<button class="btn s" data-a="cu" title="Copia utente">Utente</button><button class="btn s" data-a="cp" title="Copia password">Password</button></div></div>`;
}
function renderOpen() {
  const ent = S.entries || [];
  const here = ent.filter(e => (S.matches || []).includes(e.id));
  const ql = q.toLowerCase();
  // Come nell'app (2.0.0): più parole devono esserci tutte; #parola cerca tra i tag.
  const fold = v => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const words = fold(ql).split(/\s+/).filter(Boolean);
  const hit = e => {
    const tags = (e.tags || []).map(fold);
    const hay = fold([e.title, e.user, e.url, e.host, e.notes].join('\n'));
    return words.every(w => (w.length > 1 && w[0] === '#') ? tags.some(t => t.startsWith(w.slice(1))) : hay.includes(w) || tags.some(t => t.includes(w)));
  };
  const found = q ? ent.filter(hit).slice(0, 50) : [];
  main.innerHTML = `${askHTML()}
    ${S.error ? `<p class="err">${esc(S.error)}</p>` : ''}
    <h3>${S.tab && S.tab.host ? 'Per ' + esc(S.tab.host) : 'Questa pagina'}</h3>
    ${here.length ? `<div class="card list">${here.map(e => entRow(e, true)).join('')}</div>` : '<p class="muted">Nessuna voce salvata per questo sito.</p>'}
    ${S.tab && S.tab.host && !S.tab.fillable && here.length ? '<p class="muted">Pagina non protetta (http): niente compilazione, solo copia.</p>' : ''}
    <h3>Cerca in «I miei secrets»</h3>
    <input id="q" type="search" placeholder="Utente, sito, note o #tag" value="${esc(q)}" aria-label="Cerca">
    ${q ? (found.length ? `<div class="card list" style="margin-top:8px">${found.map(e => entRow(e, (S.matches || []).includes(e.id))).join('')}</div>` : '<p class="muted">Nessuna voce trovata.</p>') : `<p class="muted">${ent.length} voci in tutto.</p>`}
    <div class="err" id="er"></div>
    <footer><a href="#" id="app">Apri ZNoteKeeper</a><button class="ib" id="opts">Impostazioni</button></footer>
    <div id="optBox" hidden>
      <h3>Impostazioni</h3>
      <label class="muted" for="lockMin">Blocca dopo un periodo di inattività di</label>
      <select id="lockMin">${LOCKS.map(([v, l]) => `<option value="${v}" ${S.lockMin === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${S.never.length ? `<p class="muted">Non chiedere di salvare su: ${S.never.map(esc).join(', ')} <button class="ib" id="neverReset">Azzera</button></p>` : ''}
      <p class="muted">Per usarla al posto di Google: Impostazioni di Chrome › Compilazione automatica › Gestore delle password › spegni «Offri di salvare le password».</p>
      <div class="row"><button class="btn" id="unpair">Scollega l'estensione</button></div>
    </div>`;
  bindCommon();
  const qi = $('#q');
  qi.addEventListener('input', () => { q = qi.value; const pos = qi.selectionStart; renderOpen(); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); });
  if (!here.length && !q) qi.focus();
  $('#opts').addEventListener('click', () => { $('#optBox').hidden = !$('#optBox').hidden; });
  $('#lockMin').addEventListener('change', async e => { await send({ t: 'prefs', prefs: { lockMin: +e.target.value } }); S.lockMin = +e.target.value; });
  const nr = $('#neverReset');
  if (nr) nr.addEventListener('click', async () => { await send({ t: 'prefs', prefs: { never: [] } }); load(); });
  $('#unpair').addEventListener('click', async e => {
    const b = e.target;
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Sicuro? Servirà un codice nuovo: tocca di nuovo'; b.classList.add('p'); return; }
    await send({ t: 'unpair' }); q = ''; load();
  });
}

let clipT = null;
async function copy(text, what) {
  const er = $('#er');
  try {
    await navigator.clipboard.writeText(text);
    if (er) { er.style.color = 'var(--mu)'; er.textContent = `${what} copiat${what === 'Password' ? 'a' : 'o'}: tra 30 secondi la tolgo dagli appunti (se la finestrella resta aperta).`; }
    clearTimeout(clipT);
    clipT = setTimeout(() => navigator.clipboard.writeText('').catch(() => {}), 30000);
  } catch (e) { if (er) er.textContent = 'Copia non riuscita.'; }
}

function bindCommon() {
  const app = $('#app');
  if (app) app.addEventListener('click', e => { e.preventDefault(); if (S.app) chrome.tabs.create({ url: S.app }); });
  main.onclick = async e => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    const er = $('#er');
    try {
      if (a === 'save') { b.disabled = true; const r = await send({ t: 'savePending' }); await load(true); const n = $('#er'); if (n) { n.style.color = 'var(--mu)'; n.textContent = r.done === 'updated' ? 'Password aggiornata.' : r.done === 'saved' ? 'Salvata in «I miei secrets».' : 'Era già salvata.'; } return; }
      if (a === 'drop') { await send({ t: 'dropPending' }); S.ask = null; render(); return; }
      const id = b.closest('[data-id]').dataset.id;
      if (a === 'fill') { await send({ t: 'fillTab', id }); window.close(); return; }
      const r = await send({ t: 'reveal', id });
      if (a === 'cu') copy(r.user, 'Utente');
      if (a === 'cp') copy(r.pw, 'Password');
    } catch (x) { if (er) { er.style.color = ''; er.textContent = x.message; } }
  };
}

$('#lockBtn').addEventListener('click', async () => { await send({ t: 'lock' }); q = ''; load(); });
load();
