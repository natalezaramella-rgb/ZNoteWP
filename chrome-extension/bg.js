// ZNoteKeeper Password: il «cervello» dell'estensione.
// Tiene le chiavi di «I miei secrets» (aperte solo dopo lo sblocco, in memoria di sessione), scarica le voci cifrate
// dal sito, le decifra qui e consegna utente e password solo alla pagina del sito a cui appartengono.
import { unb64, aesEnc, aesDec, deriveSecret } from './lib/crypto.js';
import * as K from './lib/share.js';

const te = new TextEncoder();
const td = new TextDecoder();
const LOCAL = chrome.storage.local; // su disco: solo dati cifrati e preferenze
const SESS = chrome.storage.session; // in memoria, sparisce alla chiusura di Chrome: chiavi aperte
const DEF_LOCK = 30; // minuti di inattività prima di richiudere (0 = solo alla chiusura di Chrome)

// ---------- configurazione ----------
async function cfg() { return (await LOCAL.get('cfg')).cfg || null; }
async function prefs() { return { lockMin: DEF_LOCK, never: [], ...((await LOCAL.get('prefs')).prefs || {}) }; }
async function setPrefs(p) { await LOCAL.set({ prefs: { ...(await prefs()), ...p } }); }

function apiUrl(base, path) {
  const [p, q] = path.split('?');
  if (base.includes('?')) return base + p + (q ? '&' + q : '');
  return base + p + (q ? '?' + q : '');
}
class ApiError extends Error { constructor(m, status, code, data) { super(m); this.status = status; this.code = code; this.data = data || {}; } }
async function api(rest, token, method, path, body) {
  let res;
  try {
    res = await fetch(apiUrl(rest, path), {
      method,
      headers: { Accept: 'application/json', 'X-ZNK-Token': token, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'omit',
      cache: 'no-store',
    });
  } catch (e) { throw new ApiError('Nessuna connessione con il sito.', 0, 'offline'); }
  let j = null;
  try { j = await res.json(); } catch (e) { /* vuota */ }
  if (!res.ok) {
    const err = new ApiError((j && j.message) || `Errore del sito (${res.status}).`, res.status, j && j.code, j && j.data);
    if (err.code === 'znk_no_device' || err.code === 'znk_disabled') await forgetPairing();
    throw err;
  }
  return j;
}

// ---------- stato sbloccato ----------
let MEM = null; // { keys, tok, rest, uid } ricostruito dalla sessione quando il service worker si risveglia
let ENT = null; // voci decifrate
let ENTAT = 0;
let STAMP = null;
let LOADING = null;

async function forgetPairing() {
  await LOCAL.remove('cfg');
  await lock();
}
async function lock() {
  MEM = null; ENT = null; ENTAT = 0; STAMP = null;
  await SESS.remove(['open', 'pend']);
  refreshBadges();
}

async function unlocked() {
  const c = await cfg();
  if (!c) return null;
  const s = (await SESS.get('open')).open;
  if (!s) { MEM = null; return null; }
  const p = await prefs();
  if (p.lockMin > 0 && Date.now() - s.at > p.lockMin * 60000) { await lock(); return null; }
  if (Date.now() - s.at > 30000) { s.at = Date.now(); await SESS.set({ open: s }); }
  if (!MEM) {
    const sec = s.sec;
    MEM = {
      rest: c.r, uid: sec.uid, tok: s.tok,
      keys: {
        uid: sec.uid, pub_enc: sec.pub_enc, pub_sig: sec.pub_sig,
        encPriv: await crypto.subtle.importKey('pkcs8', unb64(sec.e), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']),
        sigPriv: await crypto.subtle.importKey('pkcs8', unb64(sec.s), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']),
      },
    };
  }
  return MEM;
}

chrome.alarms.create('znk-lock', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'znk-lock') unlocked().catch(() => {}); });

// ---------- tentativi errati: attesa crescente ----------
async function waitLeft() { const f = (await LOCAL.get('fail')).fail; return f && f.until > Date.now() ? Math.ceil((f.until - Date.now()) / 1000) : 0; }
async function failed() {
  const f = (await LOCAL.get('fail')).fail || { n: 0, until: 0 };
  f.n++;
  if (f.n >= 5) f.until = Date.now() + Math.min(15 * 60, 30 * 2 ** (f.n - 5)) * 1000;
  await LOCAL.set({ fail: f });
}

async function openWith(password, c) {
  const left = await waitLeft();
  if (left) throw new Error(`Troppi tentativi errati: riprova tra ${left} secondi.`);
  const d = await deriveSecret(password, c.kdf.salt, c.kdf.iter);
  let sec;
  let tok;
  try {
    sec = JSON.parse(td.decode(await aesDec(d.kek, c.local, 'znk-ext-keys')));
    tok = c.tok ? td.decode(await aesDec(d.kek, c.tok, 'znk-ext-tok')) : null;
  } catch (e) {
    await failed();
    throw new Error('Password errata.');
  }
  await LOCAL.remove('fail');
  return { sec, tok, kek: d.kek };
}

// ---------- collegamento ----------
function parseCode(code) {
  const s = String(code || '').trim().replace(/\s+/g, '');
  if (!s.startsWith('ZNK1.')) throw new Error('Codice non valido: copialo di nuovo da ZNoteKeeper › Impostazioni.');
  let o;
  const raw = s.slice(5).replace(/-/g, '+').replace(/_/g, '/');
  try { o = JSON.parse(td.decode(unb64(raw + '='.repeat((4 - raw.length % 4) % 4)))); } catch (e) { throw new Error('Codice non valido o incompleto.'); }
  if (!o.r || !o.t || !o.k || !/^https:\/\//i.test(o.r) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(o.r)) throw new Error('Codice non valido.');
  return o;
}

async function pairStart(code) {
  const o = parseCode(code);
  const r = await api(o.r, o.t, 'POST', 'ext/claim', {});
  const k = await crypto.subtle.importKey('raw', unb64(o.k), { name: 'AES-GCM' }, false, ['decrypt']);
  let pack;
  try { pack = JSON.parse(td.decode(await aesDec(k, r.wrapped, 'znk-ext'))); } catch (e) { throw new Error('Il codice non corrisponde: creane uno nuovo.'); }
  const pend = { r: o.r, a: o.a, n: o.n, t: o.t, uid: r.uid, name: r.name, local: pack.local, kdf: pack.kdf, zl: !!pack.zl };
  await SESS.set({ pairing: pend });
  return { site: o.n || new URL(o.r).host, name: r.name, zl: pend.zl };
}

async function pairFinish(password) {
  const p = (await SESS.get('pairing')).pairing;
  if (!p) throw new Error('Collegamento scaduto: incolla di nuovo il codice.');
  const { sec, kek } = await openWith(password, p);
  if (sec.uid !== p.uid) throw new Error('Il pacchetto non è dell\'utente collegato.');
  const tok = await aesEnc(kek, te.encode(p.t), 'znk-ext-tok');
  await LOCAL.set({ cfg: { v: 1, r: p.r, a: p.a, n: p.n, uid: p.uid, name: p.name, kdf: p.kdf, local: p.local, tok, zl: p.zl, at: new Date().toISOString() } });
  await SESS.remove('pairing');
  await SESS.set({ open: { sec, tok: p.t, at: Date.now() } });
  MEM = null;
  await loadEntries(true);
  refreshBadges();
}

async function unpair() {
  const m = await unlocked();
  if (m) { try { await api(m.rest, m.tok, 'DELETE', 'ext'); } catch (e) { /* già scollegata */ } }
  await LOCAL.remove(['cfg', 'fail']);
  await lock();
}

// ---------- voci ----------
const hostOf = u => { try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(u) ? u : 'https://' + u).hostname.toLowerCase().replace(/^www\./, ''); } catch (e) { return ''; } };
/** Stesso sito: stesso nome, oppure un sottodominio dell'indirizzo salvato (accounts.google.com ↔ google.com). */
function sameSite(pageHost, entryHost) {
  if (!pageHost || !entryHost) return false;
  if (pageHost === entryHost) return true;
  if (entryHost.split('.').length >= 2 && pageHost.endsWith('.' + entryHost)) return true;
  if (pageHost.split('.').length >= 2 && entryHost.endsWith('.' + pageHost)) return true;
  return false;
}

