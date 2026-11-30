// Sincronizzazione bidirezionale delle Attività con Google Tasks.
//
// Avviene qui nel browser, dove i dati sono in chiaro, mentre l'app è aperta e sbloccata.
// Il sito fa solo da ponte per i token (il segreto del client OAuth non può stare nel browser);
// il token di rinnovo resta cifrato tra i dati dell'utente (elemento 'gtasks').
//
// Mappatura (in d.g di ogni elenco e attività, cifrata come il resto):
//   elenco:   g = { id, t }                         id elenco Google, titolo all'ultima sincronizzazione
//   attività: g = { id, l, p, tz, tg, nz, ng, c, u, s, pos, up }
//     l/p   elenco e genitore su Google;  tz/tg, nz/ng  impronte di titolo e note (lato ZNK / lato Google)
//     c/u   completata e data;  s  ordine ZNK;  pos/up  posizione e ultimo aggiornamento su Google
//   più i segni: del (eliminata da qui anche su Google), gone (eliminata su Google, qui nel cestino).
// Il confronto a tre vie (qui, Google, ultima sincronizzazione) decide cosa spedire e cosa ricevere;
// se entrambe le parti hanno cambiato lo stesso campo vince la modifica più recente, e per le note
// si tengono entrambi i testi. Tag, stella, colori, ora, ripetizione, allegati, disegni non esistono
// su Google Tasks: restano solo qui e la sincronizzazione non li tocca.
import { api, CFG } from './api.js';
import * as store from './store.js';
import { S } from './store.js';
import { toast } from './ui.js';
import { app } from './ctx.js';
import { plainDue, spawnRepeat } from './tasks.js';

const ID = 'gtasks';
const GAPI = 'https://tasks.googleapis.com/tasks/v1/';
const SCOPE = 'https://www.googleapis.com/auth/tasks';
const NOTES_MAX = 8000;
const TITLE_MAX = 1000;
const EVERY = 3 * 60000; // controllo dei cambiamenti su Google
const LEASE = 3 * 60000;

// ---------- stato ----------
export const available = () => !!(S.me && S.me.gtasks);
export const state = () => { const it = store.get(ID); return (it && store.alive(it) && it.d) || null; };
export const connected = () => { const s = state(); return !!(s && s.rt); };
const DEV = (() => {
  try { let d = localStorage.getItem('znk-dev'); if (!d) { d = Math.random().toString(36).slice(2, 12); localStorage.setItem('znk-dev', d); } return d; } catch (e) { return Math.random().toString(36).slice(2, 12); }
})();

export const info = { running: false, last: null, err: null, stats: null };
const listeners = new Set();
export const onInfo = fn => listeners.add(fn);
const tell = () => listeners.forEach(f => { try { f(); } catch (e) { /* */ } });

function hash(s) {
  s = String(s || '');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + '.' + s.length;
}
const clip = (s, n, tail) => (s.length > n ? s.slice(0, n - tail.length) + tail : s);
const gTitle = t => clip(String((t.d && t.d.title) || '').trim(), TITLE_MAX, '…');
const zNotes = t => String((t.d && t.d.notes) || '').trim();
const gNotesOf = t => clip(zNotes(t), NOTES_MAX, '\n\n… (continua in ZNoteKeeper)');
const zDue = t => (t.d && t.d.due && t.d.due.date) || null;
const gDue = gt => (gt.due ? gt.due.slice(0, 10) : null);
const gDone = gt => gt.status === 'completed';

// ---------- token ----------
let tok = null;
async function accessToken(force = false) {
  if (!force && tok && tok.exp > Date.now() + 60000) return tok.v;
  const s = state();
  if (!s || !s.rt) throw new Error('Google Tasks non è collegato.');
  try {
    const r = await api('POST', 'gtasks/token', { grant: 'refresh', refresh_token: s.rt }, { quiet: true });
    tok = { v: r.access_token, exp: Date.now() + (r.expires_in || 3600) * 1000 };
    return tok.v;
  } catch (e) {
    if (e.code === 'znk_gtasks_revoked') { await store.update(ID, d => { d.rt = null; d.broken = true; }); tok = null; }
    throw e;
  }
}

