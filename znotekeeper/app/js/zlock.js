// Password dei segreti (1.10.0): Foglio segreto, I miei secrets e Secrets clienti si aprono con una seconda password.
// Non è solo un blocco grafico: quei dati hanno, dentro la cifratura dello spazio, una seconda cifratura con una
// chiave casuale (ZK) chiusa da questa password e da un suo codice di recupero. La ZK resta in memoria solo per i
// minuti scelti dall'ultimo uso; poi viene dimenticata e i dati protetti restano in memoria solo cifrati.
import * as C from './crypto.js';
import { api } from './api.js';
import { kv } from './db.js';
import * as store from './store.js';
import { S } from './store.js';
import { ic } from './icons.js';
import { $, esc, sheet, closeOverlay, toast, confirmDialog, strengthMeter } from './ui.js';
import { app } from './ctx.js';
import { codeBlockHTML, bindCodeButtons, pickPositions, checkPositions, prfEval } from './lock.js';
import { rewrapKeys } from './vault.js';

export const VIEWS = ['vault', 'access', 'secrets'];
const TITLES = { vault: 'I miei secrets', access: 'Secrets clienti', secrets: 'Foglio segreto' };
const AAD = 'znk-zk';
const SID = 'secrets';
export const MINUTES = [[0, 'Ogni volta'], [1, '1 minuto'], [2, '2 minuti'], [5, '5 minuti'], [10, '10 minuti'], [15, '15 minuti'], [30, '30 minuti'], [60, '1 ora'], [240, '4 ore']];

export const cfg = () => store.settings().zlock || null;
export const active = () => !!cfg();
export const minutes = () => { const m = store.settings().zlockMin; return typeof m === 'number' ? m : 5; };

let lastUse = 0;
let busy = false;
/** Uso delle sezioni protette: sposta in avanti la scadenza. */
export const touch = () => { if (S.zk) lastUse = Date.now(); };
/** Vero se è passato il tempo scelto dall'ultimo uso (con «Ogni volta»: appena si esce dalle sezioni). */
export function expired(inZone) {
  if (!S.zk || busy) return false;
  const m = minutes();
  if (m === 0) return !inZone;
  return Date.now() - lastUse > m * 60000;
}
/** Dimentica la chiave: i dati protetti restano in memoria solo cifrati. */
export function forget() {
  if (!S.zk) return;
  S.zk = null;
  store.hideProtected();
  store.emit();
}

async function open(zk) {
  S.zk = zk;
  lastUse = Date.now();
  await kv.del('zfail');
  await store.reopenProtected();
  // Dati rimasti senza la cifratura in più (attivazione interrotta, salvati da un'app vecchia): si richiudono ora.
  if (!S.offline) for (const it of store.unsealed()) store.save(it.id, { d: it.d, noversion: true }, { quiet: true }).catch(() => {});
  app.render();
  if (!S.offline) sealOldBlobs().catch(e => console.warn('allegati', e));
}

/** 2.0.0: allegati, immagini e disegni delle sezioni protette caricati prima della 2.0 ricevono ora la cifratura in più. */
async function sealOldBlobs() {
  if (!store.zActive() || !S.zk) return;
  const done = new Set((await kv.get('zblobs')) || []);
  const list = [...S.items.values()].filter(it => (it.kind === 'blob' || it.kind === 'drawing') && !it.purged && store.zParent(it.parent_id) && !done.has(it.id + '@' + it.rev));
  for (const it of list) {
    if (!S.zk) return;
    try { await store.resealBlob(it.id, S.zk); } catch (e) { console.warn('allegato', it.id, e); continue; }
    const now = store.get(it.id);
    if (now) done.add(now.id + '@' + now.rev);
    await kv.set('zblobs', [...done]);
  }
}