async function decryptRow(m, row, people) {
  const out = { id: row.id, row, d: null, key: null, ok: false, canWrite: false };
  try {
    if (row.wkv !== row.kv) return out;
    out.key = await K.unwrap(m.keys, row.wrapped, K.wrapCtx(row.id, m.uid, row.wkv));
    out.d = await K.openEntry(out.key, row.id, row.kv, row.data);
  } catch (e) { out.d = null; return out; }
  const pub = uid => (uid === m.uid ? m.keys.pub_sig : (people.get(uid) || {}).pub_sig);
  const acl = pub(row.owner) ? await K.verifyAcl(pub(row.owner), row.acl) : null;
  const aclOk = acl && acl.id === row.id && acl.owner === row.owner && acl.kv === row.kv;
  const by = row.data.by;
  const byOk = by === row.owner || (aclOk && acl.m && acl.m[by] === 'write');
  const sigOk = !!pub(by) && await K.verifyEntry(pub(by), row.id, row.kv, row.data);
  out.ok = !!(aclOk && byOk && sigOk);
  out.canWrite = out.ok && (row.owner === m.uid || (acl.m && acl.m[m.uid] === 'write' && row.perm === 'write'));
  return out;
}

async function loadEntries(force = false) {
  const m = await unlocked();
  if (!m) return null;
  if (ENT && !force && Date.now() - ENTAT < 60000) return ENT;
  if (LOADING) return LOADING;
  LOADING = (async () => {
    let r;
    try {
      r = await api(m.rest, m.tok, 'GET', 'ext/vault' + (STAMP && ENT ? `?stamp=${STAMP}` : ''));
    } catch (e) {
      if (ENT) return ENT;
      // Offline: l'ultima copia cifrata scaricata in questa sessione.
      const c = (await SESS.get('cache')).cache;
      if (!c) throw e;
      r = c;
    }
    if (r.same) { ENTAT = Date.now(); return ENT; }
    await SESS.set({ cache: r });
    const people = new Map((r.people || []).map(p => [p.id, p]));
    const prev = new Map((ENT || []).map(e => [e.id, e]));
    const list = [];
    for (const row of r.entries || []) {
      if (row.trashed_at) continue;
      const old = prev.get(row.id);
      if (old && old.row.rev === row.rev && old.row.kv === row.kv && old.d) { list.push({ ...old, row }); continue; }
      list.push(await decryptRow(m, row, people));
    }
    ENT = list.filter(e => e.d);
    ENTAT = Date.now();
    STAMP = r.stamp;
    return ENT;
  })().finally(() => { LOADING = null; });
  return LOADING;
}

