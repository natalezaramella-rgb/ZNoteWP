// CRM › Giro: il percorso di una giornata con gli appuntamenti a orario fisso e le tappe libere (clienti da visitare).
// Con la chiave Google Maps (impostata dall'amministratore): posizione dei clienti (Geocoding), tempi reali di guida
// (Routes › matrice) e ordine migliore calcolato qui nel browser rispettando gli orari fissi; mappa (Maps Static).
// Gli indirizzi vanno a Google direttamente dal browser; senza chiave l'agente ordina a mano e apre Google Maps.
import { ic } from './icons.js';
import { $, esc, toast, confirmDialog } from './ui.js';
import * as store from './store.js';
import * as people from './people.js';
import { ro, go, crmInfo, addrOf, norm, fmtN } from './crm-core.js';
import { appts, toVisit, todayIso, fdate, editAppt, extraToday } from './crm-sales.js';

const key = () => (crmInfo() && crmInfo().maps) || '';
const prefs = () => ({ home: '', start: '08:30', dur: 45, back: true, ...(store.settings().crmTrip || {}) });
const setPrefs = patch => store.update('settings', d => { d.crmTrip = { ...prefs(), ...(d.crmTrip || {}), ...patch }; });
const hm = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.round(m) % 60).padStart(2, '0')}`;
const mins = s => { const [h, m] = String(s || '').split(':').map(Number); return isFinite(h) ? h * 60 + (m || 0) : null; };
const G = { date: null, free: [], order: null, res: null, busy: false, msg: '' };

// ---------- Google ----------
async function geocode(addr) {
  const r = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?region=it&language=it&address=${encodeURIComponent(addr)}&key=${encodeURIComponent(key())}`, { referrerPolicy: 'strict-origin-when-cross-origin' });
  const j = await r.json();
  if (j.status === 'OK' && j.results[0]) { const l = j.results[0].geometry.location; return { lat: l.lat, lng: l.lng }; }
  if (j.status === 'ZERO_RESULTS') return null;
  throw new Error('Google Geocoding: ' + (j.error_message || j.status));
}
/** Posizione di un'azienda: la calcola una volta e la conserva (cifrata) nella scheda. */
async function coPos(c) {
  const a = addrOf(c.d);
  if (!a) return null;
  if (c.d.lat && c.d.geo === a) return { lat: c.d.lat, lng: c.d.lng };
  const p = await geocode(a);
  if (p) await store.update(c.id, d => { d.lat = p.lat; d.lng = p.lng; d.geo = a; });
  return p;
}
async function homePos() {
  const p = prefs();
  if (!p.home) return null;
  if (p.hlat && p.hgeo === p.home) return { lat: p.hlat, lng: p.hlng };
  const x = await geocode(p.home);
  if (x) await setPrefs({ hlat: x.lat, hlng: x.lng, hgeo: p.home });
  return x;
}
async function matrix(pts) {
  const wp = pts.map(p => ({ waypoint: { location: { latLng: { latitude: p.lat, longitude: p.lng } } } }));
  const r = await fetch('https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix', {
    method: 'POST', referrerPolicy: 'strict-origin-when-cross-origin',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key(), 'X-Goog-FieldMask': 'originIndex,destinationIndex,duration,distanceMeters,condition' },
    body: JSON.stringify({ origins: wp, destinations: wp, travelMode: 'DRIVE', routingPreference: 'TRAFFIC_UNAWARE' }),
  });
  const j = await r.json();
  if (!Array.isArray(j)) throw new Error('Google Routes: ' + ((j.error && j.error.message) || r.status));
  const n = pts.length;
  const T = [...Array(n)].map(() => Array(n).fill(0)), D = [...Array(n)].map(() => Array(n).fill(0));
  for (const e of j) {
    if (e.condition && e.condition !== 'ROUTE_EXISTS') { T[e.originIndex][e.destinationIndex] = 1e5; continue; }
    T[e.originIndex][e.destinationIndex] = parseInt(e.duration || '0', 10) / 60;
    D[e.originIndex][e.destinationIndex] = (e.distanceMeters || 0) / 1000;
  }
  return { T, D };
}
/** Riserva: distanza in linea d'aria × 1,3 a 60 km/h. */
function crowMatrix(pts) {
  const R = 6371, rad = x => x * Math.PI / 180;
  const D = pts.map(a => pts.map(b => { const dl = rad(b.lat - a.lat), dg = rad(b.lng - a.lng); const h = Math.sin(dl / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dg / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)) * 1.3; }));
  return { T: D.map(r => r.map(x => x)), D };
}