const unwrap = async (kek, box) => C.Space.open(await C.aesDec(kek, box, AAD));
const wrap = (kek, zk) => C.aesEnc(kek, zk.raw, AAD);
async function pwBox(password) {
  const salt = C.b64(C.rand(16));
  const d = await C.deriveSecret(password, salt, C.PW_ITER);
  return { kdf: { alg: 'PBKDF2-SHA256', iter: C.PW_ITER, salt }, kek: d.kek };
}
async function rcBox(code, zk) {
  const salt = C.b64(C.rand(16));
  const d = await C.deriveSecret(C.normCode(code), salt, C.RC_ITER);
  return { salt, iter: C.RC_ITER, ...(await wrap(d.kek, zk)) };
}
/** Prova la password dei segreti: restituisce la chiave o lancia un errore. */
async function tryPassword(password, c = cfg()) {
  const d = await C.deriveSecret(password, c.kdf.salt, c.kdf.iter);
  return unwrap(d.kek, c.pw);
}
/** Vero se è la password dei segreti (estensione Chrome, 1.23.0). */
export async function checkPassword(password) { try { await tryPassword(password); return true; } catch (e) { return false; } }
async function tryCode(code, c = cfg()) {
  const d = await C.deriveSecret(C.normCode(code), c.rc.salt, c.rc.iter);
  return unwrap(d.kek, c.rc);
}
/** Non deve essere la stessa password delle note, altrimenti non protegge nulla in più. */
async function sameAsMain(password) {
  if (!S.vault || !S.vault.kdf) return false;
  try { const d = await C.deriveSecret(password, S.vault.kdf.salt, S.vault.kdf.iter); await C.Space.unwrap(d.kek, S.vault.pw); return true; } catch (e) { return false; }
}

// Tentativi errati: dopo 5 si aspetta, sempre di più (la verifica è nel browser, quindi il limite vale su questo dispositivo).
async function waitLeft() { const f = await kv.get('zfail'); return f && f.until > Date.now() ? Math.ceil((f.until - Date.now()) / 1000) : 0; }
async function failed() {
  const f = (await kv.get('zfail')) || { n: 0, until: 0 };
  f.n++;
  if (f.n >= 5) f.until = Date.now() + Math.min(15 * 60, 30 * 2 ** (f.n - 5)) * 1000;
  await kv.set('zfail', f);
}

async function saveCfg(fn) {
  await store.update('settings', d => { fn(d); });
}

// ---------- schermata di sblocco al posto della sezione ----------
export function renderPane(el, view) {
  if (el.dataset.zl === view && el.firstElementChild) return;
  el.dataset.zl = view;
  const user = S.me && S.me.user ? S.me.user.login : '';
  el.innerHTML = `<div class="topbar"><div class="grow" style="padding-left:10px"><div class="apptitle">${esc(TITLES[view] || 'Sezione protetta')}</div></div></div>
    <div class="scroll"><div class="zlock">
      <div class="zl-ic">${ic('lock')}</div>
      <h2>Sezione protetta</h2>
      <p class="muted">Foglio segreto, I miei secrets e Secrets clienti si aprono con la <b>password dei segreti</b>.</p>
      <form autocomplete="on">
        <input type="text" name="username" autocomplete="username" value="${esc(user + ' (segreti ZNoteKeeper)')}" hidden>
        <input class="field-in" type="password" name="zpw" autocomplete="current-password" placeholder="Password dei segreti" aria-label="Password dei segreti">
        <button class="btn primary">Sblocca</button>
        <div class="err" role="alert"></div>
      </form>
      <div class="alt"><button type="button" data-z="bio" hidden>${ic('finger')}Impronta o volto</button></div>
      <button type="button" class="forgot" data-z="forgot">Password dimenticata?</button>
    </div></div>`;
  const f = $('form', el);
  const er = m => { $('.err', el).textContent = m; };
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const pw = f.zpw.value;
    if (!pw) return;
    const w = await waitLeft();
    if (w) return er(`Troppi tentativi errati: riprova tra ${w} secondi.`);
    f.classList.add('busy');
    try {
      const zk = await tryPassword(pw);
      f.zpw.value = '';
      await open(zk);
    } catch (x) {
      await failed();
      er('Password dei segreti non corretta.');
      f.zpw.select();
    }
    f.classList.remove('busy');
  });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-z]');
    if (!b) return;
    if (b.dataset.z === 'forgot') forgotFlow();
    if (b.dataset.z === 'bio') bioUnlock().catch(x => er(x.message));
  });
  Promise.all([kv.get('zbio'), kv.get('bio')]).then(([z, b]) => {
    if (z && b && z.cred === b.cred && window.PublicKeyCredential) $('[data-z=bio]', el).hidden = false;
  });
  if (!('ontouchstart' in window)) setTimeout(() => { if (f.isConnected) f.zpw.focus(); }, 50);
}
/** Da chiamare quando la sezione si apre: la prossima schermata di sblocco si ricostruisce da zero. */
export function resetPane(el) { if (el) { el.dataset.zl = ''; el.innerHTML = ''; } }

