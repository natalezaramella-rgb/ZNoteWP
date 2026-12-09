// CRM › calendario esterno: Google Calendar o Microsoft 365 (Outlook), a scelta dell'agente.
//
// Come Google Tasks, la sincronizzazione avviene qui nel browser mentre l'app è aperta e sbloccata;
// il sito fa solo da ponte per i token. Il token di rinnovo resta cifrato tra i dati dell'utente
// (elemento 'crmcal'), con la mappa appuntamento → evento:
//   map[apptId] = { id, h, s }   id evento esterno, impronta di ciò che è stato inviato, inizio all'ultima sincronizzazione
//                 { gone: 1 }    evento eliminato sul calendario esterno: non lo si ricrea
// Regole: un appuntamento nuovo o modificato qui va sul calendario; un evento spostato sul calendario
// sposta l'appuntamento qui (data, ora, durata); appuntamento annullato o eliminato qui = evento eliminato.
// Gli altri impegni del calendario compaiono nell'Agenda come «occupato» (solo in memoria, non salvati).
import { api, CFG } from './api.js';
import * as store from './store.js';
import { S } from './store.js';
import { toast, confirmDialog, esc } from './ui.js';
import { app } from './ctx.js';
import { ic } from './icons.js';
import { crmInfo } from './crm-core.js';
import { appts, todayIso, TYPES, agendaHooks } from './crm-sales.js';

const ID = 'crmcal';
const G_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const MS_SCOPE = 'offline_access openid Calendars.ReadWrite';
const GCAL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const GRAPH = 'https://graph.microsoft.com/v1.0/me/';
const EVERY = 3 * 60000;
const NAMES = { g: 'Google Calendar', m: 'Microsoft 365' };
const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Rome'; } catch (e) { return 'Europe/Rome'; } })();

export const providers = () => { const c = (crmInfo() && crmInfo().cal) || {}; return { g: !!c.google, m: !!c.ms }; };
export const state = () => { const it = store.get(ID); return (it && store.alive(it) && it.d) || null; };
export const connected = () => { const s = state(); return !!(s && s.rt && s.prov); };
export const info = { running: false, last: null, err: null };
export const BUSY = new Map(); // data → [{ t, time, end, all }]

// ---------- token ----------
let tok = null;
async function accessToken(force = false) {
  if (!force && tok && tok.exp > Date.now() + 60000) return tok.v;
  const s = state();
  if (!s || !s.rt) throw new Error('Calendario non collegato.');
  try {
    const r = await api('POST', s.prov === 'm' ? 'cal/ms/token' : 'gtasks/token', { grant: 'refresh', refresh_token: s.rt }, { quiet: true });
    tok = { v: r.access_token, exp: Date.now() + (r.expires_in || 3600) * 1000 };
    if (r.refresh_token && r.refresh_token !== s.rt) await store.update(ID, d => { d.rt = r.refresh_token; });
    return tok.v;
  } catch (e) {
    if (e.code === 'znk_gtasks_revoked' || e.code === 'znk_cal_revoked') { await store.update(ID, d => { d.rt = null; d.broken = true; }); tok = null; }
    throw e;
  }
}
export function forget() { tok = null; info.last = null; info.err = null; BUSY.clear(); }