const pub = e => ({ id: e.id, title: e.d.title || hostOf(e.d.url) || 'Senza titolo', user: e.d.user || '', url: e.d.url || '', host: hostOf(e.d.url), tags: Array.isArray(e.d.tags) ? e.d.tags.map(String) : [], notes: String(e.d.notes || '').slice(0, 2000), ok: e.ok, canWrite: e.canWrite, shared: e.row.owner !== (MEM && MEM.uid) });
const fillable = u => { try { const x = new URL(u); return x.protocol === 'https:' || x.hostname === 'localhost' || x.hostname === '127.0.0.1'; } catch (e) { return false; } };
async function matchesFor(url) {
  const ent = await loadEntries();
  if (!ent) return [];
  let h;
  try { h = new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch (e) { return []; }
  return ent.filter(e => e.ok && sameSite(h, hostOf(e.d.url)));
}

// ---------- password da salvare ----------
const host = url => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch (e) { return ''; } };
async function pendFor(tabId) { const p = (await SESS.get('pend')).pend || {}; return p[tabId] || null; }
async function setPend(tabId, v) {
  const p = (await SESS.get('pend')).pend || {};
  if (v) p[tabId] = v; else delete p[tabId];
  await SESS.set({ pend: p });
}

/** Che cosa proporre per la password catturata: salvare, aggiornare o niente. */
async function decide(pd) {
  if (!pd) return null;
  if (Date.now() - pd.at > 5 * 60000) return null;
  const p = await prefs();
  if (p.never.includes(pd.host)) return null;
  const m = await unlocked();
  if (!m) return { type: 'locked', host: pd.host, user: pd.user };
  const list = await matchesFor(pd.url);
  const same = list.filter(e => (e.d.user || '') === (pd.user || ''));
  if (same.some(e => e.d.pw === pd.pw)) return null;
  const upd = same.find(e => e.canWrite);
  if (upd) return { type: 'update', host: pd.host, user: pd.user, id: upd.id, title: upd.d.title || pd.host };
  if (!pd.user && list.some(e => e.d.pw === pd.pw)) return null;
  return { type: 'new', host: pd.host, user: pd.user };
}