/** Al blocco dell'app: il token di accesso non resta in memoria. */
export function forget() { tok = null; lastRun = 0; lastFail = 0; info.err = null; info.last = null; }

class GErr extends Error { constructor(m, status) { super(m); this.status = status; } }
async function g(method, path, body, retry = true) {
  const t = await accessToken();
  let res;
  try {
    res = await fetch(GAPI + path, {
      method,
      headers: { Authorization: 'Bearer ' + t, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
  } catch (e) { throw new GErr('Google Tasks non raggiungibile.', 0); }
  if (res.status === 401 && retry) { tok = null; await accessToken(true); return g(method, path, body, false); }
  if (res.status === 204) return null;
  let j = null;
  try { j = await res.json(); } catch (e) { /* */ }
  if (!res.ok) throw new GErr((j && j.error && j.error.message) || `Google Tasks: errore ${res.status}`, res.status);
  return j;
}
async function pages(path) {
  const out = [];
  let pt = '';
  for (let i = 0; i < 50; i++) {
    const r = await g('GET', path + (path.includes('?') ? '&' : '?') + 'maxResults=100' + (pt ? '&pageToken=' + encodeURIComponent(pt) : ''));
    out.push(...((r && r.items) || []));
    pt = r && r.nextPageToken;
    if (!pt) break;
  }
  return out;
}
const enc = encodeURIComponent;

// ---------- collegamento (OAuth con PKCE, codice scambiato dal sito) ----------
const b64u = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const redirect = () => CFG.google; // indirizzo di ritorno registrato in Google Cloud (ZNK_GTasks::redirect_uri)

/** Apre la finestra di consenso di Google. Va chiamata direttamente da un clic. */
export function connect() {
  if (!available()) { toast('Google Tasks non è configurato sul sito.'); return; }
  const w = window.open('about:blank', 'znk-google', 'width=520,height=680');
  const verifier = b64u(crypto.getRandomValues(new Uint8Array(48)));
  const st = b64u(crypto.getRandomValues(new Uint8Array(18)));
  try { localStorage.setItem('znk-gpkce', JSON.stringify({ st, verifier, at: Date.now() })); } catch (e) { /* */ }
  crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)).then(h => {
    const q = new URLSearchParams({
      client_id: S.me.gtasks, redirect_uri: redirect(), response_type: 'code', scope: SCOPE,
      access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state: st,
      code_challenge: b64u(new Uint8Array(h)), code_challenge_method: 'S256',
    });
    const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + q;
    if (w && !w.closed) w.location.href = url; else location.href = url;
  });
}

let finishing = false;
/** Ritorno dal consenso: dalla finestra (BroadcastChannel) o, se l'app era stata ricaricata, da localStorage. */
export async function finishConnect(msg) {
  if (finishing || !S.space) return;
  let pk = null;
  try { pk = JSON.parse(localStorage.getItem('znk-gpkce') || 'null'); } catch (e) { /* */ }
  if (!msg) { try { msg = JSON.parse(localStorage.getItem('znk-gcb') || 'null'); } catch (e) { /* */ } }
  if (!msg || !pk || msg.state !== pk.st) return;
  try { localStorage.removeItem('znk-gcb'); localStorage.removeItem('znk-gpkce'); } catch (e) { /* */ }
  if (msg.error || !msg.code) { toast('Collegamento a Google annullato.'); return; }
  if (Date.now() - pk.at > 15 * 60000) { toast('Il collegamento a Google è scaduto: riprova.'); return; }
  finishing = true;
  try {
    const r = await api('POST', 'gtasks/token', { grant: 'code', code: msg.code, verifier: pk.verifier });
    if (!r.refresh_token) throw new Error('Google non ha concesso l\'accesso permanente: riprova il collegamento.');
    if (r.scope && !r.scope.includes(SCOPE)) throw new Error('Serve il permesso su Google Tasks: riprova e lascia la casella spuntata.');
    tok = { v: r.access_token, exp: Date.now() + (r.expires_in || 3600) * 1000 };
    const prev = state() || {};
    await store.save(ID, { kind: 'settings', parent_id: null, sort: 0, d: { ...prev, rt: r.refresh_token, broken: false, at: new Date().toISOString(), lease: null } });
    toast('Google Tasks collegato: prima sincronizzazione in corso…');
    tell();
    syncNow().catch(() => {});
  } catch (e) { toast(e.message); } finally { finishing = false; }
}
try {
  const bc = new BroadcastChannel('znk-gtasks');
  bc.onmessage = e => { if (e.data && e.data.type === 'znk-gcb') finishConnect(e.data); };
} catch (e) { /* */ }
window.addEventListener('storage', e => { if (e.key === 'znk-gcb' && e.newValue) finishConnect(); });

/** Scollega: revoca il consenso su Google e dimentica il token. Elenchi e attività restano dove sono. */
export async function disconnect() {
  const s = state();
  if (s && s.rt) api('POST', 'gtasks/revoke', { token: s.rt }).catch(() => {});
  tok = null;
  await store.update(ID, d => { d.rt = null; d.lease = null; });
  info.err = null; tell();
}

export function setSkip(listId, skip) {
  return store.update(ID, d => { const x = new Set(d.skip || []); if (skip) x.add(listId); else x.delete(listId); d.skip = [...x]; });
}
export const skipped = id => { const s = state(); return !!(s && (s.skip || []).includes(id)); };

// ---------- quando sincronizzare ----------
const isList = it => it && it.kind === 'list';
function zListOf(t) {
  let p = S.items.get(t.parent_id);
  while (p && p.kind === 'task') p = S.items.get(p.parent_id);
  return p;
}
function topTask(t) {
  let p = S.items.get(t.parent_id);
  if (!p || p.kind !== 'task') return null;
  while (p) { const q = S.items.get(p.parent_id); if (!q || q.kind !== 'task') return p; p = q; }
  return null;
}
const has = it => it && it.d && !it.purged && !it.lazy;

function localDirty() {
  const s = state();
  const skip = new Set((s && s.skip) || []);
  for (const it of S.items.values()) {
    if (!has(it)) continue;
    if (isList(it)) {
      if (skip.has(it.id)) continue;
      const gg = it.d.g;
      if (it.deleted_at ? gg && !gg.del : (!gg || gg.del || gg.gone || it.d.title !== gg.t)) return true;
    } else if (it.kind === 'task') {
      const l = zListOf(it);
      if (!l || skip.has(l.id) || l.deleted_at) continue;
      const gg = it.d.g;
      if (it.deleted_at) { if (gg && !gg.del && !gg.gone) return true; continue; }
      if (!gg || gg.del || gg.gone) return true;
      if (hash(it.d.title || '') !== gg.tz) return true;
      if (hash(zNotes(it)) !== gg.nz || !!it.completed !== gg.c || zDue(it) !== gg.u || it.sort !== gg.s) return true;
      if (!l.d.g || l.d.g.id !== gg.l) return true;
      const top = topTask(it);
      if (((top && top.d && top.d.g && top.d.g.id) || null) !== (gg.p || null)) return true;
    }
  }
  return false;
}

let lastRun = 0;
let lastFail = 0;
/** Chiamata dal controllo periodico dell'app (ogni 25 secondi, app visibile). */
export function tick() {
  if (!available() || !connected() || !S.space || S.offline || app.readonly || info.running) return;
  if (lastFail && Date.now() - lastFail < 2 * 60000) return;
  if (Date.now() - lastRun > EVERY || localDirty()) syncNow({ quiet: true }).catch(() => {});
}

let running = null;
export function syncNow(opts = {}) {
  if (running) return running;
  running = run(opts).finally(() => { running = null; });
  return running;
}

// ---------- sincronizzazione ----------
async function run({ quiet = false } = {}) {
  if (!connected()) return;
  info.running = true; tell();
  const C = { lease: false, writes: [], up: 0, down: 0, err: [] };
  try {
    await store.sync();
    if (!connected()) return;
    await pass(C);
    info.err = C.err.length ? C.err[0] : null;
    info.stats = { up: C.up, down: C.down };
    info.last = new Date();
    lastRun = Date.now();
    lastFail = C.err.length ? Date.now() : 0;
    if (!quiet) toast(C.err.length ? `Google Tasks: ${C.err[0]}` : C.up || C.down ? `Google Tasks sincronizzato (${C.up} inviate, ${C.down} ricevute).` : 'Google Tasks è già allineato.');
  } catch (e) {
    info.err = e.message; lastFail = Date.now(); lastRun = Date.now();
    if (!quiet || e.code === 'znk_gtasks_revoked') toast('Google Tasks: ' + e.message);
  } finally {
    await Promise.allSettled(C.writes);
    if (C.lease) await store.update(ID, d => { d.lease = null; d.last = new Date().toISOString(); }).catch(() => {});
    info.running = false; tell();
  }
}

/** Un solo dispositivo alla volta scrive (evita doppioni se due dispositivi sincronizzano insieme). */
class Busy extends Error {}
async function lease(C) {
  if (C.lease) return;
  const s = state();
  if (s && s.lease && s.lease.dev !== DEV && s.lease.until > Date.now()) throw new Busy('Un altro dispositivo sta sincronizzando: riprovo tra poco.');
  await store.update(ID, d => { d.lease = { dev: DEV, until: Date.now() + LEASE }; });
  C.lease = true;
}
function zw(C, p) { C.writes.push(Promise.resolve(p).catch(e => C.err.push(e.message))); return p; }

async function pass(C) {
  const s = state();
  const skip = new Set(s.skip || []);
  const glists = await pages('users/@me/lists');
  const gL = new Map(glists.map(l => [l.id, l]));
  const zls = [...S.items.values()].filter(it => isList(it) && has(it)).sort(store.bySort);
  const claimed = new Set(zls.filter(l => l.d.g && l.d.g.id && !l.d.g.del && !l.d.g.gone).map(l => l.d.g.id));
  const norm = x => String(x || '').trim().toLowerCase();

  // ----- elenchi -----
  const synced = []; // { z, gid }
  for (const l of zls) {
    if (skip.has(l.id)) continue;
    const gg = l.d.g;
    try {
      if (l.deleted_at) {
        if (gg && gg.id && !gg.del && !gg.gone) {
          await lease(C);
          if (gL.has(gg.id)) try { await g('DELETE', `users/@me/lists/${enc(gg.id)}`); } catch (e) { if (e.status !== 404) throw e; }
          zw(C, store.update(l.id, d => { d.g = { ...d.g, del: true }; })); C.up++;
        }
        continue;
      }
      if (!gg || !gg.id || gg.del || gg.gone) {
        await lease(C);
        // Primo collegamento: un elenco Google con lo stesso nome diventa lo stesso elenco.
        const twin = glists.find(x => !claimed.has(x.id) && norm(x.title) === norm(l.d.title));
        const gl = twin || await g('POST', 'users/@me/lists', { title: gTitle(l) || 'Senza titolo' });
        claimed.add(gl.id); gL.set(gl.id, gl);
        zw(C, store.update(l.id, d => { d.g = { id: gl.id, t: d.title }; }));
        l.d.g = { id: gl.id, t: l.d.title };
        if (!twin) C.up++;
        synced.push({ z: l, gid: gl.id, fresh: !twin });
        continue;
      }
      const gl = gL.get(gg.id);
      if (!gl) {
        // Elenco eliminato su Google: qui va nel cestino (recuperabile per 30 giorni).
        await lease(C);
        await store.update(l.id, d => { d.g = { ...d.g, gone: true }; });
        zw(C, store.trash(l.id)); C.down++;
        toast(`«${l.d.title || 'Elenco'}» è stato eliminato su Google Tasks: è nel cestino.`);
        continue;
      }
      const lc = l.d.title !== gg.t;
      const rc = gl.title !== gg.t && gl.title !== gTitle({ d: { title: gg.t } });
      if (lc && (!rc || new Date(l.updated_at) >= new Date(gl.updated))) {
        await lease(C);
        await g('PATCH', `users/@me/lists/${enc(gg.id)}`, { title: gTitle(l) || 'Senza titolo' });
        zw(C, store.update(l.id, d => { d.g = { ...d.g, t: d.title }; })); C.up++;
      } else if (rc) {
        await lease(C);
        zw(C, store.update(l.id, d => { d.title = gl.title; d.g = { ...d.g, t: gl.title }; })); C.down++;
      }
      synced.push({ z: l, gid: gg.id });
    } catch (e) { if (e instanceof Busy) throw e; C.err.push(e.message); }
  }
  // Elenchi nuovi su Google: arrivano qui.
  let sortEnd = (zls.length ? Math.max(...zls.map(x => x.sort || 0)) : 0) + 1000;
  for (const gl of glists) {
    if (claimed.has(gl.id)) continue;
    // Un elenco escluso dalla sincronizzazione resta escluso anche se il suo gemello Google esiste.
    if (zls.some(l => l.d.g && l.d.g.id === gl.id)) continue;
    await lease(C);
    const id = store.create('list', null, { title: gl.title, g: { id: gl.id, t: gl.title } }, { sort: sortEnd });
    sortEnd += 1000; C.down++;
    synced.push({ z: S.items.get(id), gid: gl.id, fresh: true });
  }

  // ----- attività -----
  const byGid = new Map(); // gid → { gt, list }
  for (const sl of synced) {
    const items = await pages(`lists/${enc(sl.gid)}/tasks?showCompleted=true&showHidden=true&showDeleted=true`);
    for (const gt of items) byGid.set(gt.id, { gt, list: sl.gid });
  }
  const zByList = new Map(synced.map(sl => [sl.gid, sl.z.id]));
  const syncedIds = new Set(synced.map(sl => sl.z.id));
  const zByGid = new Map();
  const ztasks = [];
  for (const it of S.items.values()) {
    if (it.kind !== 'task' || !has(it)) continue;
    const l = zListOf(it);
    if (!l || !syncedIds.has(l.id)) continue;
    ztasks.push(it);
    const gg = it.d.g;
    if (gg && gg.id && !gg.del && !gg.gone) zByGid.set(gg.id, it.id);
  }
  // Prima le attività principali (i genitori devono esistere su Google prima delle sotto-attività).
  ztasks.sort((a, b) => (+!!topTask(a) - +!!topTask(b)) || (a.sort - b.sort));
  const reorder = new Set(); // "gidElenco|gidGenitore" da riordinare come su Google
  const gidOf = id => { const it = S.items.get(id); return (it && it.d && it.d.g && !it.d.g.del && !it.d.g.gone && it.d.g.id) || null; };

  for (const t of ztasks) {
    try { await syncTask(C, t, { byGid, zByGid, zByList, reorder, gidOf, synced }); }
    catch (e) { if (e instanceof Busy) throw e; C.err.push(e.message); }
  }

  // Attività nuove su Google: arrivano qui (prima le principali).
  // Le completate già «cancellate» su Google (nascoste) non vengono importate.
  const fresh = [...byGid.values()].filter(x => !x.gt.deleted && !x.gt.hidden && !zByGid.has(x.gt.id)).sort((a, b) => (+!!a.gt.parent - +!!b.gt.parent) || String(a.gt.position).localeCompare(String(b.gt.position)));
  for (const { gt, list } of fresh) {
    const parent = gt.parent ? zByGid.get(gt.parent) : zByList.get(list);
    if (!parent) continue;
    await lease(C);
    const due = gDue(gt) ? { date: gDue(gt), time: null } : null;
    const notes = gt.notes || '';
    const d = { title: gt.title || '', notes, star: false, starredAt: null, due, repeat: { every: 'none' }, tags: [],
      g: { id: gt.id, l: list, p: gt.parent || null, tz: hash(gt.title || ''), tg: hash(gt.title || ''), nz: hash(notes.trim()), ng: hash(notes), c: gDone(gt), u: gDue(gt), s: 0, pos: gt.position, up: gt.updated } };
    d.g.s = store.nextSort(parent, 'task');
    const id = store.create('task', parent, d, { sort: d.g.s, plain: { ...plainDue(due), completed: gDone(gt) } });
    zByGid.set(gt.id, id);
    reorder.add(list + '|' + (gt.parent || ''));
    C.down++;
  }

  // Ordine: dove Google ha spostato qualcosa, l'ordine qui segue quello di Google.
  for (const key of reorder) {
    const [lg, pg] = key.split('|');
    const parentZ = pg ? zByGid.get(pg) : zByList.get(lg);
    if (!parentZ) continue;
    const kids = store.children(parentZ, 'task').filter(k => k.d && k.d.g && k.d.g.id && !k.d.g.del && !k.d.g.gone && byGid.has(k.d.g.id));
    const posOf = k => { const x = byGid.get(k.d.g.id); return (x && x.gt.position) || k.d.g.pos || ''; };
    const sorts = kids.map(k => k.sort).sort((a, b) => a - b);
    const want = [...kids].sort((a, b) => posOf(a).localeCompare(posOf(b)));
    const ops = [];
    want.forEach((k, i) => {
      const ns = sorts[i];
      if (k.sort !== ns || k.d.g.s !== ns) ops.push({ id: k.id, sort: ns, d: { ...k.d, g: { ...k.d.g, s: ns, pos: posOf(k) } } });
    });
    if (ops.length) { await lease(C); zw(C, store.batch(ops)); }
  }
}

async function syncTask(C, t, X) {
  const { byGid, zByGid, zByList, reorder, gidOf } = X;
  const l = zListOf(t);
  const lg = l.d.g.id;
  const top = topTask(t);
  const pg = top ? gidOf(top.id) : null;
  if (top && !pg && !t.deleted_at) return; // il genitore non è ancora su Google (errore prima): al prossimo giro
  const gg = t.d.g;
  const ex = gg && gg.id && !gg.del && !gg.gone ? byGid.get(gg.id) : null;

  // Base comune dopo una sincronizzazione: i due lati coincidono.
  const base = (gt, extra = {}) => ({
    id: gt.id, l: lg, p: gt.parent || null,
    tz: hash(extra.title !== undefined ? extra.title : t.d.title || ''), tg: hash(gt.title || ''),
    nz: hash(extra.notes !== undefined ? extra.notes : zNotes(t)), ng: hash(gt.notes || ''),
    c: gDone(gt), u: gDue(gt), s: extra.sort !== undefined ? extra.sort : t.sort, pos: gt.position, up: gt.updated,
  });
  const body = () => ({
    title: gTitle(t), notes: gNotesOf(t), status: t.completed ? 'completed' : 'needsAction',
    due: zDue(t) ? zDue(t) + 'T00:00:00.000Z' : null,
  });
  const prevGid = () => {
    // Attività che precede questa qui, già su Google, nello stesso elenco/genitore.
    const sibs = store.children(t.parent_id, 'task').filter(x => x.id !== t.id && x.sort < t.sort);
    for (let i = sibs.length - 1; i >= 0; i--) { const id = gidOf(sibs[i].id); if (id && byGid.has(id) && byGid.get(id).list === lg) return id; }
    return null;
  };

  // --- eliminata qui ---
  if (t.deleted_at) {
    if (!gg || !gg.id || gg.del || gg.gone || !ex || ex.gt.deleted) {
      if (gg && gg.id && !gg.del && !gg.gone) zw(C, store.update(t.id, d => { d.g = { ...d.g, del: true }; }));
      return;
    }
    const gt = ex.gt;
    const remoteEdited = hash(gt.title || '') !== gg.tg || hash(gt.notes || '') !== gg.ng || gDone(gt) !== gg.c || gDue(gt) !== gg.u;
    await lease(C);
    if (remoteEdited) {
      // Cambiata su Google dopo l'eliminazione qui: la modifica vince, l'attività torna.
      await store.batch([{ id: t.id, deleted: false }]);
      zw(C, store.save(t.id, { d: { ...t.d, title: gt.title || '', notes: gt.notes || '', due: mergeDue(t, gDue(gt)), g: base(gt, { title: gt.title || '', notes: (gt.notes || '').trim() }) }, completed: gDone(gt), ...plainDue(mergeDue(t, gDue(gt))) }));
      C.down++;
      return;
    }
    try { await g('DELETE', `lists/${enc(ex.list)}/tasks/${enc(gt.id)}`); } catch (e) { if (e.status !== 404) throw e; }
    zw(C, store.update(t.id, d => { d.g = { ...d.g, del: true }; }));
    C.up++;
    return;
  }

  // --- non ancora su Google ---
  if (!gg || !gg.id || gg.del || gg.gone || !ex) {
    if (gg && gg.id && !gg.del && !gg.gone && !ex && gg.l === lg) {
      // Era su Google e lì non c'è più: se qui non è cambiata, eliminata su Google → cestino.
      // (Se invece l'elenco è stato ricreato su Google, le attività si ricreano con lui.)
      if (!changedHere(t, gg)) { await lease(C); await store.update(t.id, d => { d.g = { ...d.g, gone: true }; }); zw(C, store.trash(t.id)); C.down++; return; }
    }
    await lease(C);
    // Primo collegamento: un'attività Google con lo stesso titolo nello stesso posto è la stessa attività.
    const twin = !gg ? [...byGid.values()].find(x => x.list === lg && !x.gt.deleted && !zByGid.has(x.gt.id) && (x.gt.parent || null) === pg && (x.gt.title || '').trim() === gTitle(t)) : null;
    if (twin) {
      zByGid.set(twin.gt.id, t.id);
      const pseudo = { id: twin.gt.id, l: lg, p: pg, tz: '', tg: '', nz: '', ng: '', c: null, u: undefined, s: t.sort, pos: twin.gt.position, up: twin.gt.updated };
      await merge(C, t, twin.gt, pseudo, lg, base);
      return;
    }
    const q = new URLSearchParams();
    if (pg) q.set('parent', pg);
    const pv = prevGid();
    if (pv) q.set('previous', pv);
    const gt = await g('POST', `lists/${enc(lg)}/tasks${q.toString() ? '?' + q : ''}`, body());
    byGid.set(gt.id, { gt, list: lg });
    zByGid.set(gt.id, t.id);
    zw(C, store.update(t.id, d => { d.g = base(gt); }));
    t.d.g = base(gt);
    C.up++;
    return;
  }

  let gt = ex.gt;

  // --- eliminata su Google ---
  if (gt.deleted) {
    await lease(C);
    if (changedHere(t, gg)) {
      // Cambiata qui dopo l'eliminazione su Google: la modifica vince, si ricrea su Google.
      zw(C, store.update(t.id, d => { d.g = { ...d.g, gone: true }; }));
      t.d.g = { ...gg, gone: true };
      return syncTask(C, t, X);
    }
    await store.update(t.id, d => { d.g = { ...d.g, gone: true }; });
    zw(C, store.trash(t.id));
    C.down++;
    return;
  }

  // --- posto: elenco, genitore, ordine ---
  const movedHere = lg !== gg.l || (pg || null) !== (gg.p || null);
  const movedThere = ex.list !== gg.l || (gt.parent || null) !== (gg.p || null);
  const orderHere = t.sort !== gg.s;
  if (movedHere || (orderHere && !movedThere)) {
    await lease(C);
    const q = new URLSearchParams();
    if (pg) q.set('parent', pg);
    const pv = prevGid();
    if (pv) q.set('previous', pv);
    if (ex.list !== lg) q.set('destinationTasklist', lg);
    gt = await g('POST', `lists/${enc(ex.list)}/tasks/${enc(gt.id)}/move?${q}`);
    if (gt.id !== gg.id) { zByGid.delete(gg.id); zByGid.set(gt.id, t.id); }
    byGid.set(gt.id, { gt, list: lg });
    C.up++;
  } else if (movedThere) {
    // Spostata su Google in un altro elenco o sotto un'altra attività.
    const np = gt.parent ? zByGid.get(gt.parent) : zByList.get(ex.list);
    if (np && np !== t.parent_id) {
      await lease(C);
      await store.batch([{ id: t.id, parent_id: np }]);
      C.down++;
    }
    reorder.add(ex.list + '|' + (gt.parent || ''));
  } else if ((gt.position || '') !== (gg.pos || '')) {
    reorder.add(ex.list + '|' + (gt.parent || ''));
  }
  const cur = S.items.get(t.id) || t;
  await merge(C, cur, gt, gg, ex.list === lg || movedHere ? lg : ex.list, base);
}

const mergeDue = (t, date) => {
  if (!date) return null;
  const cur = t.d.due;
  return { date, time: cur && cur.date ? cur.time || null : null };
};
function changedHere(t, gg) {
  return hash(t.d.title || '') !== gg.tz || hash(zNotes(t)) !== gg.nz || !!t.completed !== gg.c || zDue(t) !== gg.u;
}

/** Confronto a tre vie dei contenuti (titolo, note, completata, data). */
async function merge(C, t, gt, gg, lg, base) {
  const newerHere = new Date(t.updated_at || 0) > new Date(gt.updated || 0);
  const zt = t.d.title || '', gtT = gt.title || '';
  const zn = zNotes(t), gn = gt.notes || '';
  const fields = {};
  const push = {}, pull = {};
  // titolo
  {
    const lc = hash(zt) !== gg.tz, rc = hash(gtT) !== gg.tg;
    if (lc && (!rc || newerHere)) { if (gTitle(t) !== gtT) push.title = gTitle(t); } else if (rc && zt !== gtT) pull.title = gtT;
  }
  // note: se cambiano da entrambe le parti si tengono tutte e due
  {
    const lc = hash(zn) !== gg.nz, rc = hash(gn) !== gg.ng;
    if (lc && rc && zn !== gn.trim() && zn && gn.trim()) {
      const both = newerHere ? `${zn}\n\n---\n*Versione da Google Tasks:*\n\n${gn}` : `${gn}\n\n---\n*Versione da ZNoteKeeper:*\n\n${zn}`;
      pull.notes = both; push.notes = clip(both.trim(), NOTES_MAX, '\n\n… (continua in ZNoteKeeper)');
    } else if (lc && (!rc || zn)) { if (gNotesOf(t) !== gn) push.notes = gNotesOf(t); } else if (rc && zn !== gn.trim()) pull.notes = gn;
  }
  // completata
  {
    const zc = !!t.completed, gc = gDone(gt);
    const lc = zc !== gg.c, rc = gc !== gg.c;
    if (zc !== gc) { if (lc && (!rc || newerHere)) push.status = zc ? 'completed' : 'needsAction'; else pull.completed = gc; }
  }
  // data (Google conserva solo il giorno; l'ora resta qui)
  {
    const zd = zDue(t), gd = gDue(gt);
    const lc = zd !== gg.u, rc = gd !== gg.u;
    if (zd !== gd) { if (lc && (!rc || newerHere)) push.due = zd ? zd + 'T00:00:00.000Z' : null; else pull.due = gd; }
  }
  Object.assign(fields, push);
  let ngt = gt;
  if (Object.keys(push).length) {
    await lease(C);
    if (push.status === 'needsAction') push.completed = null;
    ngt = await g('PATCH', `lists/${enc(lg)}/tasks/${enc(gt.id)}`, push);
    C.up++;
  }
  const d = { ...t.d };
  const patch = {};
  if ('title' in pull) d.title = pull.title;
  if ('notes' in pull) d.notes = pull.notes;
  if ('due' in pull) { d.due = mergeDue(t, pull.due); Object.assign(patch, plainDue(d.due)); }
  if ('completed' in pull) patch.completed = pull.completed;
  const nb = base(ngt, { title: d.title || '', notes: String(d.notes || '').trim(), sort: t.sort });
  nb.l = lg;
  const pulled = Object.keys(pull).length > 0;
  if (pulled || JSON.stringify(nb) !== JSON.stringify(t.d.g)) {
    await lease(C);
    d.g = nb;
    zw(C, store.save(t.id, { d, ...patch }));
    if (pulled) C.down++;
    if (pull.completed && !t.completed) { const nt = { ...t, d }; spawnRepeat(nt); }
  }
}
