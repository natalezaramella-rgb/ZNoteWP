// CRM › Importa: aziende e contatti da Excel (.xlsx), CSV, Google Contatti (CSV o vCard) e vCard del telefono.
// Il file si legge sul dispositivo; nel sito arrivano solo dati già cifrati.
import { ic } from './icons.js';
import { $, esc, pickFile, toast } from './ui.js';
import * as store from './store.js';
import * as people from './people.js';
import { readTable } from './sheet.js';
import { uuid } from './crypto.js';
import { ro, go, norm } from './crm-core.js';

// Campi di destinazione. «co.» = azienda, «ct.» = persona.
const TARGETS = [
  ['', '— non importare —'],
  ['co.name', 'Azienda · Ragione sociale'], ['co.code', 'Azienda · Codice cliente'], ['co.piva', 'Azienda · P. IVA / C.F.'],
  ['co.sector', 'Azienda · Settore'], ['co.cat', 'Azienda · Categoria (A, B, C)'], ['co.phone', 'Azienda · Telefono'], ['co.email', 'Azienda · Email'],
  ['co.web', 'Azienda · Sito web'], ['co.addr', 'Azienda · Indirizzo'], ['co.cap', 'Azienda · CAP'], ['co.city', 'Azienda · Città'], ['co.prov', 'Azienda · Provincia'],
  ['co.freq', 'Azienda · Visita ogni (giorni)'], ['co.notes', 'Azienda · Note'], ['co.tags', 'Azienda · Tag'],
  ['ct.name', 'Persona · Nome e cognome'], ['ct.first', 'Persona · Nome'], ['ct.middle', 'Persona · Secondo nome'], ['ct.last', 'Persona · Cognome'], ['ct.role', 'Persona · Ruolo'],
  ['ct.email', 'Persona · Email'], ['ct.phone', 'Persona · Telefono'], ['ct.mobile', 'Persona · Cellulare'], ['ct.notes', 'Persona · Note'], ['ct.tags', 'Persona · Tag'],
];
// Intestazioni riconosciute (in ordine di priorità). Una voce che finisce con * vale come «inizia per».
const GUESS = [
  ['ct.first', ['first name', 'given name', 'nome di battesimo']],
  ['ct.middle', ['middle name', 'additional name']],
  ['ct.last', ['last name', 'family name', 'cognome']],
  ['ct.name', ['nome e cognome', 'nome completo', 'cognome e nome', 'name', 'full name', 'contatto', 'referente', 'persona', 'nominativo']],
  ['ct.role', ['ruolo', 'qualifica', 'mansione', 'organization title', 'organization 1 - title', 'job title', 'title', 'carica', 'funzione']],
  ['co.name', ['ragione sociale', 'azienda', 'societa', 'ditta', 'denominazione', 'cliente', 'company', 'organization name', 'organization 1 - name', 'organizzazione', 'organization']],
  ['co.code', ['codice cliente', 'cod. cliente', 'cod cliente', 'codice', 'id cliente']],
  ['co.piva', ['partita iva', 'p.iva', 'p. iva', 'piva', 'p iva', 'vat', 'codice fiscale', 'c.f.', 'cf']],
  ['co.sector', ['settore', 'settore merceologico', 'attivita', 'industry']],
  ['co.cat', ['categoria', 'classe', 'classe cliente', 'rating']],
  ['co.web', ['sito', 'sito web', 'web', 'website', 'website 1 - value', 'url']],
  ['co.addr', ['indirizzo', 'via', 'address', 'address 1 - street', 'address 1 - formatted', 'sede']],
  ['co.cap', ['cap', 'c.a.p.', 'postal code', 'address 1 - postal code', 'zip', 'codice postale']],
  ['co.city', ['citta', 'comune', 'localita', 'city', 'address 1 - city']],
  ['co.prov', ['provincia', 'prov', 'prov.', 'region', 'address 1 - region', 'pr']],
  ['co.freq', ['frequenza visite', 'frequenza', 'giorni tra le visite']],
  ['@mobile', ['cellulare', 'cell', 'cell.', 'mobile', 'telefono cellulare']],
  ['@email', ['email', 'e-mail', 'mail', 'posta elettronica', 'e-mail 1 - value', 'e-mail address', 'email address', 'pec']],
  ['@phone', ['telefono', 'tel', 'tel.', 'phone', 'phone 1 - value', 'telefono fisso', 'numero']],
  ['@notes', ['note', 'notes', 'annotazioni']],
  ['@tags', ['tag', 'tags', 'labels', 'etichette', 'group membership']],
];
const I = { file: null, sheets: [], si: 0, head: 0, map: [], busy: false, done: null, err: '' };