const niceTitle = h => { const parts = h.split('.'); const base = parts.length > 2 ? parts.slice(-2).join('.') : h; return base.charAt(0).toUpperCase() + base.slice(1); };

async function saveCaptured(pd) {
  const m = await unlocked();
  if (!m) throw new Error('ZNoteKeeper è bloccato: sbloccalo prima.');
  const what = await decide(pd);
  if (!what) return { done: 'nothing' };
  if (what.type === 'update') {
    for (let i = 0; i < 2; i++) {
      await loadEntries(i > 0);
      const e = ENT.find(x => x.id === what.id);
      if (!e || !e.canWrite) throw new Error('Voce non modificabile.');
      const old = e.d;
      const hist = [...(old.hist || [])];
      if (old.pw && old.pw !== pd.pw) hist.unshift({ pw: old.pw, user: old.user, at: new Date().toISOString(), by: m.uid });
      const obj = { ...old, pw: pd.pw, hist: hist.slice(0, 20) };
      try {
        await api(m.rest, m.tok, 'PUT', `ext/vault/${encodeURIComponent(e.id)}`, { kv: e.row.kv, base_rev: e.row.rev, data: await K.sealEntry(e.key, m.keys, e.id, e.row.kv, e.row.rev + 1, obj) });
        await loadEntries(true);
        return { done: 'updated', title: old.title };
      } catch (x) { if (x.status !== 409 || i) throw x; }
    }
  }
  const id = crypto.randomUUID();
  const key = K.newEntryKey();
  let origin = pd.url;
  try { origin = new URL(pd.url).origin; } catch (e) { /* */ }
  const d = { title: niceTitle(pd.host), user: pd.user || '', pw: pd.pw, url: origin, notes: '', tags: [], fields: [], hist: [] };
  await api(m.rest, m.tok, 'PUT', `ext/vault/${encodeURIComponent(id)}`, {
    kv: 1,
    data: await K.sealEntry(key, m.keys, id, 1, 1, d),
    wrapped: await K.wrapFor(key, m.keys.pub_enc, K.wrapCtx(id, m.uid, 1)),
    acl: await K.signAcl(m.keys, id, 1, { [m.uid]: 'owner' }),
    folder_id: null,
  });
  await loadEntries(true);
  return { done: 'saved', title: d.title };
}