async function bioUnlock() {
  const z = await kv.get('zbio'), b = await kv.get('bio');
  if (!z || !b || z.cred !== b.cred) { await kv.del('zbio'); throw new Error('Sblocco biometrico dei segreti non configurato su questo dispositivo.'); }
  const prf = await prfEval(b);
  const zk = await unwrap(await C.kekFrom(prf, 'znk-zbio'), z.box);
  await open(zk);
}

// ---------- password dimenticata: codice di recupero dei segreti ----------
function forgotFlow() {
  const el = sheet(`<h3>Password dei segreti dimenticata</h3>
    <p class="muted">Inserisci il <b>codice di recupero dei segreti</b> (24 caratteri) che hai salvato quando hai attivato la password. Poi ne scegli una nuova. Il codice di recupero delle note non vale qui.</p>
    <form><input class="field-in" name="c" autocomplete="off" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" style="font-family:var(--f-mono);text-transform:uppercase">
    <div class="err"></div><div class="row-end"><button type="button" class="btn ghost" data-close>Annulla</button><button class="btn primary">Continua</button></div></form>`);
  const f = $('form', el);
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const w = await waitLeft();
    if (w) { $('.err', el).textContent = `Troppi tentativi errati: riprova tra ${w} secondi.`; return; }
    f.classList.add('busy');
    let zk;
    try { zk = await tryCode(f.c.value); } catch (x) { await failed(); $('.err', el).textContent = 'Codice non corretto.'; f.classList.remove('busy'); return; }
    closeOverlay();
    newPasswordSheet(zk, 'Scegli la nuova password dei segreti', async () => { await open(zk); toast('Nuova password dei segreti attiva. Il codice di recupero resta lo stesso.'); });
  });
}

/** Chiede la nuova password (due volte) e la salva come serratura della chiave zk. */
function newPasswordSheet(zk, title, after) {
  const el = sheet(`<h3>${esc(title)}</h3>
    <form><label class="flab">Nuova password dei segreti</label><input class="field-in" name="a" type="password" autocomplete="new-password"><div class="meter"><i></i></div>
    <label class="flab">Ripeti</label><input class="field-in" name="b" type="password" autocomplete="new-password">
    <p class="ok">Almeno 8 caratteri e diversa dalla password delle note.</p>
    <div class="err"></div><div class="row-end"><button type="button" class="btn ghost" data-close>Annulla</button><button class="btn primary">Salva</button></div></form>`);
  const f = $('form', el);
  meter(f, el);
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const er = m => { $('.err', el).textContent = m; };
    const msg = await checkNew(f.a.value, f.b.value);
    if (msg) return er(msg);
    if (!store.canWrite()) return;
    f.classList.add('busy');
    try {
      const p = await pwBox(f.a.value);
      const box = await wrap(p.kek, zk);
      await saveCfg(d => { d.zlock = { ...d.zlock, kdf: p.kdf, pw: box }; });
      closeOverlay();
      await after();
    } catch (x) { er(x.message); f.classList.remove('busy'); }
  });
}
function meter(f, el) {
  f.a.addEventListener('input', () => { const m = strengthMeter(f.a.value, C.strength); const i = $('.meter i', el); i.style.width = m.w + '%'; i.style.background = m.col; });
}
async function checkNew(a, b) {
  if (a.length < 8) return 'La password dei segreti deve avere almeno 8 caratteri.';
  if (a !== b) return 'Le due password non coincidono.';
  if (await sameAsMain(a)) return 'Usa una password diversa da quella delle note, altrimenti non protegge nulla in più.';
  return '';
}