function guess(headers) {
  const h = headers.map(x => norm(x).replace(/\s+/g, ' '));
  const used = new Set();
  const map = h.map(() => '');
  const personish = h.some(x => x === 'nome' || x === 'nominativo') || h.some(x => GUESS.find(g => g[0] === 'ct.first')[1].includes(x) || GUESS.find(g => g[0] === 'ct.last')[1].includes(x) || GUESS.find(g => g[0] === 'ct.name')[1].includes(x));
  for (const [t, words] of GUESS) {
    for (const w of words) {
      const i = h.findIndex((x, k) => !map[k] && (x === w || (w.length > 3 && x.startsWith(w + ' '))));
      if (i < 0) continue;
      let tt = t;
      if (t.startsWith('@')) tt = (personish ? 'ct.' : 'co.') + t.slice(1);
      if (used.has(tt)) continue;
      map[i] = tt; used.add(tt);
      break;
    }
  }
  // «Nome»: con una colonna Cognome è il nome di battesimo, altrimenti nome e cognome insieme.
  const iN = h.findIndex((x, k) => !map[k] && (x === 'nome' || x === 'nominativo'));
  if (iN >= 0) { const t = used.has('ct.last') ? 'ct.first' : 'ct.name'; if (!used.has(t)) { map[iN] = t; used.add(t); } }
  // Google Contatti: «Name» insieme a nome e cognome separati → meglio usare i separati.
  if (used.has('ct.first') && used.has('ct.name')) map[map.indexOf('ct.name')] = '';
  return map;
}
/** Riga delle intestazioni: la prima (tra le prime 10) piena quasi quanto le righe di dati. */
function headRow(rows) {
  const filled = r => (r || []).filter(x => String(x).trim()).length;
  const max = Math.max(0, ...rows.slice(0, 30).map(filled));
  const i = rows.slice(0, 10).findIndex(r => filled(r) >= Math.max(2, Math.ceil(max * 0.6)));
  return i < 0 ? 0 : i;
}
/** Tag da una colonna (anche le etichette di Google Contatti: «* myContacts ::: Clienti»). */
const labelTags = v => String(v || '').replace(/\*\s*(mycontacts|starred)/gi, '').split(/:::|[,;]/).map(t => t.trim().replace(/^#+/, '').replace(/\s+/g, '-').toLowerCase()).filter(t => t && t !== '*');
const sheet = () => I.sheets[I.si] || { rows: [] };
const headers = () => sheet().rows[I.head] || [];
const dataRows = () => sheet().rows.slice(I.head + 1);

/** Righe → aziende e persone (unite per nome; le persone anche per email). */
function plan() {
  const rows = dataRows();
  const cos = new Map(), cts = new Map();
  const exCo = new Map(people.companies().map(c => [norm(c.d.name), c]));
  const exCt = new Map(people.contacts().map(c => [norm(c.d.name), c]));
  const exMail = new Map(people.contacts().filter(c => c.d.email).map(c => [norm(c.d.email), c]));
  let skipped = 0;
  for (const r of rows) {
    const v = {};
    I.map.forEach((t, i) => { if (t && r[i] !== undefined && String(r[i]).trim()) v[t] = String(r[i]).trim(); });
    const coName = v['co.name'] || '';
    // Riga di sola azienda: email, telefoni e note «della persona» vanno all'azienda.
    if (coName && !v['ct.name'] && !v['ct.first'] && !v['ct.last']) {
      for (const f of ['email', 'phone', 'notes', 'tags']) if (v['ct.' + f] && !v['co.' + f]) { v['co.' + f] = v['ct.' + f]; delete v['ct.' + f]; }
      if (v['ct.mobile'] && !v['co.phone']) { v['co.phone'] = v['ct.mobile']; delete v['ct.mobile']; }
      delete v['ct.email']; delete v['ct.phone']; delete v['ct.mobile']; delete v['ct.notes']; delete v['ct.tags'];
    }
    const ctName = v['ct.name'] || [v['ct.first'], v['ct.middle'], v['ct.last']].filter(Boolean).join(' ');
    if (!coName && !ctName && !v['ct.email']) { skipped++; continue; }
    let coKey = null;
    if (coName) {
      coKey = norm(coName);
      const e = cos.get(coKey) || { d: { name: coName }, ex: exCo.get(coKey) || null };
      for (const [t, x] of Object.entries(v)) if (t.startsWith('co.') && t !== 'co.name') { const f = t.slice(3); if (f === 'tags') e.d.tags = [...new Set([...(e.d.tags || []), ...labelTags(x)])]; else if (f === 'freq') e.d.freq = parseInt(x, 10) || ''; else if (f === 'cat') e.d.cat = /^[abc]$/i.test(x) ? x.toUpperCase() : (/potenz/i.test(x) ? 'P' : ''); else if (!e.d[f]) e.d[f] = x; }
      cos.set(coKey, e);
    }
    if (ctName || v['ct.email']) {
      const name = ctName || v['ct.email'];
      const key = norm(name);
      const ex = exCt.get(key) || (v['ct.email'] && exMail.get(norm(v['ct.email']))) || null;
      const e = cts.get(key) || { d: { name }, ex, links: [] };
      for (const f of ['email', 'phone', 'mobile', 'notes']) if (v['ct.' + f] && !e.d[f]) e.d[f] = v['ct.' + f];
      if (v['ct.tags']) e.d.tags = [...new Set([...(e.d.tags || []), ...labelTags(v['ct.tags'])])];
      if (coKey && !e.links.some(l => l.key === coKey)) e.links.push({ key: coKey, role: v['ct.role'] || '' });
      cts.set(key, e);
    }
  }
  return { cos: [...cos.values()], cts: [...cts.values()], skipped, rows: rows.length };
}

async function run() {
  if (ro() || I.busy) return;
  const p = plan();
  if (!p.cos.length && !p.cts.length) { toast('Niente da importare: scegli almeno la colonna dell\'azienda o del nome.'); return; }
  I.busy = true; I.done = null; draw();
  try {
    const ops = [];
    const coId = new Map();
    let coNew = 0, coUpd = 0, ctNew = 0, ctUpd = 0;
    for (const c of p.cos) {
      if (c.ex) {
        const d = structuredClone(c.ex.d); let ch = false;
        for (const [f, x] of Object.entries(c.d)) { if (f === 'tags') { const t = [...new Set([...(d.tags || []), ...x])]; if (t.length !== (d.tags || []).length) { d.tags = t; ch = true; } } else if ((d[f] === undefined || d[f] === '') && x !== '') { d[f] = x; ch = true; } }
        coId.set(norm(c.d.name), c.ex.id);
        if (ch) { ops.push({ id: c.ex.id, kind: 'company', d }); coUpd++; }
      } else {
        const op = { id: uuid(), kind: 'company', parent_id: null, sort: 0, d: { tags: [], ...c.d } };
        ops.push(op); coNew++;
        coId.set(norm(c.d.name), op.id);
      }
    }
    for (const c of p.cts) {
      const links = c.links.map(l => ({ co: coId.get(l.key), role: l.role })).filter(l => l.co);
      if (c.ex) {
        const d = structuredClone(c.ex.d); let ch = false;
        for (const [f, x] of Object.entries(c.d)) { if (f === 'name') continue; if (f === 'tags') { const t = [...new Set([...(d.tags || []), ...x])]; if (t.length !== (d.tags || []).length) { d.tags = t; ch = true; } } else if (!d[f] && x) { d[f] = x; ch = true; } }
        d.links = d.links || [];
        for (const l of links) { const o = d.links.find(y => y.co === l.co); if (!o) { d.links.push(l); ch = true; } else if (!o.role && l.role) { o.role = l.role; ch = true; } }
        if (ch) { ops.push({ id: c.ex.id, kind: 'contact', d }); ctUpd++; }
      } else {
        ops.push({ kind: 'contact', parent_id: null, sort: 0, d: { email: '', phone: '', mobile: '', notes: '', tags: [], ...c.d, links } });
        ctNew++;
      }
    }
    const bar = () => $('.ciprog');
    await store.putMany(ops, (n, t) => { const b = bar(); if (b) b.textContent = `Salvo ${n} di ${t}…`; });
    I.done = { coNew, coUpd, ctNew, ctUpd, skipped: p.skipped };
  } catch (e) {
    toast(e.message || String(e));
  } finally {
    I.busy = false; draw();
  }
}

let pageEl = null;
const draw = () => { if (pageEl) renderImport(pageEl, true); };

export function renderImport(el, force) {
  pageEl = el;
  if (!el._bound) bind(el);
  const sig = JSON.stringify([I.si, I.head, I.map, I.busy, I.done, I.file && I.file.name, I.err]);
  if (!force && el._sig === sig) return;
  el._sig = sig;
  const s = sheet(), H = headers(), rows = dataRows();
  const p = I.sheets.length ? plan() : null;
  el.innerHTML = `<div class="scroll"><div class="cpagein">
    <h2>${ic('upload')}Importa aziende e contatti</h2>
    <div class="ccard"><p style="margin:0 0 10px">Scegli un file <b>Excel (.xlsx)</b>, <b>CSV</b> o <b>vCard (.vcf)</b>. Da <b>Google Contatti</b>: contacts.google.com › Esporta › «CSV di Google» oppure vCard. Il file viene letto su questo dispositivo: al sito arrivano solo dati cifrati.</p>
      <button class="btn primary needs-net" data-a="pick">${ic('upload', 'sm')}Scegli il file</button>
      ${I.file ? `<span class="muted" style="margin-left:10px">${esc(I.file.name)}${rows.length ? ` · ${rows.length} righe` : ''}</span>` : ''}
      ${I.err ? `<p class="cdup">${esc(I.err)}</p>` : ''}</div>
    ${I.sheets.length ? `
    <div class="ccard"><h3>Colonne</h3>
      <div class="cimeta">${I.sheets.length > 1 ? `<label>Foglio <select class="ysel" data-a="sheet">${I.sheets.map((x, i) => `<option value="${i}"${i === I.si ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : ''}
        <label>Intestazioni alla riga <select class="ysel" data-a="head">${s.rows.slice(0, 10).map((_, i) => `<option value="${i}"${i === I.head ? ' selected' : ''}>${i + 1}</option>`).join('')}</select></label></div>
      <p class="muted">Ogni riga può creare un'azienda, una persona o entrambe (collegate, con il ruolo). Aziende e persone già presenti con lo stesso nome (o la stessa email) vengono completate, senza sovrascrivere ciò che c'è già.</p>
      <div class="cimap">${H.map((h, i) => `<label class="cimrow"><span><b>${esc(h || `Colonna ${i + 1}`)}</b><small>${esc(rows.slice(0, 3).map(r => r[i]).filter(Boolean).join(' · ').slice(0, 80))}</small></span>
        <select class="field-in" data-col="${i}">${TARGETS.map(([k, l]) => `<option value="${k}"${I.map[i] === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`).join('')}</div></div>
    <div class="ccard"><h3>Anteprima</h3>
      <p>${p.cos.length} aziende (${p.cos.filter(c => !c.ex).length} nuove) · ${p.cts.length} persone (${p.cts.filter(c => !c.ex).length} nuove)${p.skipped ? ` · ${p.skipped} righe senza nome saltate` : ''}</p>
      <div class="ciprev">${[...p.cos.slice(0, 4).map(c => `<span class="chip list">${ic('bld', 'sm')}${esc(c.d.name)}${c.d.city ? ' · ' + esc(c.d.city) : ''}${c.ex ? ' · già presente' : ''}</span>`), ...p.cts.slice(0, 6).map(c => `<span class="chip list">${ic('person', 'sm')}${esc(c.d.name)}${c.links[0] ? ' · ' + esc(p.cos.find(x => norm(x.d.name) === c.links[0].key)?.d.name || '') + (c.links[0].role ? ' (' + esc(c.links[0].role) + ')' : '') : ''}</span>`)].join('')}</div>
      <div class="row-btns" style="justify-content:flex-start"><button class="btn primary needs-net" data-a="run"${I.busy ? ' disabled' : ''}>${I.busy ? 'Importo…' : 'Importa'}</button><span class="ciprog muted"></span></div>
      ${I.done ? `<p class="cidone">Fatto: ${I.done.coNew} aziende nuove, ${I.done.coUpd} completate · ${I.done.ctNew} persone nuove, ${I.done.ctUpd} completate. <button class="linkbtn" data-a="see">Vai alle aziende</button></p>` : ''}</div>` : ''}
  </div></div>`;
}

function bind(el) {
  el._bound = true;
  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-a]'); if (!b || b.tagName === 'SELECT') return;
    if (b.dataset.a === 'pick') {
      if (ro()) return;
      const [f] = await pickFile('.xlsx,.xlsm,.csv,.txt,.vcf,text/csv,text/vcard');
      if (!f) return;
      I.err = ''; I.done = null;
      try {
        I.file = f; I.sheets = (await readTable(f)).filter(s => s.rows.length); I.si = 0; I.head = headRow(I.sheets[0].rows);
        if (!I.sheets.length) throw new Error('Il file è vuoto.');
        I.map = guess(headers());
      } catch (err) { I.sheets = []; I.err = err.message || String(err); }
      draw();
    }
    if (b.dataset.a === 'run') run();
    if (b.dataset.a === 'see') go({ cv: 'aziende', cid: null });
  });
  el.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.col !== undefined) { I.map[+t.dataset.col] = t.value; I.done = null; draw(); }
    if (t.dataset.a === 'sheet') { I.si = +t.value; I.head = headRow(sheet().rows); I.map = guess(headers()); draw(); }
    if (t.dataset.a === 'head') { I.head = +t.value; I.map = guess(headers()); draw(); }
  });
}
export const _test = { guess, plan, I };