async function call(method, url, body, extra = {}, retry = true) {
  const t = await accessToken();
  const r = await fetch(url, { method, headers: { Authorization: 'Bearer ' + t, ...(body ? { 'Content-Type': 'application/json' } : {}), ...extra }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401 && retry) { await accessToken(true); return call(method, url, body, extra, false); }
  if (r.status === 404 || r.status === 410) return { _gone: true };
  if (!r.ok) { let m = ''; try { const j = await r.json(); m = (j.error && (j.error.message || j.error.code)) || ''; } catch (e) { /* */ } throw new Error(`${NAMES[state().prov]}: ${m || r.status}`); }
  return r.status === 204 ? {} : r.json().catch(() => ({}));
}

// ---------- collegamento (OAuth con PKCE) ----------
const b64u = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export function connect(prov) {
  const c = (crmInfo() && crmInfo().cal) || {};
  if (prov === 'g' ? !c.google : !c.ms) { toast(NAMES[prov] + ' non è configurato sul sito.'); return; }
  const w = window.open('about:blank', 'znk-google', 'width=520,height=680');
  const verifier = b64u(crypto.getRandomValues(new Uint8Array(48)));
  const st = 'c' + b64u(crypto.getRandomValues(new Uint8Array(18)));
  try { localStorage.setItem('znk-calpkce', JSON.stringify({ st, verifier, prov, at: Date.now() })); } catch (e) { /* */ }
  crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)).then(h => {
    const cc = b64u(new Uint8Array(h));
    const url = prov === 'g'
      ? 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: c.google, redirect_uri: CFG.google, response_type: 'code', scope: G_SCOPE, access_type: 'offline', prompt: 'consent', state: st, code_challenge: cc, code_challenge_method: 'S256' })
      : `https://login.microsoftonline.com/${encodeURIComponent(c.ms.tenant)}/oauth2/v2.0/authorize?` + new URLSearchParams({ client_id: c.ms.id, redirect_uri: CFG.microsoft, response_type: 'code', response_mode: 'query', scope: MS_SCOPE, prompt: 'select_account', state: st, code_challenge: cc, code_challenge_method: 'S256' });
    if (w && !w.closed) w.location.href = url; else location.href = url;
  });
}
let finishing = false;
export async function finishConnect(msg) {
  if (finishing || !S.space || app.readonly) return;
  let pk = null;
  try { pk = JSON.parse(localStorage.getItem('znk-calpkce') || 'null'); } catch (e) { /* */ }
  if (!msg) { try { msg = JSON.parse(localStorage.getItem('znk-gcb') || 'null'); } catch (e) { /* */ } }
  if (!msg || !pk || msg.state !== pk.st) return;
  try { localStorage.removeItem('znk-gcb'); localStorage.removeItem('znk-calpkce'); } catch (e) { /* */ }
  if (msg.error || !msg.code) { toast('Collegamento del calendario annullato.'); return; }
  if (Date.now() - pk.at > 15 * 60000) { toast('Il collegamento è scaduto: riprova.'); return; }
  finishing = true;
  try {
    const r = await api('POST', pk.prov === 'm' ? 'cal/ms/token' : 'gtasks/token', { grant: 'code', code: msg.code, verifier: pk.verifier });
    if (!r.refresh_token) throw new Error('Non è stato concesso l\'accesso permanente: riprova il collegamento.');
    if (pk.prov === 'g' && r.scope && !r.scope.includes(G_SCOPE)) throw new Error('Serve il permesso sul calendario: riprova e lascia la casella spuntata.');
    tok = { v: r.access_token, exp: Date.now() + (r.expires_in || 3600) * 1000 };
    await store.save(ID, { kind: 'settings', parent_id: null, sort: 0, d: { prov: pk.prov, rt: r.refresh_token, at: new Date().toISOString(), map: {}, broken: false } });
    toast(NAMES[pk.prov] + ' collegato: sincronizzo gli appuntamenti…');
    syncNow().catch(() => {});
  } catch (e) { toast(e.message); } finally { finishing = false; }
}
try { const bc = new BroadcastChannel('znk-gtasks'); bc.onmessage = e => { if (e.data && e.data.type === 'znk-gcb') finishConnect(e.data); }; } catch (e) { /* */ }
window.addEventListener('storage', e => { if (e.key === 'znk-gcb' && e.newValue) finishConnect(); });

export async function disconnect() {
  const s = state();
  if (!s) return;
  if (!await confirmDialog('Scollegare il calendario?', `Gli appuntamenti restano qui e gli eventi già creati restano su ${esc(NAMES[s.prov])}.`, { ok: 'Scollega' })) return;
  if (s.prov === 'g' && s.rt) api('POST', 'gtasks/revoke', { token: s.rt }).catch(() => {});
  tok = null; BUSY.clear();
  await store.update(ID, d => { d.rt = null; d.map = {}; d.prov = null; });
}