// ---------- icona: quante voci per la scheda ----------
async function badge(tabId, url) {
  try {
    const m = await unlocked();
    const n = m && url ? (await matchesFor(url)).length : 0;
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#FFD500' });
    await chrome.action.setBadgeText({ tabId, text: n ? String(n) : '' });
  } catch (e) { /* scheda chiusa */ }
}
async function refreshBadges() {
  try { for (const t of await chrome.tabs.query({ active: true })) badge(t.id, t.url); } catch (e) { /* */ }
}
chrome.tabs.onActivated.addListener(({ tabId }) => chrome.tabs.get(tabId).then(t => badge(tabId, t.url)).catch(() => {}));
chrome.tabs.onUpdated.addListener((tabId, info, tab) => { if (info.status === 'complete') badge(tabId, tab.url); });
chrome.tabs.onRemoved.addListener(tabId => { setPend(tabId, null).catch(() => {}); });

// ---------- messaggi ----------
const fromPopup = s => !!s.url && s.url.startsWith(chrome.runtime.getURL(''));

/** Dentro ZNoteKeeper stesso l'estensione tace: lì le password sono quelle dell'app e delle voci in modifica. */
async function isApp(url) {
  const c = await cfg();
  if (!c || !c.a) return false;
  try { const a = new URL(c.a); const u = new URL(url); return u.origin === a.origin && u.pathname.startsWith(a.pathname); } catch (e) { return false; }
}

async function onContent(msg, s) {
  const tabId = s.tab.id;
  const url = s.url || s.tab.url;
  if (await isApp(url)) return msg.t === 'state' ? { paired: true, unlocked: false, app: true, matches: [] } : {};
  switch (msg.t) {
    case 'state': {
      const c = await cfg();
      if (!c) return { paired: false };
      const m = await unlocked();
      const out = { paired: true, unlocked: !!m, matches: [] };
      if (m && fillable(url)) out.matches = (await matchesFor(url)).map(pub);
      if (s.frameId === 0) {
        const pd = await pendFor(tabId);
        if (pd && !pd.shown) {
          const ask = await decide(pd).catch(() => null);
          if (ask && ask.type !== 'locked') { out.ask = ask; pd.shown = true; await setPend(tabId, pd); }
          if (!ask) await setPend(tabId, null);
          if (ask && ask.type === 'locked' && !pd.lockShown) { out.ask = ask; pd.lockShown = true; await setPend(tabId, pd); }
        }
      }
      return out;
    }
    case 'fill': {
      if (!fillable(url)) throw new Error('Su una pagina non protetta (http) ZNoteKeeper non compila le password.');
      const e = (await matchesFor(url)).find(x => x.id === msg.id);
      if (!e) throw new Error('Voce non trovata per questo sito.');
      return { user: e.d.user || '', pw: e.d.pw || '' };
    }
    case 'user': {
      if (msg.user) await setPend('u' + tabId, { host: host(url), user: String(msg.user).slice(0, 300), at: Date.now() });
      return {};
    }
    case 'capture': {
      const h = host(url);
      if (!h || !msg.pw || msg.pw.length > 500) return {};
      let user = String(msg.user || '').slice(0, 300);
      if (!user) { const u = await pendFor('u' + tabId); if (u && u.host === h && Date.now() - u.at < 10 * 60000) user = u.user; }
      await setPend(tabId, { url, host: h, user, pw: String(msg.pw), at: Date.now() });
      return {};
    }
    case 'answer': {
      const pd = await pendFor(tabId);
      if (!pd) return {};
      if (msg.act === 'never') { const p = await prefs(); if (!p.never.includes(pd.host)) await setPrefs({ never: [...p.never, pd.host] }); await setPend(tabId, null); return {}; }
      if (msg.act === 'save') { const r = await saveCaptured(pd); await setPend(tabId, null); badge(tabId, s.tab.url); return r; }
      if (msg.act === 'open') { try { await chrome.action.openPopup(); } catch (e) { return { noPopup: true }; } return {}; }
      await setPend(tabId, null);
      return {};
    }
    default: return {};
  }
}

