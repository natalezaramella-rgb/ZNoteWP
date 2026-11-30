// Progetti: elenco o Kanban per stato, dettaglio con tecnologia, campi condivisi tra tutti i progetti, tag, note e idee.
// Ogni progetto (kind 'project') e ogni nota/idea (kind 'pnote', figlia del progetto) è un elemento cifrato come gli altri;
// l'elenco dei campi condivisi sta nelle impostazioni, anch'esse cifrate.
import { ic } from './icons.js';
import { $, $$, esc, debounce, sheet, closeOverlay, confirmDialog, choose, toast, autosize, fmtWhen, fmtDay } from './ui.js';
import * as store from './store.js';
import { S } from './store.js';
import { app } from './ctx.js';
import { Editor, toolbarHTML } from './editor.js';
import { mdText, normTag } from './md.js';
import { uuid } from './crypto.js';
import { drawFor, openRef } from './notes.js';

// ---------- dati ----------
const TYPES = { testo: 'Testo', numero: 'Numero', data: 'Data', link: 'Link', scelta: 'Scelta' };
const DEF_FIELDS = [{ id: 'stato', name: 'Stato', type: 'scelta', opts: ['Idea', 'In corso', 'In pausa', 'Concluso'] }];
const KINDS = { idea: ['bulb', 'Idea'], nota: ['note', 'Nota'], todo: ['todo', 'Da fare'] };
const COLORS = [['', 'Nessuno'], ['#E5534B', 'Rosso'], ['#E8912D', 'Arancione'], ['#D9B42A', 'Giallo'], ['#3FA46A', 'Verde'],
  ['#2AA198', 'Verde acqua'], ['#3B82F6', 'Blu'], ['#8B5CF6', 'Viola'], ['#E05BA6', 'Rosa'], ['#8A949E', 'Grigio']];
// Colori delle scelte: la prima viola, poi verde, arancione, grigio… (come gli stati Idea, In corso, In pausa, Concluso).
const OPT_COLORS = ['var(--s4)', 'var(--s2)', 'var(--s1)', 'var(--muted)', 'var(--s3)', 'var(--s5)', 'var(--s6)'];

const title = p => (p && p.d && p.d.title) || 'Senza titolo';
const projects = () => store.all('project').sort(store.bySort);
const notesOf = id => store.children(id, 'pnote');
const norm = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const ro = () => !store.canWrite();