// ---------- conversione ----------
const pad = n => String(n).padStart(2, '0');
const localStamp = dt => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
const addMin = (date, time, m) => { const [y, mo, d] = date.split('-').map(Number); const [h, mi] = time.split(':').map(Number); return localStamp(new Date(y, mo - 1, d, h, mi + m)); };
const nextDay = date => { const [y, m, d] = date.split('-').map(Number); return localStamp(new Date(y, m - 1, d + 1)).slice(0, 10); };
function hash(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36); }

/** Contenuto dell'evento per un appuntamento. */
export function payload(a) {
  const d = a.d;
  const co = d.co ? store.get(d.co) : null;
  const ct = d.ct ? store.get(d.ct) : null;
  const ty = (TYPES.find(x => x[0] === d.type) || TYPES[0])[1];
  const title = (d.st === 'done' ? '✓ ' : '') + [co && co.d ? co.d.name : '', d.title || ty].filter(Boolean).join(' · ');
  const desc = [ty, ct && ct.d ? 'Persona: ' + ct.d.name : '', d.st === 'done' && d.outcome ? 'Esito: ' + d.outcome : '', d.next ? 'Prossimo passo: ' + d.next : '', 'Da ZNoteKeeper CRM'].filter(Boolean).join('\n');
  const time = d.time || '';
  return { title, desc, loc: d.addr || '', date: d.date, time, dur: +d.dur || 60, start: time ? `${d.date}T${time}` : d.date };
}
function toG(p) {
  const when = p.time ? { start: { dateTime: p.start + ':00', timeZone: TZ }, end: { dateTime: addMin(p.date, p.time, p.dur) + ':00', timeZone: TZ } } : { start: { date: p.date }, end: { date: nextDay(p.date) } };
  return { summary: p.title, description: p.desc, location: p.loc, ...when };
}
function toM(p) {
  const when = p.time ? { isAllDay: false, start: { dateTime: p.start + ':00', timeZone: TZ }, end: { dateTime: addMin(p.date, p.time, p.dur) + ':00', timeZone: TZ } } : { isAllDay: true, start: { dateTime: p.date + 'T00:00:00', timeZone: TZ }, end: { dateTime: nextDay(p.date) + 'T00:00:00', timeZone: TZ } };
  return { subject: p.title, body: { contentType: 'text', content: p.desc }, location: { displayName: p.loc }, ...when };
}
/** Evento esterno → { id, t, start ('AAAA-MM-GG' o 'AAAA-MM-GGTHH:MM'), dur, all }. */
function fromG(e) {
  if (e.start && e.start.date) return { id: e.id, t: e.summary || '', start: e.start.date, all: true, dur: 0 };
  const s = new Date(e.start.dateTime), en = new Date(e.end.dateTime);
  return { id: e.id, t: e.summary || '', start: localStamp(s), dur: Math.round((en - s) / 60000), all: false };
}
function fromM(e) {
  const s = String(e.start.dateTime).slice(0, 16), en = String(e.end.dateTime).slice(0, 16);
  if (e.isAllDay) return { id: e.id, t: e.subject || '', start: s.slice(0, 10), all: true, dur: 0 };
  return { id: e.id, t: e.subject || '', start: s, dur: Math.round((new Date(en) - new Date(s)) / 60000), all: false, free: e.showAs === 'free' };
}