/** Chiede la password dei segreti attuale e restituisce la chiave (null se annullato). */
function askCurrent(title, text) {
  return new Promise(res => {
    let done = false;
    const el = sheet(`<h3>${esc(title)}</h3><p class="muted">${text}</p>
      <form><input class="field-in" name="p" type="password" autocomplete="current-password" placeholder="Password dei segreti attuale" aria-label="Password dei segreti">
      <div class="err"></div><div class="row-end"><button type="button" class="btn ghost" data-close>Annulla</button><button class="btn primary">Continua</button></div></form>`,
    { onClose: () => { if (!done) res(null); } });
    const f = $('form', el);
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const w = await waitLeft();
      if (w) { $('.err', el).textContent = `Troppi tentativi errati: riprova tra ${w} secondi.`; return; }
      f.classList.add('busy');
      try {
        const zk = await tryPassword(f.p.value);
        await kv.del('zfail');
        done = true;
        closeOverlay();
        res(zk);
      } catch (x) { await failed(); $('.err', el).textContent = 'Password dei segreti non corretta.'; f.classList.remove('busy'); }
    });
  });
}

/** Mostra un codice di recupero nuovo e lo fa confermare. */
function codeSheet(title, intro, okLabel) {
  return new Promise(res => {
    let done = false;
    const code = C.newRecoveryCode();
    const pos = pickPositions();
    const el = sheet(`<h3>${esc(title)}</h3><p class="muted">${intro}</p>${codeBlockHTML(code, pos)}
      <form><label class="check-line"><input type="checkbox" name="ack"> <span>Ho salvato il codice. Senza password dei segreti e senza questo codice, Foglio segreto, I miei secrets e Secrets clienti non si possono più aprire.</span></label>
      <label class="flab">Scrivi i 4 caratteri sottolineati</label><input class="field-in" name="c" autocomplete="off" maxlength="8" style="font-family:var(--f-mono);letter-spacing:.2em;text-transform:uppercase">
      <div class="err"></div><div class="row-end"><button type="button" class="btn ghost" data-close>Annulla</button><button class="btn primary">${esc(okLabel)}</button></div></form>`,
    { onClose: () => { if (!done) res(null); } });
    bindCodeButtons(el, code);
    const f = $('form', el);
    f.addEventListener('submit', e => {
      e.preventDefault();
      if (!f.ack.checked || !checkPositions(code, pos, f.c.value)) { $('.err', el).textContent = 'Conferma di aver salvato il codice e riscrivi i caratteri sottolineati.'; return; }
      done = true;
      closeOverlay();
      res(code);
    });
  });
}