// ---------- ordine migliore ----------
/** Simula un ordine: guida, attese e ritardi sugli orari fissi. idx 0 = partenza. */
export function simulate(order, stops, M, start, back) {
  let t = start, at = 0, drive = 0, km = 0, late = 0, wait = 0;
  const eta = [];
  for (const i of order) {
    const s = stops[i - 1];
    t += M.T[at][i]; drive += M.T[at][i]; km += M.D[at][i];
    if (s.fixed !== null) { if (t < s.fixed) { wait += s.fixed - t; t = s.fixed; } else late += t - s.fixed; }
    eta[i] = t;
    t += s.dur; at = i;
  }
  if (back && order.length) { t += M.T[at][0]; drive += M.T[at][0]; km += M.D[at][0]; }
  return { eta, drive, km, late, wait, end: t, cost: drive + late * 6 + wait * 0.05 };
}
function* perms(a) { if (a.length <= 1) { yield a.slice(); return; } for (let i = 0; i < a.length; i++) { const r = a.slice(0, i).concat(a.slice(i + 1)); for (const p of perms(r)) yield [a[i], ...p]; } }
export function bestOrder(stops, M, start, back) {
  const idx = stops.map((_, i) => i + 1);
  const fixedOrder = idx.filter(i => stops[i - 1].fixed !== null).sort((a, b) => stops[a - 1].fixed - stops[b - 1].fixed);
  const okFixed = o => { let k = 0; for (const i of o) if (stops[i - 1].fixed !== null) { if (i !== fixedOrder[k]) return false; k++; } return true; };
  let best = null;
  if (idx.length <= 8) {
    for (const o of perms(idx)) { if (!okFixed(o)) continue; const r = simulate(o, stops, M, start, back); if (!best || r.cost < best.r.cost) best = { o, r }; }
    return best;
  }
  // Molte tappe: inserimento al posto più economico, poi miglioramenti a coppie (2-opt) che rispettano gli orari.
  let o = fixedOrder.slice();
  for (const i of idx.filter(i => stops[i - 1].fixed === null)) {
    let bo = null;
    for (let k = 0; k <= o.length; k++) { const c = [...o.slice(0, k), i, ...o.slice(k)]; const r = simulate(c, stops, M, start, back); if (!bo || r.cost < bo.r.cost) bo = { o: c, r }; }
    o = bo.o;
  }
  best = { o, r: simulate(o, stops, M, start, back) };
  for (let improved = true, n = 0; improved && n < 50; n++) {
    improved = false;
    for (let a = 0; a < o.length - 1; a++) for (let b = a + 1; b < o.length; b++) {
      const c = [...o.slice(0, a), ...o.slice(a, b + 1).reverse(), ...o.slice(b + 1)];
      if (!okFixed(c)) continue;
      const r = simulate(c, stops, M, start, back);
      if (r.cost < best.r.cost - 0.01) { best = { o: c, r }; o = c; improved = true; }
    }
  }
  return best;
}