async function activeTab() { const [t] = await chrome.tabs.query({ active: true, currentWindow: true }); return t || null; }

async function onPopup(msg) {
  switch (msg.t) {
    case 'status': {
      const c = await cfg();
      const pairing = (await SESS.get('pairing')).pairing;
      const p = await prefs();
      if (!c) return { paired: false, pairing: pairing ? { site: pairing.n, name: pairing.name, zl: pairing.zl } : null };
      const m = await unlocked();
      const tab = await activeTab();
      const out = { paired: true, unlocked: !!m, site: c.n || host(c.r), name: c.name, app: c.a, zl: !!c.zl, lockMin: p.lockMin, never: p.never, wait: await waitLeft() };
      if (tab) {
        out.tab = { id: tab.id, host: /^https?:/i.test(tab.url || '') ? host(tab.url) : '', fillable: fillable(tab.url || '') };
        const pd = await pendFor(tab.id);
        if (pd && m) { const ask = await decide(pd).catch(() => null); if (ask) out.ask = ask; }
        else if (pd) out.ask = { type: 'locked', host: pd.host, user: pd.user };
      }
      if (m) {
        try {
          const ent = await loadEntries(!!msg.refresh);
          out.entries = ent.map(pub);
          out.matches = tab && tab.url ? (await matchesFor(tab.url)).map(e => e.id) : [];
        } catch (e) { out.error = e.message; out.entries = []; out.matches = []; }
      }
      return out;
    }
    case 'pairStart': return pairStart(msg.code);
    case 'pairFinish': await pairFinish(msg.password); return {};
    case 'pairCancel': await SESS.remove('pairing'); return {};
    case 'unlock': {
      const c = await cfg();
      if (!c) throw new Error('Estensione non collegata.');
      const { sec, tok } = await openWith(msg.password, c);
      await SESS.set({ open: { sec, tok, at: Date.now() } });
      MEM = null;
      await loadEntries(true).catch(() => {});
      refreshBadges();
      return {};
    }
    case 'lock': await lock(); return {};
    case 'unpair': await unpair(); return {};
    case 'prefs': await setPrefs(msg.prefs); return {};
    case 'reveal': {
      if (!await unlocked()) throw new Error('Bloccato.');
      const e = (await loadEntries()).find(x => x.id === msg.id);
      if (!e) throw new Error('Voce non trovata.');
      return { user: e.d.user || '', pw: e.d.pw || '' };
    }
    case 'fillTab': {
      const tab = await activeTab();
      if (!tab || !fillable(tab.url || '')) throw new Error('Su questa pagina non si può compilare.');
      const e = (await matchesFor(tab.url)).find(x => x.id === msg.id);
      if (!e) throw new Error('Questa voce non è di questo sito: copia utente e password a mano.');
      await chrome.tabs.sendMessage(tab.id, { t: 'doFill', user: e.d.user || '', pw: e.d.pw || '' }, { frameId: 0 });
      return {};
    }
    case 'savePending': {
      const tab = await activeTab();
      const pd = tab && await pendFor(tab.id);
      if (!pd) throw new Error('Niente da salvare.');
      const r = await saveCaptured(pd);
      await setPend(tab.id, null);
      badge(tab.id, tab.url);
      return r;
    }
    case 'dropPending': { const tab = await activeTab(); if (tab) await setPend(tab.id, null); return {}; }
    default: return {};
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !msg || typeof msg.t !== 'string') return false;
  const job = fromPopup(sender) ? onPopup(msg) : sender.tab ? onContent(msg, sender) : Promise.resolve({});
  job.then(r => reply({ ok: true, ...r }), e => reply({ ok: false, error: e && e.message ? e.message : String(e) }));
  return true;
});

chrome.runtime.onStartup.addListener(() => { SESS.remove(['open', 'pend', 'pairing']).catch(() => {}); });