export function fields() {
  const f = store.settings().projFields;
  return Array.isArray(f) ? f.filter(x => x && x.id && x.name && TYPES[x.type]) : DEF_FIELDS;
}
function saveFields(list) {
  if (!store.canWrite()) return false;
  store.update('settings', d => { d.projFields = list; });
  return true;
}
const choiceFields = () => fields().filter(f => f.type === 'scelta');
function laneField() {
  const ch = choiceFields();
  return ch.find(f => f.id === store.settings().projLaneBy) || ch[0] || null;
}
function optColor(f, v) {
  const i = f && f.opts ? f.opts.indexOf(v) : -1;
  return i < 0 ? 'var(--muted)' : OPT_COLORS[i % OPT_COLORS.length];
}
const chipFor = (f, v) => v ? `<span class="pstat" style="--st:${optColor(f, v)}">${esc(v)}</span>` : '';
function fieldText(f, v) {
  if (!v) return '';
  if (f.type === 'data' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return fmtDay(v, true);
  return String(v);
}
const safeUrl = v => { const s = String(v || '').trim(); if (!s) return ''; const u = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : 'https://' + s; return /^https?:\/\//i.test(u) ? u : ''; };
const techList = p => String((p.d && p.d.tech) || '').split(/[·,;/+]/).map(s => s.trim()).filter(Boolean);

export function tagCounts() {
  const m = new Map();
  for (const p of projects()) for (const t of p.d.tags || []) m.set(t, (m.get(t) || 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
function techCounts() {
  const m = new Map();
  for (const p of projects()) for (const t of techList(p)) { const k = t.toLowerCase(); const e = m.get(k) || [t, 0]; e[1]++; m.set(k, e); }
  return [...m.values()].sort((a, b) => a[0].localeCompare(b[0]));
}

// ---------- filtri ----------
const F = { q: '', tags: [], ff: {}, open: false };
const filtering = () => !!(F.q.trim() || F.tags.length || Object.values(F.ff).some(Boolean));
function hay(p) {
  const f = p.d.f || {};
  const ns = notesOf(p.id).map(n => (n.d.t || '') + ' ' + mdText(n.d.md || '')).join(' ');
  return norm([p.d.title, p.d.desc, p.d.tech, ...(p.d.tags || []).map(t => '#' + t), ...Object.values(f), ns].join(' '));
}
function match(p) {
  if (F.tags.length && !F.tags.every(t => (p.d.tags || []).includes(t))) return false;
  const fs = fields();
  for (const [k, v] of Object.entries(F.ff)) {
    if (!v) continue;
    if (k === 'tech') { if (!techList(p).some(t => t.toLowerCase() === v.toLowerCase())) return false; continue; }
    const fd = fs.find(x => x.id === k);
    if (!fd) continue;
    const pv = String(((p.d.f || {})[k]) ?? '').trim();
    if (v === '__empty') { if (pv) return false; continue; }
    if (v === '__any') { if (!pv) return false; continue; }
    if (fd.type === 'scelta') { if (pv !== v) return false; } else if (!norm(pv).includes(norm(v))) return false;
  }
  const q = norm(F.q).trim();
  if (!q) return true;
  const h = hay(p);
  return q.split(/\s+/).every(t => t.startsWith('#') ? (p.d.tags || []).some(x => x.startsWith(t.slice(1))) : h.includes(t));
}
function setF(patch) { Object.assign(F, patch); app.render(); }

// ---------- vista (per dispositivo) ----------
let view = (() => { try { return localStorage.getItem('znk-pview') === 'board' ? 'board' : 'list'; } catch (e) { return 'list'; } })();
export const viewMode = () => view;
function setView(v) {
  view = v === 'board' ? 'board' : 'list';
  try { localStorage.setItem('znk-pview', view); } catch (e) { /* */ }
  // Passando al Kanban su PC il dettaglio diventa un pannello laterale: si chiude per non coprire le colonne.
  if (view === 'board' && app.R.proj && app.desk) app.go({ proj: null }); else app.render();
}

// ---------- colonna dell'elenco (PC) / schermata principale (telefono) ----------
function activeHTML() {
  const fs = fields();
  const out = F.tags.map(t => `<button class="chip tag on" data-a="untag" data-tag="${esc(t)}">#${esc(t)} ${ic('close')}</button>`);
  for (const [k, v] of Object.entries(F.ff)) {
    if (!v) continue;
    const n = k === 'tech' ? 'Tecnologia' : (fs.find(f => f.id === k) || {}).name;
    if (!n) continue;
    out.push(`<button class="chip on" data-a="unff" data-k="${esc(k)}">${esc(n)}: ${v === '__empty' ? '(vuoto)' : v === '__any' ? '(compilato)' : esc(v)} ${ic('close')}</button>`);
  }
  return out.length ? out.join('') + '<button class="linkbtn" data-a="clear">Azzera</button>' : '';
}
function filtersHTML() {
  const fs = fields();
  const opt = (k, v, l) => `<option value="${esc(v)}" ${F.ff[k] === v ? 'selected' : ''}>${esc(l)}</option>`;
  const sel = (k, opts) => `<select data-ff="${esc(k)}">${opt(k, '', 'Qualsiasi')}${opts.map(o => opt(k, o, o)).join('')}${opt(k, '__any', '(compilato)')}${opt(k, '__empty', '(vuoto)')}</select>`;
  return `<label><span>Tecnologia</span><select data-ff="tech">${opt('tech', '', 'Qualsiasi')}${techCounts().map(([t]) => opt('tech', t, t)).join('')}</select></label>`
    + fs.map(f => `<label><span>${esc(f.name)}</span>${f.type === 'scelta' ? sel(f.id, f.opts || [])
      : `<input data-ff="${esc(f.id)}" type="search" value="${esc(F.ff[f.id] && !F.ff[f.id].startsWith('__') ? F.ff[f.id] : '')}" placeholder="contiene…" autocomplete="off">`}</label>`).join('')
    + '<button class="linkbtn" data-a="fields">' + ic('sliders', 'sm') + 'Gestisci campi</button>';
}
function rowHTML(p) {
  const lf = laneField();
  const st = lf ? (p.d.f || {})[lf.id] : '';
  const sel = app.R.proj === p.id ? 'sel' : '';
  return `<button class="prow ${sel}" data-a="open" data-id="${p.id}">
    <span class="pt"><span class="pdot" style="--pc:${p.d.color || 'var(--line)'}"></span><span class="nm">${esc(title(p))}</span>${chipFor(lf, st)}</span>
    ${p.d.desc ? `<span class="pd">${esc(p.d.desc)}</span>` : ''}
    <span class="pm">${p.d.tech ? `<span class="chip ptech">${esc(p.d.tech)}</span>` : ''}${(p.d.tags || []).map(t => `<span class="chip tag">#${esc(t)}</span>`).join('')}</span>
  </button>`;
}

export function renderSide(el) {
  const phoneBoard = !app.desk && view === 'board';
  if (!el._shell) {
    el._shell = true;
    el.innerHTML = `
      <div class="topbar">
        <div class="grow" style="padding-left:10px"><div class="apptitle">Progetti</div></div>
        <span class="pvseg" role="group" aria-label="Vista"><button data-a="view" data-v="list">Elenco</button><button data-a="view" data-v="board">Kanban</button></span>
        <button class="ib needs-net" data-a="new" data-only="desk" aria-label="Nuovo progetto" title="Nuovo progetto">${ic('plus')}</button>
        <button class="ib" data-a="lock" data-only="phone" aria-label="Blocca">${ic('lock')}</button>
        <button class="ib" data-only="desk" data-fold="list" aria-label="Nascondi l'elenco" title="Nascondi l'elenco (Ctrl+\\)">${ic('panel')}</button>
      </div>
      <div class="ptop">
        <div class="pfindrow"><label class="tfind">${ic('search', 'sm')}<input id="pFind" type="search" placeholder="Cerca nei progetti o #tag" aria-label="Cerca nei progetti" autocomplete="off"></label>
          <button class="ib" data-a="ftoggle" aria-label="Filtri per campi" title="Filtri per campi">${ic('filter')}</button></div>
        <div class="ptags"></div>
        <div class="pfilters"></div>
        <div class="pactive"></div>
        <div class="pcount"></div>
      </div>
      <div class="pbody"></div>
      <button class="fab needs-net" data-a="new" data-only="phone">${ic('plus')}Progetto</button>`;
    bindSide(el);
  }
  const vis = projects().filter(match);
  const all = projects();
  $$('.pvseg button', el).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === view)));
  const fi = $('#pFind', el);
  if (document.activeElement !== fi && fi.value !== F.q) fi.value = F.q;
  const tags = tagCounts();
  $('.ptags', el).innerHTML = tags.map(([t, n]) => `<button class="chip tag ${F.tags.includes(t) ? 'on' : ''}" data-a="tag" data-tag="${esc(t)}" aria-pressed="${F.tags.includes(t)}">#${esc(t)} <span class="n">${n}</span></button>`).join('');
  $('.ptags', el).hidden = !tags.length;
  const nf = Object.values(F.ff).filter(Boolean).length;
  const tb = $('[data-a=ftoggle]', el);
  tb.classList.toggle('on', F.open || nf > 0);
  tb.setAttribute('aria-expanded', String(F.open));
  const pf = $('.pfilters', el);
  pf.hidden = !F.open;
  if (F.open && !pf.contains(document.activeElement)) pf.innerHTML = filtersHTML();
  $('.pactive', el).innerHTML = activeHTML();
  $('.pcount', el).textContent = filtering() ? `${vis.length} di ${all.length} progetti` : (all.length ? `${all.length} ${all.length === 1 ? 'progetto' : 'progetti'}` : '');
  el.classList.toggle('pboard-on', phoneBoard);
  const body = $('.pbody', el);
  if (phoneBoard) { boardInto(body, vis); return; }
  body._board = false;
  if (app.desk && view === 'board') {
    body.innerHTML = '<p class="muted phint">Le schede sono nel Kanban a destra. Ricerca, tag e filtri valgono anche lì.</p>';
    return;
  }
  const sc = body.scrollTop;
  body.innerHTML = !all.length ? `<div class="empty"><b>Nessun progetto</b>Crea il primo progetto con il pulsante +.<br><br><button class="btn primary needs-net" data-a="new">${ic('plus', 'sm')}Nuovo progetto</button></div>`
    : !vis.length ? '<div class="empty"><b>Nessun progetto corrisponde</b>Prova un\'altra parola o togli qualche filtro.</div>'
      : vis.map(rowHTML).join('');
  body.scrollTop = sc;
}

function bindSide(el) {
  el.addEventListener('click', e => {
    if (el._swallow) { el._swallow = false; e.preventDefault(); e.stopPropagation(); return; }
    const b = e.target.closest('[data-a]');
    if (!b) return;
    if (commonAction(b, el)) return;
  });
  const fi = $('#pFind', el);
  const apply = debounce(() => setF({ q: fi.value }), 150);
  fi.addEventListener('input', apply);
  fi.addEventListener('keydown', e => { if (e.key === 'Escape' && fi.value) { e.stopPropagation(); fi.value = ''; setF({ q: '' }); } });
  el.addEventListener('change', e => {
    const t = e.target.closest('[data-ff]');
    if (t) { F.ff = { ...F.ff, [t.dataset.ff]: t.value.trim() }; app.render(); return; }
    if (e.target.id === 'pLaneBy') setLaneBy(e.target.value);
  });
  el.addEventListener('keydown', e => { const t = e.target.closest('input[data-ff]'); if (t && e.key === 'Enter') t.blur(); });
  bindDrag(el);
}

/** Azioni comuni a elenco, colonne e telefono. */
function commonAction(b, el) {
  const id = b.dataset.id || (b.closest('[data-id]') || {}).dataset?.id;
  switch (b.dataset.a) {
    case 'open': app.go({ view: 'projects', proj: id }); return true;
    case 'new': {
      // Telefono, Kanban: il pulsante aggiunge nella colonna in vista.
      const cur = !app.desk && view === 'board' && $('.lanechips .tab[aria-selected="true"]', el);
      newProject(cur ? cur.dataset.lane : undefined); return true;
    }
    case 'new-in': newProject(b.dataset.lane); return true;
    case 'view': setView(b.dataset.v); return true;
    case 'lock': app.lock(); return true;
    case 'tag': setF({ tags: F.tags.includes(b.dataset.tag) ? F.tags.filter(x => x !== b.dataset.tag) : [...F.tags, b.dataset.tag] }); return true;
    case 'untag': setF({ tags: F.tags.filter(x => x !== b.dataset.tag) }); return true;
    case 'unff': { const ff = { ...F.ff }; delete ff[b.dataset.k]; setF({ ff }); return true; }
    case 'clear': { const fi = $('#pFind'); if (fi) fi.value = ''; setF({ q: '', tags: [], ff: {} }); return true; }
    case 'ftoggle': setF({ open: !F.open }); return true;
    case 'fields': manageFields(); return true;
    case 'lane-jump': { const ln = $(`.plane[data-lane="${CSS.escape(b.dataset.lane)}"]`, el); if (ln) ln.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'start' }); return true; }
  }
  return false;
}

// ---------- Kanban ----------
function setLaneBy(fid) { if (store.canWrite()) store.update('settings', d => { d.projLaneBy = fid; }); }
function cardHTML(p, lf) {
  const f = p.d.f || {};
  const n = notesOf(p.id);
  const extra = fields().filter(x => x !== lf && x.type !== 'scelta' && f[x.id]).slice(0, 2);
  const sel = app.R.proj === p.id ? 'sel' : '';
  return `<div class="pcard ${sel}" data-a="open" data-id="${p.id}" tabindex="0" role="button" aria-label="${esc(title(p))}">
    <span class="handle pgrab" data-a="drag" aria-label="Trascina per cambiare ${esc(lf.name.toLowerCase())}">${ic('drag')}</span>
    <span class="pt"><span class="pdot" style="--pc:${p.d.color || 'var(--line)'}"></span><span class="nm">${esc(title(p))}</span></span>
    ${p.d.desc ? `<span class="pd">${esc(p.d.desc)}</span>` : ''}
    ${p.d.tech || (p.d.tags || []).length ? `<span class="pm">${p.d.tech ? `<span class="chip ptech">${esc(p.d.tech)}</span>` : ''}${(p.d.tags || []).map(t => `<span class="chip tag">#${esc(t)}</span>`).join('')}</span>` : ''}
    <span class="pfoot">${n.length ? `<span title="Note e idee">${ic('bulb', 'sm')}${n.length}</span>` : ''}${extra.map(x => `<span title="${esc(x.name)}">${esc(fieldText(x, f[x.id]))}</span>`).join('')}</span>
  </div>`;
}
function boardHTML(vis) {
  const lf = laneField();
  if (!lf) return `<div class="empty" style="margin:auto"><b>Serve un campo «scelta»</b>Le colonne del Kanban seguono un campo di tipo scelta, come Stato.<br><br><button class="btn primary needs-net" data-a="fields">Gestisci campi</button></div>`;
  const lanes = [...(lf.opts || []), ''];
  const inLane = l => vis.filter(p => { const v = (p.d.f || {})[lf.id] || ''; return l ? v === l : !(lf.opts || []).includes(v); });
  return lanes.map(l => {
    const cs = inLane(l);
    if (!l && !cs.length && filtering()) return '';
    return `<section class="lane plane" data-lane="${esc(l)}" style="--st:${l ? optColor(lf, l) : 'var(--muted)'}">
      <header class="lane-h"><h3><span class="pstat" style="--st:${l ? optColor(lf, l) : 'var(--muted)'}">${esc(l || 'Senza ' + lf.name.toLowerCase())}</span></h3><span class="cnt">${cs.length || ''}</span></header>
      <div class="lane-body" data-lanebody="${esc(l)}">${cs.map(p => cardHTML(p, lf)).join('') || `<div class="lane-empty">${filtering() ? 'Nessun progetto corrisponde.' : 'Trascina qui un progetto.'}</div>`}</div>
      <div class="lane-add end needs-net"><button class="linkbtn" data-a="new-in" data-lane="${esc(l)}">${ic('plus', 'sm')}Aggiungi progetto</button></div>
    </section>`;
  }).join('');
}
function laneCtlHTML(vis) {
  const ch = choiceFields();
  const lf = laneField();
  return `${ch.length > 1 ? `<label class="planeby">Colonne per <select id="pLaneBy" class="needs-net">${ch.map(f => `<option value="${esc(f.id)}" ${lf && f.id === lf.id ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select></label>` : ''}
    <span class="muted">${vis.length} ${vis.length === 1 ? 'progetto' : 'progetti'}${lf ? ` · trascina una scheda per cambiare ${esc(lf.name.toLowerCase())}` : ''}</span>`;
}
/** Disegna le colonne dentro «host» conservando gli scorrimenti. */
function boardInto(host, vis) {
  if (D && D.started) { pendingRender = true; return; }
  if (!host._board) {
    host._board = true;
    host.innerHTML = '<div class="planectl"></div><div class="lanechips" data-only="phone"></div><div class="board pboard"></div>';
    $('.board', host).addEventListener('scroll', debounce(() => markChip(host), 80), { passive: true });
  }
  const board = $('.board', host);
  const keepX = board.scrollLeft, keepY = {};
  $$('.lane-body', board).forEach(b => { keepY[b.dataset.lanebody] = b.scrollTop; });
  $('.planectl', host).innerHTML = laneCtlHTML(vis);
  const lf = laneField();
  $('.lanechips', host).innerHTML = lf ? [...(lf.opts || []), ''].map(l => `<button class="tab" data-a="lane-jump" data-lane="${esc(l)}">${esc(l || 'Senza ' + lf.name.toLowerCase())}</button>`).join('') : '';
  board.innerHTML = boardHTML(vis);
  board.scrollLeft = keepX;
  $$('.lane-body', board).forEach(b => { if (keepY[b.dataset.lanebody]) b.scrollTop = keepY[b.dataset.lanebody]; });
  markChip(host);
}
function markChip(host) {
  if (app.desk) return;
  const board = $('.board', host);
  const lanes = board ? $$('.lane', board) : [];
  if (!lanes.length) return;
  const x = board.getBoundingClientRect().left + 20;
  let best = lanes[0], bd = Infinity;
  for (const ln of lanes) { const dd = Math.abs(ln.getBoundingClientRect().left - x); if (dd < bd) { bd = dd; best = ln; } }
  $$('.lanechips .tab', host).forEach(b => b.setAttribute('aria-selected', String(b.dataset.lane === best.dataset.lane)));
}

/** PC: area di lavoro con le colonne. */
export function renderBoard(el) {
  if (!el._bound) {
    el._bound = true;
    el.addEventListener('click', e => {
      if (el._swallow) { el._swallow = false; e.preventDefault(); e.stopPropagation(); return; }
      const b = e.target.closest('[data-a]');
      if (b) commonAction(b, el);
    });
    el.addEventListener('change', e => { if (e.target.id === 'pLaneBy') setLaneBy(e.target.value); });
    el.addEventListener('keydown', e => { const c = e.target.closest('.pcard'); if (c && e.key === 'Enter') { e.preventDefault(); app.go({ proj: c.dataset.id }); } });
    el.addEventListener('wheel', e => {
      const b = $('.board', el);
      if (!b || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const body = e.target.closest('.lane-body');
      if (body && body.scrollHeight > body.clientHeight) return;
      if (b.scrollWidth > b.clientWidth) { b.scrollLeft += e.deltaY; e.preventDefault(); }
    }, { passive: false });
    bindDrag(el);
  }
  boardInto(el, projects().filter(match));
}

// Trascinamento delle schede tra le colonne (puntatore: mouse, dito sulla maniglia, penna).
let D = null;
let pendingRender = false;
function bindDrag(el) {
  const clear = () => $$('.drop-before,.drop-end,.drop-lane', el).forEach(x => x.classList.remove('drop-before', 'drop-end', 'drop-lane'));
  let raf = 0;
  const tick = () => {
    raf = 0;
    if (!D || !D.started) return;
    const b = $('.board', el); if (!b) return;
    const r = b.getBoundingClientRect();
    const edge = Math.min(70, r.width / 5);
    let moved = false;
    if (D.x < r.left + edge) { b.scrollLeft -= Math.ceil((r.left + edge - D.x) / 4); moved = true; }
    else if (D.x > r.right - edge) { b.scrollLeft += Math.ceil((D.x - r.right + edge) / 4); moved = true; }
    if (moved) { target(); raf = requestAnimationFrame(tick); }
  };
  const start = () => {
    D.started = true;
    const r = D.el.getBoundingClientRect();
    D.dx = D.x0 - r.left; D.dy = D.y0 - r.top;
    const g = D.el.cloneNode(true);
    g.classList.add('drag-ghost');
    g.style.width = r.width + 'px';
    document.body.appendChild(g);
    D.ghost = g;
    D.el.classList.add('drag-src');
    el.classList.add('dragging-on');
    try { el.setPointerCapture(D.pid); } catch (e) { /* */ }
  };
  const target = () => {
    clear();
    D.ghost.style.transform = `translate(${D.x - D.dx}px, ${D.y - D.dy}px)`;
    const under = document.elementFromPoint(D.x, D.y);
    let lane = under && under.closest('.plane');
    const lanes = $$('.plane', el);
    if (!lane) {
      let bd = Infinity;
      for (const ln of lanes) { const rc = ln.getBoundingClientRect(); const dd = D.x < rc.left ? rc.left - D.x : D.x > rc.right ? D.x - rc.right : 0; if (dd < bd) { bd = dd; lane = ln; } }
    }
    if (!lane) { D.target = null; return; }
    lane.classList.add('drop-lane');
    const rows = $$('.lane-body > .pcard', lane).filter(x => x !== D.el);
    const before = rows.find(x => { const rc = x.getBoundingClientRect(); return D.y < rc.top + rc.height / 2; });
    if (before) before.classList.add('drop-before'); else { const body = $('.lane-body', lane); if (body) body.classList.add('drop-end'); }
    D.target = { lane: lane.dataset.lane, before: before ? before.dataset.id : null };
  };
  el.addEventListener('pointerdown', e => {
    if (S.offline || D || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const h = e.target.closest('[data-a=drag]');
    let src = h ? h.closest('.pcard') : null;
    if (!src && e.pointerType === 'mouse' && !e.target.closest('button,input,a,select,textarea')) src = e.target.closest('.pcard');
    if (!src) return;
    if (h) e.preventDefault();
    D = { el: src, id: src.dataset.id, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, pid: e.pointerId, started: false };
    if (h) { start(); target(); }
  });
  el.addEventListener('pointermove', e => {
    if (!D || e.pointerId !== D.pid) return;
    D.x = e.clientX; D.y = e.clientY;
    if (!D.started) { if (Math.hypot(D.x - D.x0, D.y - D.y0) < 6) return; start(); }
    e.preventDefault();
    target();
    if (!raf) raf = requestAnimationFrame(tick);
  });
  const end = async e => {
    if (!D || (e && e.pointerId !== D.pid)) return;
    const d = D;
    D = null;
    if (!d.started) return;
    if (e && e.type === 'pointerup') el._swallow = true;
    setTimeout(() => { el._swallow = false; }, 0);
    clear();
    d.ghost.remove();
    d.el.classList.remove('drag-src');
    el.classList.remove('dragging-on');
    if (e && e.type === 'pointerup' && d.target && store.canWrite()) await dropCard(d.id, d.target);
    if (pendingRender) { pendingRender = false; app.render(); }
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}
async function dropCard(id, { lane, before }) {
  const p = store.get(id);
  const lf = laneField();
  if (!p || !lf) return;
  const laneOf = x => { const v = (x.d.f || {})[lf.id] || ''; return (lf.opts || []).includes(v) ? v : ''; };
  const curLane = laneOf(p);
  const order = projects().filter(x => x.id !== id);
  let sort = p.sort;
  if (before) {
    const i = order.findIndex(x => x.id === before);
    if (i >= 0) sort = i > 0 ? (order[i - 1].sort + order[i].sort) / 2 : order[i].sort - 1000;
  } else {
    const same = order.filter(x => laneOf(x) === lane);
    if (same.length) { const last = same[same.length - 1]; const next = order[order.indexOf(last) + 1]; sort = next ? (last.sort + next.sort) / 2 : last.sort + 1000; }
  }
  if (lane !== curLane) {
    const old = structuredClone(p.d);
    const nd = structuredClone(p.d);
    nd.f = { ...(nd.f || {}), [lf.id]: lane };
    await store.save(id, { d: nd, sort });
    toast(`«${title(p)}» → ${lane || 'senza ' + lf.name.toLowerCase()}`, 'Annulla', () => store.save(id, { d: old, sort: p.sort }));
  } else if (sort !== p.sort) await store.batch([{ id, sort }]);
}

// ---------- creare, duplicare, eliminare ----------
export function newProject(lane) {
  if (!store.canWrite()) { toast('Offline: sola lettura.'); return; }
  const f = {};
  const lf = laneField();
  if (lane !== undefined && lf) f[lf.id] = lane;
  else if (lf && lf.opts && lf.opts.length && F.ff[lf.id] && !F.ff[lf.id].startsWith('__')) f[lf.id] = F.ff[lf.id];
  else if (lf && lf.opts && lf.opts.length) f[lf.id] = lf.opts[0];
  const first = projects()[0];
  const id = store.create('project', null, { title: '', desc: '', tech: '', tags: [...F.tags], color: '', f }, { sort: first ? first.sort - 1000 : 1000 });
  focusTitle = id;
  app.go({ view: 'projects', proj: id });
}
async function duplicate(id) {
  const p = store.get(id);
  if (!p || !store.canWrite()) return;
  const nid = store.create('project', null, { ...structuredClone(p.d), title: title(p) + ' (copia)' }, { sort: p.sort + 1 });
  for (const n of notesOf(id)) store.create('pnote', nid, structuredClone(n.d), { sort: n.sort });
  app.go({ proj: nid });
  toast('Progetto duplicato');
}
async function removeProject(id) {
  const p = store.get(id);
  if (!p || !store.canWrite()) return;
  const n = notesOf(id).length;
  if (!await confirmDialog('Eliminare il progetto?', `«${esc(title(p))}»${n ? ` e le sue ${n} note e idee` : ''} finiscono nel cestino del Taccuino, da cui puoi ripristinarli.`, { ok: 'Elimina', danger: true })) return;
  await store.trash(id);
  app.go({ proj: null });
  toast('Progetto nel cestino', 'Annulla', () => store.restore(id));
}

// ---------- campi condivisi ----------
function fieldForm(f = {}) {
  return `<form class="pfform">
    <label class="flab">Nome</label><input class="field-in" name="name" value="${esc(f.name || '')}" placeholder="es. Cliente, Budget, Scadenza" autocomplete="off" maxlength="40">
    <label class="flab">Tipo</label><select class="field-in" name="type" ${f.id ? 'disabled' : ''}>${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${(f.type || 'testo') === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
    <div class="popts" ${(f.type || 'testo') === 'scelta' ? '' : 'hidden'}><label class="flab">Scelte possibili (una per riga)</label><textarea class="field-in" name="opts" rows="4" placeholder="Idea&#10;In corso&#10;Concluso">${esc((f.opts || []).join('\n'))}</textarea></div>
    <p class="muted" style="font-size:13px">${f.id ? 'Le modifiche valgono per tutti i progetti.' : 'Il campo compare vuoto in tutti i progetti ed entra subito in ricerca e filtri.'}</p>
    <div class="err"></div>
    <div class="row-end"><button type="button" class="btn ghost" data-close>Annulla</button><button class="btn primary">${f.id ? 'Salva' : 'Aggiungi'}</button></div></form>`;
}
function readFieldForm(el, f) {
  const fd = new FormData($('form', el));
  const name = String(fd.get('name') || '').trim().slice(0, 40);
  const type = f && f.id ? f.type : String(fd.get('type') || 'testo');
  const opts = [...new Set(String(fd.get('opts') || '').split(/\n/).map(s => s.trim().slice(0, 40)).filter(Boolean))];
  if (!name) return { err: 'Scrivi il nome del campo.' };
  if (norm(name) === 'tecnologia' || fields().some(x => x.id !== (f && f.id) && norm(x.name) === norm(name))) return { err: 'Esiste già un campo con questo nome.' };
  if (type === 'scelta' && !opts.length) return { err: 'Scrivi almeno una scelta.' };
  return { name, type, opts };
}
export function newField() {
  if (!store.canWrite()) { toast('Offline: sola lettura.'); return; }
  const el = sheet(`<h3>Nuovo campo</h3>${fieldForm()}`, { label: 'Nuovo campo' });
  $('[name=type]', el).addEventListener('change', e => { $('.popts', el).hidden = e.target.value !== 'scelta'; });
  $('form', el).addEventListener('submit', e => {
    e.preventDefault();
    const r = readFieldForm(el);
    if (r.err) { $('.err', el).textContent = r.err; return; }
    const f = { id: uuid().slice(0, 12), name: r.name, type: r.type };
    if (r.type === 'scelta') f.opts = r.opts;
    if (saveFields([...fields(), f])) { closeOverlay(); toast(`Campo «${r.name}» aggiunto a tutti i progetti`); }
  });
}
function editField(fid) {
  const f = fields().find(x => x.id === fid);
  if (!f) return;
  const el = sheet(`<h3>Modifica campo</h3>${fieldForm(f)}`, { label: 'Modifica campo' });
  $('form', el).addEventListener('submit', async e => {
    e.preventDefault();
    const r = readFieldForm(el, f);
    if (r.err) { $('.err', el).textContent = r.err; return; }
    const nf = { ...f, name: r.name };
    // Scelte rinominate al loro posto (stesso numero di righe): i valori dei progetti seguono il nuovo nome.
    const ren = {};
    if (f.type === 'scelta') {
      nf.opts = r.opts;
      if ((f.opts || []).length === r.opts.length) f.opts.forEach((o, i) => { if (o !== r.opts[i]) ren[o] = r.opts[i]; });
    }
    if (!saveFields(fields().map(x => x.id === fid ? nf : x))) return;
    if (Object.keys(ren).length) for (const p of projects()) { const v = (p.d.f || {})[fid]; if (v && ren[v] !== undefined) store.update(p.id, d => { d.f = { ...(d.f || {}), [fid]: ren[v] }; }); }
    closeOverlay();
    manageFields();
  });
}
async function deleteField(fid) {
  const f = fields().find(x => x.id === fid);
  if (!f) return;
  const used = projects().filter(p => (p.d.f || {})[fid]);
  if (!await confirmDialog(`Eliminare il campo «${esc(f.name)}»?`, `Il campo sparisce da tutti i progetti${used.length ? `, insieme ai valori scritti in ${used.length} ${used.length === 1 ? 'progetto' : 'progetti'}` : ''}.`, { ok: 'Elimina', danger: true })) { manageFields(); return; }
  if (!saveFields(fields().filter(x => x.id !== fid))) return;
  for (const p of used) store.update(p.id, d => { const nf = { ...(d.f || {}) }; delete nf[fid]; d.f = nf; });
  if (F.ff[fid]) { const ff = { ...F.ff }; delete ff[fid]; F.ff = ff; }
  toast(`Campo «${f.name}» eliminato`);
  manageFields();
}
export function manageFields() {
  const fs = fields();
  const ps = projects();
  const el = sheet(`<h3>Campi dei progetti</h3>
    <p class="muted" style="font-size:13px">Valgono per tutti i progetti. Titolo, descrizione, tecnologia, tag e note ci sono sempre.</p>
    <div class="pflist">${fs.length ? fs.map((f, i) => `<div class="pfrow">
      <div class="grow"><b>${esc(f.name)}</b><small>${TYPES[f.type]}${f.type === 'scelta' ? ' · ' + esc((f.opts || []).join(', ')) : ''} · compilato in ${ps.filter(p => (p.d.f || {})[f.id]).length} di ${ps.length}</small></div>
      <button class="ib needs-net" data-f="up" data-id="${f.id}" aria-label="Sposta su" ${i ? '' : 'disabled'}>${ic('up', 'sm')}</button>
      <button class="ib needs-net" data-f="down" data-id="${f.id}" aria-label="Sposta giù" ${i < fs.length - 1 ? '' : 'disabled'}>${ic('down', 'sm')}</button>
      <button class="ib needs-net" data-f="edit" data-id="${f.id}" aria-label="Modifica">${ic('pen', 'sm')}</button>
      <button class="ib needs-net" data-f="del" data-id="${f.id}" aria-label="Elimina">${ic('trash', 'sm')}</button></div>`).join('') : '<p class="muted">Nessun campo.</p>'}</div>
    <div class="row-end"><button class="btn ghost" data-f="new">${ic('plus', 'sm')}Nuovo campo</button><button class="btn primary" data-close>Fatto</button></div>`, { label: 'Campi dei progetti', wide: true });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-f]');
    if (!b || b.disabled) return;
    const id = b.dataset.id;
    if (b.dataset.f === 'new') { closeOverlay(); newField(); return; }
    if (!store.canWrite()) return;
    if (b.dataset.f === 'edit') { editField(id); return; }
    if (b.dataset.f === 'del') { deleteField(id); return; }
    const list = [...fields()];
    const i = list.findIndex(x => x.id === id), j = b.dataset.f === 'up' ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    saveFields(list);
    setTimeout(manageFields, 30);
  });
}

// ---------- dettaglio ----------
let P = null;           // dettaglio aperto
let focusTitle = null;  // progetto appena creato: il cursore va nel titolo
let openNote = null;    // nota con il testo aperto
const saveKey = (id, k, v) => { const it = store.get(id); if (it && it.d && it.d[k] !== v) store.update(id, d => { d[k] = v; }); };
// Un salvataggio ritardato per campo: titolo e descrizione scritti di seguito non si cancellano a vicenda.
const SAVERS = { title: debounce(saveKey, 600), desc: debounce(saveKey, 600) };
export function flush() {
  if (!P) return;
  for (const [sel, k] of [['#pTitle', 'title'], ['#pDesc', 'desc']]) { const t = $(sel, P.el); if (t && P.dirty && P.dirty[k]) SAVERS[k].flush(P.id, k, t.value); }
  if (P.editor) P.editor.flush();
}

export function renderDetail(el, id) {
  if (!el) { if (P) { flush(); P = null; } return; }
  const p = store.get(id);
  if (!p || !p.d) return;
  if (P && P.id === id && P.el === el && el.isConnected) { updateDetail(p); return; }
  if (P) flush();
  openNote = null;
  const off = ro();
  el.innerHTML = `
    <div class="topbar">
      <button class="ib" data-a="back" data-only="phone" aria-label="Indietro">${ic('back')}</button>
      <div class="grow crumb" style="padding-left:8px">Progetti</div>
      <button class="ib needs-net" data-a="menu" aria-label="Altre azioni" title="Altre azioni">${ic('more')}</button>
      <button class="ib" data-a="close" data-only="desk" aria-label="Chiudi" title="Chiudi (Esc)">${ic('close')}</button>
    </div>
    <div class="scroll"><div class="form pform">
      ${off ? '<div class="ro-note">Offline: sola lettura.</div>' : ''}
      <textarea id="pTitle" class="title-in" rows="1" placeholder="Titolo del progetto" aria-label="Titolo" ${off ? 'readonly' : ''}></textarea>
      <textarea id="pDesc" class="pdesc" rows="2" placeholder="Descrizione" aria-label="Descrizione" ${off ? 'readonly' : ''}></textarea>
      <div class="psec"><h4>Dettagli</h4><div class="pprops" id="pProps"></div></div>
      <div class="psec"><h4>${ic('tag', 'sm')}Tag</h4><div class="tagedit"><span id="pTagChips"></span>
        <input type="text" id="pTagIn" class="needs-net" list="pTagList" placeholder="Aggiungi tag" aria-label="Aggiungi tag" autocomplete="off" enterkeyhint="done" ${off ? 'readonly' : ''}><datalist id="pTagList"></datalist></div></div>
      <div class="psec"><h4>Note e idee <span class="cnt" id="pNCount"></span></h4>
        <div class="pnew needs-net"><input id="pNewNote" placeholder="Nuova idea o nota, poi Invio" aria-label="Nuova nota o idea" autocomplete="off" enterkeyhint="done">
          <select id="pNewKind" aria-label="Tipo">${Object.entries(KINDS).map(([k, [, l]]) => `<option value="${k}">${l}</option>`).join('')}</select></div>
        <div class="pnotes" id="pNotes"></div></div>
      <div class="frow muted" style="font-size:12.5px;border:0" id="pMeta"></div>
    </div></div>`;
  P = { id, el, dirty: {}, editor: null, sig: '' };
  for (const [sel, k] of [['#pTitle', 'title'], ['#pDesc', 'desc']]) {
    const t = $(sel, el);
    t.value = p.d[k] || '';
    autosize(t);
    t.addEventListener('input', () => { autosize(t); P.dirty[k] = true; if (store.canWrite()) SAVERS[k](id, k, t.value); });
  }
  $('#pTitle', el).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#pDesc', el).focus(); } });
  const tagIn = $('#pTagIn', el);
  const addTag = () => {
    const v = tagIn.value.split(',').map(normTag).filter(Boolean);
    tagIn.value = '';
    if (!v.length || !store.canWrite()) return;
    store.update(id, d => { d.tags = [...new Set([...(d.tags || []), ...v])]; });
  };
  tagIn.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(); }
    if (e.key === 'Backspace' && !tagIn.value && store.canWrite()) { const tg = store.get(id).d.tags || []; if (tg.length) store.update(id, d => { d.tags = tg.slice(0, -1); }); }
  });
  tagIn.addEventListener('change', () => { if (tagIn.value && tagCounts().some(([x]) => x === normTag(tagIn.value))) addTag(); });
  tagIn.addEventListener('blur', addTag);
  $('#pNewNote', el).addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const v = e.target.value.trim();
    if (!v || !store.canWrite()) return;
    store.create('pnote', id, { k: $('#pNewKind', el).value, t: v, md: '', done: false }, { first: true });
    e.target.value = '';
  });
  el.onclick = e => onDetailClick(e, id);
  el.onchange = e => onDetailChange(e, id);
  updateDetail(p);
  if (focusTitle === id) { focusTitle = null; setTimeout(() => $('#pTitle', el).focus(), 30); }
}

function propsHTML(p) {
  const f = p.d.f || {};
  const off = ro() ? 'disabled' : '';
  const input = fd => {
    const v = f[fd.id] ?? '';
    const a = `data-fv="${esc(fd.id)}" aria-label="${esc(fd.name)}" ${off}`;
    if (fd.type === 'scelta') {
      const opts = [...(fd.opts || [])];
      if (v && !opts.includes(v)) opts.push(v);
      return `<select ${a}><option value="">—</option>${opts.map(o => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    }
    if (fd.type === 'data') return `<input type="date" ${a} value="${esc(v)}">`;
    if (fd.type === 'numero') return `<input type="number" step="any" inputmode="decimal" ${a} value="${esc(v)}" placeholder="—">`;
    if (fd.type === 'link') { const u = safeUrl(v); return `<input type="url" ${a} value="${esc(v)}" placeholder="https://…">${u ? `<a class="ib plink" href="${esc(u)}" target="_blank" rel="noopener noreferrer" aria-label="Apri il link" title="Apri">${ic('fwd', 'sm')}</a>` : ''}`; }
    return `<input type="text" ${a} value="${esc(v)}" placeholder="—" autocomplete="off">`;
  };
  return `<div class="k">Tecnologia</div><div class="v"><input type="text" data-pv="tech" value="${esc(p.d.tech || '')}" placeholder="es. WordPress · PHP" aria-label="Tecnologia" autocomplete="off" ${off}></div>`
    + fields().map(fd => `<div class="k" title="Campo condiviso da tutti i progetti">${esc(fd.name)}</div><div class="v">${input(fd)}</div>`).join('');
}
function notesHTML(ns) {
  if (!ns.length) return '<p class="muted pnempty">Ancora nessuna nota. Scrivi sopra la prima idea.</p>';
  return ns.map(n => {
    const [icn, lab] = KINDS[n.d.k] || KINDS.nota;
    const todo = n.d.k === 'todo';
    const open = openNote === n.id;
    const body = mdText(n.d.md || '').trim();
    return `<div class="pnote k-${esc(n.d.k || 'nota')} ${todo && n.d.done ? 'done' : ''} ${open ? 'open' : ''}" data-nid="${n.id}">
      <div class="pnrow">
        <button class="pkind needs-net" data-a="${todo ? 'ndone' : 'nkind'}" aria-label="${todo ? (n.d.done ? 'Segna da fare' : 'Segna fatta') : 'Tipo: ' + lab}" title="${todo ? (n.d.done ? 'Fatta' : 'Da fare') : lab}">${ic(todo && n.d.done ? 'check' : icn, 'sm')}</button>
        <input class="pnt" data-nt="${n.id}" value="${esc(n.d.t || '')}" aria-label="${lab}" placeholder="${lab}" ${ro() ? 'readonly' : ''}>
        <span class="pwhen">${n.created_at ? esc(fmtWhen(n.created_at)) : ''}</span>
        <button class="ib" data-a="nopen" aria-label="${open ? 'Chiudi i dettagli' : 'Dettagli'}" aria-expanded="${open}" title="Dettagli">${ic('chev', 'sm')}</button>
        <button class="ib needs-net" data-a="nmenu" aria-label="Azioni">${ic('more', 'sm')}</button>
      </div>
      ${!open && body ? `<div class="pnsnip">${esc(body.slice(0, 220))}</div>` : ''}
      ${open ? '<div class="pned"><div class="pntools"></div><div class="pnmd"></div></div>' : ''}
    </div>`;
  }).join('');
}

function updateDetail(p) {
  const el = P.el;
  const d = p.d;
  for (const [sel, k] of [['#pTitle', 'title'], ['#pDesc', 'desc']]) {
    const t = $(sel, el);
    if (document.activeElement !== t && t.value !== (d[k] || '')) { t.value = d[k] || ''; autosize(t); P.dirty[k] = false; }
  }
  const pr = $('#pProps', el);
  if (!pr.contains(document.activeElement)) pr.innerHTML = propsHTML(p);
  $('#pTagChips', el).innerHTML = (d.tags || []).map(x => `<span class="chip tag">#${esc(x)}<button class="needs-net" data-a="tag-rm" data-tag="${esc(x)}" aria-label="Togli il tag ${esc(x)}">${ic('close')}</button></span>`).join('');
  $('#pTagList', el).innerHTML = tagCounts().filter(([x]) => !(d.tags || []).includes(x)).map(([x]) => `<option value="${esc(x)}">`).join('');
  const ns = notesOf(p.id);
  $('#pNCount', el).textContent = ns.length || '';
  // Le note si ridisegnano solo se cambia qualcosa di visibile e non stai scrivendo in una di loro.
  const box = $('#pNotes', el);
  const sig = ns.map(n => [n.id, n.d.k, n.d.t, n.d.done, openNote === n.id ? '1' : mdText(n.d.md || '').slice(0, 220)].join('\u0001')).join('\u0002') + '|' + openNote + '|' + ro();
  const ae = document.activeElement;
  const typing = ae && box.contains(ae) && ae.closest('input,textarea,select,[contenteditable=true]');
  if (sig !== P.sig && !typing) {
    if (P.editor) { P.editor.flush(); P.editor = null; }
    P.sig = sig;
    box.innerHTML = notesHTML(ns);
    const n = openNote && store.get(openNote);
    const host = n && $(`[data-nid="${openNote}"] .pnmd`, box);
    if (host) {
      const nid = n.id;
      P.editor = new Editor(host, {
        md: n.d.md || '', small: true, readonly: ro(), ownerId: nid, placeholder: 'Dettagli in Markdown: elenchi, link, immagini…',
        onChange: md => { if (store.canWrite()) store.update(nid, dd => { dd.md = md; }); },
        onDraw: drawId => drawFor(nid, drawId),
        onOpenRef: openRef,
      });
      const tools = $(`[data-nid="${openNote}"] .pntools`, box);
      if (!ro()) { tools.innerHTML = toolbarHTML(true, 'inline'); $$('.etools', tools).forEach(b => P.editor.bindToolbar(b)); }
    }
  }
  $('#pMeta', el).textContent = `Creato ${fmtWhen(p.created_at)} · modificato ${fmtWhen(p.updated_at)}`;
  const crumb = $('.crumb', el);
  if (crumb) crumb.textContent = 'Progetti';
}

function onDetailChange(e, id) {
  const t = e.target;
  if (!store.canWrite()) return;
  if (t.dataset.fv) { const k = t.dataset.fv, v = t.value.trim(); store.update(id, d => { d.f = { ...(d.f || {}), [k]: v }; }); return; }
  if (t.dataset.pv) { const k = t.dataset.pv, v = t.value.trim(); store.update(id, d => { d[k] = v; }); return; }
  if (t.dataset.nt) { const v = t.value.trim(); const n = store.get(t.dataset.nt); if (n && v && v !== n.d.t) store.update(n.id, d => { d.t = v; }); }
}

async function onDetailClick(e, id) {
  const b = e.target.closest('[data-a]');
  if (!b || b.closest('.pnmd')) return;
  const nEl = b.closest('[data-nid]');
  const nid = nEl && nEl.dataset.nid;
  switch (b.dataset.a) {
    case 'back': history.state && history.state.znk ? history.back() : app.go({ proj: null }); break;
    case 'close': app.go({ proj: null }); break;
    case 'menu': projectMenu(id); break;
    case 'tag-rm': if (store.canWrite()) store.update(id, d => { d.tags = (d.tags || []).filter(x => x !== b.dataset.tag); }); break;
    case 'nopen': if (P && P.editor) P.editor.flush(); openNote = openNote === nid ? null : nid; P.sig = ''; app.render(); break;
    case 'ndone': if (store.canWrite()) store.update(nid, d => { d.done = !d.done; }); break;
    case 'nkind': case 'nmenu': noteMenu(nid); break;
  }
}

async function projectMenu(id) {
  const p = store.get(id);
  if (!p) return;
  const a = await choose('Progetto', [
    { label: 'Nuovo campo…', icon: 'plus', value: 'field', hint: 'Compare vuoto in tutti i progetti' },
    { label: 'Gestisci campi', icon: 'sliders', value: 'fields' },
    { label: 'Colore', icon: 'circle', value: 'color' },
    { label: 'Duplica progetto', icon: 'copy', value: 'dup' },
    { sep: true },
    { label: 'Elimina progetto', icon: 'trash', value: 'del', danger: true },
  ]);
  if (!a) return;
  if (!store.canWrite()) { toast('Offline: sola lettura.'); return; }
  if (a === 'field') newField();
  else if (a === 'fields') manageFields();
  else if (a === 'dup') duplicate(id);
  else if (a === 'del') removeProject(id);
  else if (a === 'color') {
    const c = await choose('Colore del progetto', COLORS.map(([v, l]) => ({ value: v || 'none', label: l, html: `<span class="pdot big" style="--pc:${v || 'var(--line)'}"></span><span>${esc(l)}</span>` })), { current: p.d.color || 'none' });
    if (c) store.update(id, d => { d.color = c === 'none' ? '' : c; });
  }
}
async function noteMenu(nid) {
  const n = store.get(nid);
  if (!n) return;
  const a = await choose(n.d.t || 'Nota', [
    ...Object.entries(KINDS).map(([k, [icn, l]]) => ({ label: l, icon: icn, value: 'k:' + k })),
    { sep: true },
    { label: 'Elimina', icon: 'trash', value: 'del', danger: true },
  ], { current: 'k:' + (n.d.k || 'nota') });
  if (!a || !store.canWrite()) return;
  if (a.startsWith('k:')) { store.update(nid, d => { d.k = a.slice(2); }); return; }
  if (a === 'del' && await confirmDialog('Eliminare la nota?', `«${esc(n.d.t || '')}» sarà eliminata.`, { ok: 'Elimina', danger: true })) {
    if (openNote === nid) { openNote = null; if (P) P.editor = null; }
    await store.trash(nid);
    toast('Nota eliminata', 'Annulla', () => store.restore(nid));
  }
}

// ---------- ricerca generale ----------
export function searchResults(terms) {
  const out = [];
  for (const p of projects()) {
    const h = hay(p);
    if (terms.length && !terms.every(t => h.includes(t))) continue;
    out.push(p);
  }
  return out;
}