// ---------- tappe della giornata ----------
function stopsOf() {
  const P = prefs();
  const fixed = appts().filter(a => a.d.date === G.date && a.d.st === 'plan' && (a.d.addr || a.d.co)).map(a => {
    const c = a.d.co ? store.get(a.d.co) : null;
    return { key: 'a:' + a.id, appt: a, co: c, name: c ? c.d.name : a.d.title, addr: a.d.addr || (c ? addrOf(c.d) : ''), fixed: mins(a.d.time), dur: +a.d.dur || P.dur, what: a.d.title || '' };
  });
  const free = G.free.map(id => store.get(id)).filter(c => c && store.alive(c) && !fixed.some(f => f.co && f.co.id === c.id)).map(c => ({ key: 'c:' + c.id, co: c, name: c.d.name, addr: addrOf(c.d), fixed: null, dur: P.dur, what: 'Tappa libera' }));
  return [...fixed, ...free];
}
function ordered(stops) {
  if (!G.order) return stops.slice().sort((a, b) => (a.fixed ?? 1e9) - (b.fixed ?? 1e9));
  const m = new Map(stops.map(s => [s.key, s]));
  const out = G.order.map(k => m.get(k)).filter(Boolean);
  for (const s of stops) if (!out.includes(s)) out.push(s);
  return out;
}
const mapsDirUrl = (list, P) => {
  const pts = list.map(s => s.addr).filter(Boolean);
  if (!pts.length) return '';
  const origin = P.home || pts[0];
  const dest = P.back && P.home ? P.home : pts[pts.length - 1];
  const way = (P.home ? pts : pts.slice(1)).slice(0, P.back && P.home ? 9 : -1 >>> 0).filter(x => x !== dest || !P.back);
  return `https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(dest)}${way.length ? '&waypoints=' + encodeURIComponent(way.slice(0, 9).join('|')) : ''}`;
};
function staticMap(list, P) {
  if (!key()) return '';
  const pts = list.filter(s => s.pos);
  if (!pts.length) return '';
  const mk = pts.map((s, i) => `&markers=${encodeURIComponent(`color:${s.fixed !== null ? 'red' : 'orange'}|label:${i + 1 < 10 ? i + 1 : String.fromCharCode(55 + i + 1)}|${s.pos.lat.toFixed(5)},${s.pos.lng.toFixed(5)}`)}`).join('');
  const hp = G.res && G.res.home;
  const path = [...(hp ? [hp] : []), ...pts.map(s => s.pos), ...(hp && P.back ? [hp] : [])].map(p => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join('|');
  return `https://maps.googleapis.com/maps/api/staticmap?size=640x420&scale=2&language=it${hp ? `&markers=${encodeURIComponent(`color:green|label:P|${hp.lat.toFixed(5)},${hp.lng.toFixed(5)}`)}` : ''}${mk}&path=${encodeURIComponent('color:0x136F5ECC|weight:4|' + path)}&key=${encodeURIComponent(key())}`;
}

async function compute() {
  if (G.busy) return;
  const P = prefs();
  const stops = stopsOf();
  if (!stops.length) { toast('Nessuna tappa: aggiungi clienti o appuntamenti per questa data.'); return; }
  if (!key()) { toast('Per calcolare il giro serve la chiave Google Maps (la imposta l\'amministratore).'); return; }
  G.busy = true; G.msg = 'Cerco le posizioni…'; draw();
  try {
    const home = await homePos();
    const miss = [];
    for (const s of stops) {
      s.pos = s.appt && s.appt.d.addr && (!s.co || s.appt.d.addr !== addrOf(s.co.d)) ? (s.appt.d.lat && s.appt.d.geo === s.appt.d.addr ? { lat: s.appt.d.lat, lng: s.appt.d.lng } : await geocode(s.appt.d.addr).then(async p => { if (p) await store.update(s.appt.id, d => { d.lat = p.lat; d.lng = p.lng; d.geo = d.addr; }); return p; }))
        : s.co ? await coPos(s.co) : null;
      if (!s.pos) miss.push(s.name);
    }
    const ok = stops.filter(s => s.pos);
    if (!ok.length) throw new Error('Nessun indirizzo trovato: controlla gli indirizzi dei clienti.');
    const first = home || ok[0].pos;
    G.msg = 'Calcolo i tempi di guida…'; draw();
    let M, real = true;
    try { M = await matrix([first, ...ok.map(s => s.pos)]); } catch (e) { console.warn(e); M = crowMatrix([first, ...ok.map(s => s.pos)]); real = false; }
    const startMin = mins(P.start) ?? 510;
    const b = bestOrder(ok, M, startMin, P.back && !!home);
    G.order = [...b.o.map(i => ok[i - 1].key), ...stops.filter(s => !s.pos).map(s => s.key)];
    G.res = { r: b.r, eta: Object.fromEntries(b.o.map(i => [ok[i - 1].key, b.r.eta[i]])), pos: Object.fromEntries(ok.map(s => [s.key, s.pos])), home, real, miss };
    G.msg = '';
  } catch (e) { G.msg = ''; toast(e.message || String(e)); }
  G.busy = false; draw();
}

async function fixInAgenda() {
  if (ro() || !G.res) return;
  const st = ordered(stopsOf()).filter(s => s.fixed === null && G.res.eta[s.key] !== undefined);
  if (!st.length) { toast('Non ci sono tappe libere da fissare.'); return; }
  if (!await confirmDialog('Fissare le tappe in agenda?', `${st.length} appuntamenti il ${fdate(G.date)}, agli orari stimati del giro.`, { ok: 'Fissa' })) return;
  for (const s of st) store.create('appt', null, { co: s.co.id, ct: '', title: 'Visita', type: 'visita', date: G.date, time: hm(G.res.eta[s.key]), dur: s.dur, addr: s.addr, st: 'plan', outcome: '', next: '', nextDate: '', opp: '' }, { sort: 0 });
  G.free = []; toast('Tappe fissate in agenda.');
}

// ---------- pagina ----------
let pageEl = null;
const draw = () => { if (pageEl) { pageEl._sig = null; renderTrip(pageEl); } };
export function renderTrip(el) {
  pageEl = el;
  if (!G.date) G.date = todayIso();
  if (!el._bound) bind(el);
  const P = prefs();
  const stops = stopsOf();
  const list = ordered(stops);
  if (G.res) list.forEach(s => { s.pos = G.res.pos[s.key]; });
  const sugg = toVisit().filter(x => !G.free.includes(x.c.id) && !stops.some(s => s.co && s.co.id === x.c.id)).slice(0, 8);
  const sig = JSON.stringify([G, P, list.map(s => s.key + s.addr + s.fixed), sugg.map(x => x.c.id), !!key()]);
  if (el._sig === sig) return; el._sig = sig;
  const r = G.res && G.res.r;
  const map = G.res ? staticMap(list, P) : '';
  const url = mapsDirUrl(list, P);
  el.innerHTML = `<div class="scroll"><div class="cpagein">
    <h2>${ic('route')}Giro <input type="date" class="ysel" data-g="date" value="${esc(G.date)}"><span class="sp"></span>
      ${key() ? `<button class="btn primary small" data-a="calc"${G.busy ? ' disabled' : ''}>${G.busy ? esc(G.msg || 'Calcolo…') : 'Calcola il giro migliore'}</button>` : ''}
      ${url ? `<a class="btn ghost small" href="${esc(url)}" target="_blank" rel="noopener">${ic('map', 'sm')}Apri in Google Maps</a>` : ''}</h2>
    ${key() ? '' : '<div class="ccard cwarn">Senza la chiave Google Maps il giro non si calcola da solo: ordina le tappe con le frecce e aprilo in Google Maps. L\'amministratore può aggiungere la chiave in Utenti › ZNoteKeeper › CRM.</div>'}
    <div class="ccard ctripset"><label class="cfield"><span>Partenza</span><input class="field-in" data-g="home" value="${esc(P.home)}" placeholder="Indirizzo di casa o dell'ufficio"></label>
      <label class="cfield"><span>Ora di partenza</span><input class="field-in" type="time" data-g="start" value="${esc(P.start)}"></label>
      <label class="cfield"><span>Durata visita (min)</span><input class="field-in" type="number" min="5" step="5" data-g="dur" value="${esc(P.dur)}"></label>
      <label class="cfield"><span>Ritorno</span><label class="check-line"><input type="checkbox" data-g="back"${P.back ? ' checked' : ''}> torna alla partenza</label></label></div>
    ${r ? `<div class="ckpis"><div class="ckpi"><small>Guida</small><b>${Math.floor(r.drive / 60)} h ${String(Math.round(r.drive % 60)).padStart(2, '0')}</b><span>${G.res.real ? 'tempi di Google' : 'stima in linea d\'aria'}</span></div>
      <div class="ckpi"><small>Chilometri</small><b>${fmtN(r.km, 0)} km</b></div>
      <div class="ckpi"><small>Fine giro</small><b>${hm(r.end)}</b><span>${r.late > 1 ? `<b class="late">ritardo ${Math.round(r.late)} min sugli orari</b>` : 'orari fissi rispettati'}</span></div></div>` : ''}
    ${G.res && G.res.miss.length ? `<p class="cdup">Indirizzo non trovato: ${esc(G.res.miss.join(', '))}. Completa l'indirizzo nella scheda dell'azienda.</p>` : ''}
    <div class="cgrid2"><div>
      <div class="ccard"><h3>Tappe <span class="muted">${list.length}</span></h3>
        ${list.length ? `<ol class="ctrip">${list.map((s, i) => `<li class="${s.fixed !== null ? 'fix' : ''}"><span class="cnum2">${i + 1}</span>
          <span class="cmid"><b>${esc(s.name || '—')}</b><small>${esc([s.fixed !== null ? 'alle ' + hm(s.fixed) + ' · fissato' : 'tappa libera', G.res && G.res.eta[s.key] !== undefined ? 'arrivo ' + hm(G.res.eta[s.key]) : '', s.addr || 'senza indirizzo'].filter(Boolean).join(' · '))}</small></span>
          <span class="ctripb">${i ? `<button class="ib" data-mv="${s.key}" data-d="-1" aria-label="Su">${ic('up')}</button>` : ''}${i < list.length - 1 ? `<button class="ib" data-mv="${s.key}" data-d="1" aria-label="Giù">${ic('down')}</button>` : ''}
          ${s.fixed === null ? `<button class="ib" data-rmf="${s.co.id}" aria-label="Togli">${ic('close')}</button>` : `<button class="ib" data-ap="${s.appt.id}" aria-label="Apri appuntamento">${ic('cal')}</button>`}</span></li>`).join('')}</ol>`
        : '<p class="muted">Nessun appuntamento con orario per questa data. Aggiungi tappe libere qui sotto.</p>'}
        <div class="ctools" style="margin-top:8px"><label class="tfind">${ic('plus', 'sm')}<input data-addc list="trCos" placeholder="Aggiungi un cliente al giro" autocomplete="off"></label>
          <datalist id="trCos">${people.companies().map(c => `<option value="${esc(c.d.name)}">`).join('')}</datalist>
          ${G.res && list.some(s => s.fixed === null) && !ro() ? '<button class="btn ghost small" data-a="fix">Fissa le tappe in agenda</button>' : ''}</div></div>
      ${sugg.length ? `<div class="ccard"><h3>Clienti da visitare</h3>${sugg.map(x => `<div class="crow"><span class="cmid"><b>${esc(x.c.d.name)}</b><small>${esc([x.c.d.city, x.lv ? 'ultima visita ' + fdate(x.lv) : 'mai visitata'].filter(Boolean).join(' · '))}</small></span><button class="btn ghost small" data-addf="${x.c.id}">${ic('plus', 'sm')}Al giro</button></div>`).join('')}</div>` : ''}
    </div><div>${map ? `<div class="ccard cmapbox"><img src="${esc(map)}" alt="Mappa del giro" loading="lazy" referrerpolicy="strict-origin-when-cross-origin"></div>` : ''}</div></div>
  </div></div>`;
}

function bind(el) {
  el._bound = true;
  el.addEventListener('change', async e => {
    const t = e.target, g = t.dataset.g;
    if (g === 'date') { G.date = t.value || todayIso(); G.order = null; G.res = null; return draw(); }
    if (g) { await setPrefs({ [g]: g === 'back' ? t.checked : g === 'dur' ? Math.max(5, +t.value || 45) : t.value.trim() }); G.res = null; return draw(); }
    if (t.dataset.addc !== undefined && t.value.trim()) {
      const c = people.findCompany(t.value); t.value = '';
      if (!c) { toast('Cliente non trovato in rubrica.'); return; }
      if (!G.free.includes(c.id)) G.free.push(c.id);
      G.res = null; draw();
    }
  });
  el.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.a === 'calc') return compute();
    if (b.dataset.a === 'fix') return fixInAgenda();
    if (b.dataset.addf) { G.free.push(b.dataset.addf); G.res = null; return draw(); }
    if (b.dataset.rmf) { G.free = G.free.filter(x => x !== b.dataset.rmf); if (G.order) G.order = G.order.filter(k => k !== 'c:' + b.dataset.rmf); G.res = null; return draw(); }
    if (b.dataset.ap) return editAppt(b.dataset.ap);
    if (b.dataset.mv) {
      const keys = ordered(stopsOf()).map(s => s.key);
      const i = keys.indexOf(b.dataset.mv), j = i + +b.dataset.d;
      if (i < 0 || j < 0 || j >= keys.length) return;
      [keys[i], keys[j]] = [keys[j], keys[i]];
      G.order = keys; G.res = null; draw();
    }
  });
}

extraToday.push({
  sig: () => G.free.length,
  today: () => `<button class="crow" data-go="giro"><span class="ctime">${ic('route', 'sm')}</span><span class="cmid"><b>Prepara il giro di oggi</b><small>${key() ? 'ordine migliore rispettando gli orari fissi' : 'tappe in ordine e navigazione con Google Maps'}</small></span></button>`,
});
export const _t = { G, norm };