// ---------- calendario esterno ----------
async function listEvents(prov, from, to) {
  const out = [];
  if (prov === 'g') {
    let pt = '';
    do {
      const q = new URLSearchParams({ timeMin: new Date(from + 'T00:00:00').toISOString(), timeMax: new Date(to + 'T00:00:00').toISOString(), singleEvents: 'true', maxResults: '2500', fields: 'items(id,summary,start,end,status,transparency),nextPageToken' });
      if (pt) q.set('pageToken', pt);
      const j = await call('GET', GCAL + '?' + q);
      for (const e of j.items || []) if (e.status !== 'cancelled' && e.start) out.push({ ...fromG(e), free: e.transparency === 'transparent' });
      pt = j.nextPageToken || '';
    } while (pt);
  } else {
    let url = GRAPH + 'calendarView?' + new URLSearchParams({ startDateTime: from + 'T00:00:00', endDateTime: to + 'T00:00:00', $top: '500', $select: 'id,subject,start,end,isAllDay,showAs,isCancelled' });
    while (url) {
      const j = await call('GET', url, null, { Prefer: `outlook.timezone="${TZ}"` });
      for (const e of j.value || []) if (!e.isCancelled) out.push(fromM(e));
      url = j['@odata.nextLink'] || '';
    }
  }
  return out;
}
const put = (prov, p, id) => prov === 'g'
  ? call(id ? 'PATCH' : 'POST', GCAL + (id ? '/' + encodeURIComponent(id) : ''), toG(p))
  : call(id ? 'PATCH' : 'POST', GRAPH + 'events' + (id ? '/' + encodeURIComponent(id) : ''), toM(p), { Prefer: `outlook.timezone="${TZ}"` });
const del = (prov, id) => call('DELETE', (prov === 'g' ? GCAL + '/' : GRAPH + 'events/') + encodeURIComponent(id));

// ---------- sincronizzazione ----------
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return localStamp(new Date(y, m - 1, d + n)).slice(0, 10); };
let lastRun = 0, lastSig = '';
const apptSig = () => appts().map(a => a.id + a.updated_at).join();

export async function syncNow() {
  if (info.running || !connected() || !S.space || S.offline || app.readonly) return;
  info.running = true;
  const s0 = state(), prov = s0.prov;
  const map = { ...(s0.map || {}) };
  const from = addDays(todayIso(), -30), to = addDays(todayIso(), 180);
  const stats = { up: 0, down: 0, del: 0 };
  try {
    const ext = await listEvents(prov, from, to);
    const byId = new Map(ext.map(e => [e.id, e]));
    const mine = new Set();
    const live = new Map(appts().map(a => [a.id, a]));
    // appuntamenti eliminati qui (non più vivi): via anche dal calendario
    for (const [aid, m] of Object.entries(map)) {
      if (live.has(aid)) continue;
      if (m.id) { mine.add(m.id); await del(prov, m.id).catch(() => {}); stats.del++; }
      delete map[aid];
    }
    for (const a of live.values()) {
      const m = map[a.id];
      if (m && m.gone) continue;
      const p = payload(a);
      const h = hash(JSON.stringify(p));
      if (a.d.st === 'cancel') {
        if (m && m.id) { mine.add(m.id); await del(prov, m.id).catch(() => {}); stats.del++; }
        if (m) delete map[a.id];
        continue;
      }
      if (!m) {
        if (a.d.date < addDays(todayIso(), -1) || a.d.date > to) continue; // il passato non si carica
        const r = await put(prov, p);
        if (r && r.id) { map[a.id] = { id: r.id, h, s: p.start }; mine.add(r.id); stats.up++; }
        continue;
      }
      mine.add(m.id);
      const e = byId.get(m.id);
      const inWin = a.d.date >= from && a.d.date < to;
      if (!e) {
        if (!inWin) { if (h !== m.h) { const r = await put(prov, p, m.id); if (r && r._gone) map[a.id] = { gone: 1 }; else { m.h = h; m.s = p.start; stats.up++; } } continue; }
        map[a.id] = { gone: 1 }; continue; // eliminato sul calendario
      }
      if (e.start !== m.s) {
        // spostato sul calendario: vale lo spostamento
        const nd = e.start.slice(0, 10), nt = e.all ? '' : e.start.slice(11, 16);
        await store.update(a.id, d => { d.date = nd; d.time = nt; if (!e.all && e.dur > 0) d.dur = e.dur; });
        const np = payload(store.get(a.id));
        map[a.id] = { id: m.id, h: hash(JSON.stringify(np)), s: np.start };
        stats.down++;
        continue;
      }
      if (h !== m.h) { const r = await put(prov, p, m.id); if (r && r._gone) map[a.id] = { gone: 1 }; else { map[a.id] = { id: m.id, h, s: p.start }; stats.up++; } }
    }
    BUSY.clear();
    for (const e of ext) {
      if (mine.has(e.id) || e.free) continue;
      const k = e.start.slice(0, 10);
      if (!BUSY.has(k)) BUSY.set(k, []);
      BUSY.get(k).push({ t: e.t || 'Occupato', time: e.all ? '' : e.start.slice(11, 16), end: e.all ? '' : addMin(k, e.start.slice(11, 16), e.dur).slice(11, 16), all: e.all });
    }
    for (const L of BUSY.values()) L.sort((x, y) => (x.time || '').localeCompare(y.time || ''));
    await store.update(ID, d => { d.map = map; d.last = new Date().toISOString(); d.broken = false; });
    info.err = null; info.last = Date.now(); info.stats = stats;
  } catch (e) {
    info.err = e.message || String(e);
    await store.update(ID, d => { d.map = map; }).catch(() => {});
    console.warn('CRM calendario', e);
  } finally {
    info.running = false; lastRun = Date.now(); lastSig = apptSig(); store.emit();
  }
}
/** Controllo periodico: subito se gli appuntamenti sono cambiati, altrimenti ogni 3 minuti. */
export function tick() {
  if (!connected() || info.running) return;
  const sig = apptSig();
  if (Date.now() - lastRun > EVERY || (sig !== lastSig && Date.now() - lastRun > 4000)) syncNow().catch(() => {});
}
setInterval(() => { try { tick(); } catch (e) { /* */ } }, 5000);