// ---------- ricifratura dei dati protetti ----------
/** Ricifra elementi protetti, versioni del Foglio segreto e chiavi private dei secrets con toZk (o senza: null). */
async function reseal(toZk, note) {
  // 1) elementi: Foglio segreto (anche nel cestino) e Secrets clienti
  const list = [...S.items.values()].filter(it => store.PROT.has(it.kind) && it.d && !it.lazy && !it.purged);
  let i = 0;
  for (const it of list) {
    note(`Cifro gli elementi… ${++i}/${list.length}`);
    await store.save(it.id, { d: it.d, noversion: true }, { quiet: true });
  }
  // 2) versioni precedenti del Foglio segreto
  if (store.get(SID)) {
    const meta = await api('GET', `items/${SID}/versions?meta=1`, undefined, { quiet: true });
    for (let k = 0; k < meta.length; k += 10) {
      note(`Cifro le versioni del Foglio segreto… ${Math.min(k + 10, meta.length)}/${meta.length}`);
      const part = await Promise.all(meta.slice(k, k + 10).map(async v => {
        const r = await api('GET', `items/${SID}/versions/${v.id}`, undefined, { quiet: true });
        const d = await store.openData(SID, r.data);
        const inner = toZk ? { z: await toZk.encItem(SID, d) } : d;
        return { id: v.id, data: await S.space.encItem(SID, inner) };
      }));
      await api('POST', `items/${SID}/versions/reseal`, { list: part }, { quiet: true });
    }
  }
  // 2b) allegati, immagini e disegni dentro le sezioni protette (2.0.0)
  const inner = [...S.items.values()].filter(it => (it.kind === 'blob' || it.kind === 'drawing') && !it.purged && it.parent_id && store.PROT.has((store.get(it.parent_id) || {}).kind));
  let j = 0;
  for (const it of inner) {
    note(`Cifro allegati e immagini… ${++j}/${inner.length}`);
    try { await store.resealBlob(it.id, toZk); } catch (e) { console.warn('allegato', it.id, e); }
  }
  // 3) chiavi private di «I miei secrets» (le voci condivise restano valide: le chiavi non cambiano)
  note('Cifro le chiavi di «I miei secrets»…');
  await rewrapKeys(toZk);
}

function progressSheet(title) {
  const el = sheet(`<h3>${esc(title)}</h3><p class="muted" data-note>Un momento…</p><p class="hint">Non chiudere l'app finché non ha finito.</p>`);
  return m => { const n = $('[data-note]', el); if (n) n.textContent = m; };
}