// ---------- Agenda: intestazione e impegni del calendario ----------
const hhmm = t => t ? new Date(t).toTimeString().slice(0, 5) : '';
agendaHooks.push({
  sig: () => JSON.stringify([connected(), state() && state().prov, info.running, info.last, info.err, [...BUSY.entries()]]),
  head: () => {
    const pv = providers();
    if (!pv.g && !pv.m) return '';
    const s = state();
    if (connected()) return `<div class="ccalbar">${ic('cal', 'sm')}<span>Sincronizzato con <b>${NAMES[s.prov]}</b>${info.err ? ` · <b class="late">${esc(info.err)}</b>` : info.last ? ' · ' + hhmm(info.last) : ''}</span><span class="sp"></span>
      <button class="btn ghost small" data-cal="sync"${info.running ? ' disabled' : ''}>${info.running ? 'Sincronizzo…' : 'Sincronizza ora'}</button><button class="btn ghost small" data-cal="off">Scollega</button></div>`;
    return `<div class="ccalbar">${ic('cal', 'sm')}<span>${s && s.broken ? '<b class="late">Il calendario va ricollegato.</b> ' : ''}Porta gli appuntamenti sul tuo calendario:</span><span class="sp"></span>
      ${pv.g ? '<button class="btn ghost small" data-cal="g">Google Calendar</button>' : ''}${pv.m ? '<button class="btn ghost small" data-cal="m">Microsoft 365</button>' : ''}</div>`;
  },
  day: dd => (BUSY.get(dd) || []).map(b => `<div class="cbusy" title="Impegno sul calendario"><span class="ctime">${esc(b.time || 'giorno')}</span><span>${esc(b.t)}</span></div>`).join(''),
});
document.addEventListener('click', e => {
  const b = e.target.closest('[data-cal]');
  if (!b || !b.closest('.crm')) return;
  const a = b.dataset.cal;
  if (a === 'g' || a === 'm') return connect(a);
  if (a === 'sync') { syncNow().then(() => { if (info.err) toast(info.err); }); store.emit(); return; }
  if (a === 'off') return disconnect();
});
export const _t = { payload, toG, toM, fromG, fromM };