// ---------- Impostazioni ----------
export async function enableFlow() {
  if (active() || busy || !store.canWrite()) return;
  if (!S.vault) return;
  const pw = await new Promise(res => {
    let done = false;
    const el = sheet(`<h3>Password dei segreti</h3>
      <p class="muted">Una seconda password, diversa da quella delle note, per <b>Foglio segreto</b>, <b>I miei secrets</b> e <b>Secrets clienti</b>. L'app la chiede quando apri una di queste sezioni dopo il tempo che scegli. I dati di queste sezioni vengono cifrati una seconda volta con una chiave che si apre solo con questa password (o con il suo codice di recupero).</p>
      <form><label class="flab">Password dei segreti</label><input class="field-in" name="a" type="password" autocomplete="new-password"><div class="meter"><i></i></div>
      <label class="flab">Ripeti</label><input class="field-in" name="b" type="password" autocomplete="new-password">
      <label class="flab">Richiedila se non usi le sezioni da</label><select class="sel" name="m" style="width:100%">${MINUTES.map(([v, l]) => `<option value="${v}" ${v === 5 ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <div class="err"></div><div class="row-end"><button type="button" class="btn ghost" data-close>Annulla</button><button class="btn primary">Continua</button></div></form>`,
    { onClose: () => { if (!done) res(null); } });
    const f = $('form', el);
    meter(f, el);
    f.addEventListener('submit', async e => {
      e.preventDefault();
      f.classList.add('busy');
      const msg = await checkNew(f.a.value, f.b.value);
      f.classList.remove('busy');
      if (msg) { $('.err', el).textContent = msg; return; }
      done = true;
      const out = { pw: f.a.value, m: +f.m.value };
      closeOverlay();
      res(out);
    });
  });
  if (!pw) return;
  const code = await codeSheet('Codice di recupero dei segreti', 'Se dimentichi la password dei segreti, questo codice la sostituisce. È diverso dal codice di recupero delle note ed è mostrato <b>una sola volta</b>: salvalo lontano dal telefono.', 'Attiva la password dei segreti');
  if (!code) return;
  busy = true;
  const note = progressSheet('Attivo la password dei segreti');
  try {
    const zk = await C.Space.create();
    const p = await pwBox(pw.pw);
    const zlock = { v: 1, kdf: p.kdf, pw: await wrap(p.kek, zk), rc: await rcBox(code, zk), created: new Date().toISOString() };
    // Le serrature si salvano prima dei dati: se l'app si chiude a metà, al prossimo sblocco si completa da sola.
    S.zk = zk;
    lastUse = Date.now();
    await saveCfg(d => { d.zlock = zlock; d.zlockMin = pw.m; });
    await reseal(zk, note);
    closeOverlay();
    toast('Password dei segreti attiva.');
  } catch (x) {
    closeOverlay();
    toast('Attivazione non completata: ' + x.message + ' Riapri una sezione protetta per completarla.');
  } finally { busy = false; app.render(); }
}

export async function changeFlow() {
  if (!active() || !store.canWrite()) return;
  const zk = await askCurrent('Cambia password dei segreti', 'Inserisci la password dei segreti attuale.');
  if (!zk) return;
  newPasswordSheet(zk, 'Nuova password dei segreti', async () => {
    if (!S.zk) await open(zk);
    toast('Password dei segreti cambiata. Lo sblocco con impronta resta valido.');
  });
}

export async function newCodeFlow() {
  if (!active() || !store.canWrite()) return;
  const zk = await askCurrent('Nuovo codice di recupero dei segreti', 'Il codice attuale smetterà di funzionare.');
  if (!zk) return;
  const code = await codeSheet('Nuovo codice di recupero dei segreti', 'Salvalo lontano dal telefono: è mostrato una sola volta.', 'Attiva il nuovo codice');
  if (!code) return;
  try {
    const rc = await rcBox(code, zk);
    await saveCfg(d => { d.zlock = { ...d.zlock, rc }; });
    toast('Nuovo codice dei segreti attivo. Il vecchio non vale più.');
  } catch (x) { toast(x.message); }
}

export async function disableFlow() {
  if (!active() || busy || !store.canWrite()) return;
  if (!await confirmDialog('Spegnere la password dei segreti?', 'Foglio segreto, I miei secrets e Secrets clienti torneranno protetti solo dalla password delle note.', { ok: 'Continua', danger: true })) return;
  const zk = await askCurrent('Spegni la password dei segreti', 'Per conferma, inserisci la password dei segreti.');
  if (!zk) return;
  busy = true;
  const note = progressSheet('Spengo la password dei segreti');
  try {
    if (!S.zk) { S.zk = zk; await store.reopenProtected(); }
    S.zoff = true;
    await reseal(null, note);
    await saveCfg(d => { delete d.zlock; });
    await kv.del('zbio');
    S.zoff = false;
    S.zk = null;
    closeOverlay();
    toast('Password dei segreti spenta.');
  } catch (x) {
    S.zoff = false;
    closeOverlay();
    toast('Spegnimento non completato: ' + x.message);
  } finally { busy = false; app.render(); }
}

export async function setMinutes(m) {
  if (!store.canWrite()) return;
  await saveCfg(d => { d.zlockMin = m; });
}

export async function hasBio() {
  const z = await kv.get('zbio'), b = await kv.get('bio');
  return !!(z && b && z.cred === b.cred);
}
/** Impronta o volto anche per i segreti: serve lo sblocco biometrico dell'app già attivo su questo dispositivo. */
export async function toggleBio(on) {
  if (!on) { await kv.del('zbio'); toast('Impronta per i segreti spenta su questo dispositivo.'); return true; }
  const b = await kv.get('bio');
  if (!b) { toast('Attiva prima «Sblocco con impronta o volto» qui sopra.'); return false; }
  const zk = S.zk || await askCurrent('Impronta per i segreti', 'Inserisci la password dei segreti: poi conferma con impronta o volto.');
  if (!zk) return false;
  try {
    const prf = await prfEval(b);
    const box = await wrap(await C.kekFrom(prf, 'znk-zbio'), zk);
    await kv.set('zbio', { cred: b.cred, box });
    toast('Su questo dispositivo i segreti si aprono anche con impronta o volto.');
    return true;
  } catch (x) { toast(x.message); return false; }
}
