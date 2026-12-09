// CRM › Catalogo: prodotti, linee (categorie) e listini, condivisi e cifrati (crm-shared.js).
// Chi ha «gestione catalogo» modifica; gli agenti vedono i prodotti e solo i listini assegnati a loro.
// Listino generale: prezzo e sconto massimo per voce. Listino cliente: prezzo dedicato, senza sconto.
import { ic } from './icons.js';
import { $, $$, esc, sheet, closeOverlay, confirmDialog, promptDialog, toast, pickFile } from './ui.js';
import { app } from './ctx.js';
import * as people from './people.js';
import { readTable } from './sheet.js';
import { ro, go, norm, num, eur2, fmtN, canCatalog, crmInfo, personName, isManager } from './crm-core.js';
import { sAll, sGet, sPut, sDel, assign, keyState, keyErr, ready } from './crm-shared.js';

// ---------- dati ----------
export const categories = () => sAll('category').sort((a, b) => (a.d.name || '').localeCompare(b.d.name || '', 'it'));
export const products = () => sAll('product').sort((a, b) => String(a.d.code || a.d.name || '').localeCompare(String(b.d.code || b.d.name || ''), 'it', { numeric: true }));
export const pricelists = () => sAll('pricelist').sort((a, b) => Number(a.d.type === 'cust') - Number(b.d.type === 'cust') || (a.d.name || '').localeCompare(b.d.name || '', 'it'));
export const catName = id => { const c = sGet(id); return c ? c.d.name : ''; };
const today = () => new Date().toISOString().slice(0, 10);
const valid = pl => (!pl.d.from || pl.d.from <= today()) && (!pl.d.to || pl.d.to >= today());
const digits = v => String(v || '').replace(/\D/g, '');
/** Il listino cliente vale per l'azienda se codice cliente o P. IVA coincidono. */
export function custMatch(pl, co) {
  if (!co || !co.d || pl.d.type !== 'cust') return false;
  const c = pl.d.cust || {};
  return (c.code && co.d.code && norm(c.code) === norm(co.d.code)) || (c.piva && co.d.piva && digits(c.piva) === digits(co.d.piva)) || (!c.code && !c.piva && c.name && norm(c.name) === norm(co.d.name));
}
/** Listini utilizzabili per un'azienda: prima quelli del cliente, poi i generali assegnati. */
export function listsFor(co) {
  const all = pricelists().filter(valid);
  return [...all.filter(pl => custMatch(pl, co)), ...all.filter(pl => pl.d.type !== 'cust')];
}
/** Prezzo di un prodotto: { price, max, pl, cust } dal listino indicato (o dal migliore), oppure il prezzo base. */
export function priceFor(pid, co, plId) {
  const ls = listsFor(co);
  const pick = pl => { const r = (pl.d.rows || []).find(x => x.p === pid); return r ? { price: +r.price || 0, max: pl.d.type === 'cust' ? 0 : (+r.max || 0), pl: pl.id, plName: pl.d.name, cust: pl.d.type === 'cust' } : null; };
  if (plId) { const pl = ls.find(x => x.id === plId); const r = pl && pick(pl); if (r) return r; }
  for (const pl of ls) { const r = pick(pl); if (r) return r; }
  const p = sGet(pid);
  return { price: p ? +p.d.price || 0 : 0, max: 0, pl: null, plName: 'Prezzo base', cust: false };
}
export const prodLabel = p => p ? [p.d.code, p.d.name].filter(Boolean).join(' · ') : 'Prodotto non più a catalogo';

// ---------- pagina ----------
const T = { tab: 'prod', q: '', cat: '' };
let pageEl = null;
function keyBanner() {
  const st = keyState();
  if (st === 'ok') return '';
  if (st === 'wait') return `<div class="ccard cwarn">${ic('lock', 'sm')} <b>In attesa della chiave del CRM.</b> I dati condivisi (catalogo, listini, obiettivi) sono cifrati: la chiave te la consegna da solo il browser di un collega che usa già il CRM, appena apre l'app. Riprova tra poco.</div>`;
  if (st === 'err') return `<div class="ccard cwarn">${ic('lock', 'sm')} <b>Chiave del CRM non disponibile:</b> ${esc(keyErr())}</div>`;
  return `<div class="ccard cwarn">Collegati a internet per aprire i dati condivisi del CRM.</div>`;
}
export { keyBanner };

export function renderCatalog(el, id) {
  pageEl = el;
  if (!el._bound) bind(el);
  if (id && sGet(id) && sGet(id).kind === 'pricelist') { T.tab = 'list'; return renderList(el, id); }
  const sig = JSON.stringify([T, keyState(), canCatalog(), sAll('product').length, sAll('category').map(c => c.d.name), products().map(p => p.rev + p.id), pricelists().map(p => p.id + p.rev + (p.acl || []).join()), app.desk]);
  if (el._sig === sig && el._mode === 'cat') return;
  el._sig = sig; el._mode = 'cat';
  const cat = canCatalog() && !ro();
  const a = document.activeElement, refocus = a && a.dataset && a.dataset.q !== undefined;
  el.innerHTML = `<div class="scroll"><div class="cpagein">
    <h2>${ic('box')}Catalogo<span class="sp"></span><span class="cseg"><button data-tab="prod" aria-pressed="${T.tab === 'prod'}">Prodotti</button><button data-tab="list" aria-pressed="${T.tab === 'list'}">Listini</button></span></h2>
    ${keyBanner()}
    ${ready() ? (T.tab === 'prod' ? prodHTML(cat) : listsHTML(cat)) : ''}
  </div></div>`;
  if (refocus) { const q = $('[data-q]', el); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }
}

function prodHTML(cat) {
  const k = norm(T.q);
  const all = products();
  const vis = all.filter(p => (!T.cat || p.d.cat === T.cat) && (!k || norm([p.d.code, p.d.name, p.d.desc, catName(p.d.cat)].join(' ')).includes(k)));
  return `<div class="ctools"><label class="tfind">${ic('search', 'sm')}<input type="search" data-q value="${esc(T.q)}" placeholder="Cerca codice o prodotto" autocomplete="off"></label>
      <select class="ysel" data-catf><option value="">Tutte le linee</option>${categories().map(c => `<option value="${c.id}"${T.cat === c.id ? ' selected' : ''}>${esc(c.d.name)}</option>`).join('')}</select>
      ${cat ? `<button class="btn primary small needs-net" data-a="newp">${ic('plus', 'sm')}Prodotto</button><button class="btn ghost small needs-net" data-a="cats">Linee</button><button class="btn ghost small needs-net" data-a="impp">${ic('upload', 'sm')}Importa</button>` : ''}</div>
    <p class="muted">${all.length ? `${vis.length === all.length ? all.length : vis.length + ' di ' + all.length} prodotti` : (cat ? 'Nessun prodotto: aggiungili con «Prodotto» o importali da Excel.' : 'Il catalogo è vuoto.')}</p>
    ${vis.length ? `<table class="ctable stack"><thead><tr><th>Codice</th><th>Prodotto</th><th>Linea</th><th>U.M.</th><th class="n">Prezzo base</th></tr></thead><tbody>
      ${vis.slice(0, 500).map(p => `<tr data-prod="${p.id}" class="${p.d.off ? 'muted' : ''}"><td data-l="Codice">${esc(p.d.code || '')}</td><td data-l="Prodotto"><b>${esc(p.d.name || '')}</b>${p.d.off ? ' <small>(fuori catalogo)</small>' : ''}</td><td data-l="Linea">${esc(catName(p.d.cat))}</td><td data-l="U.M.">${esc(p.d.unit || '')}</td><td class="n" data-l="Prezzo">${eur2(p.d.price)}</td></tr>`).join('')}
      </tbody></table>${vis.length > 500 ? '<p class="muted">Mostro i primi 500: affina la ricerca.</p>' : ''}` : ''}`;
}

function listsHTML(cat) {
  const ls = pricelists();
  const mgr = isManager();
  return `<div class="ctools">${cat ? `<button class="btn primary small needs-net" data-a="newl" data-t="gen">${ic('plus', 'sm')}Listino generale</button><button class="btn ghost small needs-net" data-a="newl" data-t="cust">${ic('plus', 'sm')}Listino cliente</button>` : ''}</div>
    <p class="muted">${cat ? 'Nei listini generali fissi prezzo e sconto massimo per ogni voce; l\'agente può scontare solo fin lì. Nei listini cliente il prezzo è già quello dedicato: niente sconto.' : mgr ? 'Vedi i listini assegnati a te e alla tua squadra; puoi assegnarli ai tuoi agenti.' : 'Vedi i listini che il responsabile ti ha assegnato.'}</p>
    ${ls.length ? `<div class="cplgrid">${ls.map(pl => `<button class="ccard cpl" data-pl="${pl.id}"><span class="cplt">${pl.d.type === 'cust' ? ic('bld', 'sm') + 'Cliente' : ic('euro', 'sm') + 'Generale'}${valid(pl) ? '' : ' · <em>non valido oggi</em>'}</span>
      <b>${esc(pl.d.name || 'Senza nome')}</b>
      <small>${(pl.d.rows || []).length} voci${pl.d.from || pl.d.to ? ` · ${pl.d.from ? 'dal ' + esc(fd(pl.d.from)) : ''} ${pl.d.to ? 'al ' + esc(fd(pl.d.to)) : ''}` : ''}</small>
      <small>${(pl.acl || []).length ? 'Assegnato a ' + esc(pl.acl.map(personName).join(', ')) : 'Non assegnato'}</small></button>`).join('')}</div>`
    : `<div class="empty"><b>Nessun listino</b>${cat ? 'Crea un listino generale o un listino dedicato a un cliente.' : 'Nessun listino assegnato a te.'}</div>`}`;
}
const fd = s => { const [y, m, d] = String(s).split('-'); return d ? `${d}/${m}/${y}` : s; };

// ---------- listino aperto ----------
const L = { id: null, d: null, dirty: false, t: null, addq: '' };
function renderList(el, id) {
  const pl = sGet(id);
  if (L.id !== id) { flushList(); L.id = id; L.d = structuredClone(pl.d); L.dirty = false; }
  else if (!L.dirty) L.d = structuredClone(pl.d);
  const sig = JSON.stringify([id, pl.rev, pl.acl, L.d, keyState(), products().length]);
  if (el._sig === sig && el._mode === 'pl') return;
  el._sig = sig; el._mode = 'pl';
  const cat = canCatalog() && !ro();
  const d = L.d, cust = d.type === 'cust';
  const who = crmInfo() ? crmInfo().people.filter(p => cat || (crmInfo().team || []).includes(p.id)) : [];
  const canAssign = !ro() && (cat || isManager());
  const rows = d.rows || [];
  const keep = document.activeElement && el.contains(document.activeElement) ? [document.activeElement.dataset.r, document.activeElement.dataset.c, document.activeElement.dataset.lf] : null;
  el.innerHTML = `<div class="topbar cdtop"><button class="ib" data-a="plback" aria-label="Indietro">${ic('back')}</button><div class="grow"><div class="crumb">Catalogo › Listini</div></div>
      ${cat ? `<button class="ib needs-net" data-a="pldel" aria-label="Elimina listino" title="Elimina listino">${ic('trash')}</button>` : ''}</div>
    <div class="scroll"><div class="cpagein">
    <input class="ctitle" data-lf="name" value="${esc(d.name || '')}" placeholder="Nome del listino"${cat ? '' : ' disabled'}>
    <div class="cgrid" style="margin:10px 0">
      <label class="cfield"><span>Tipo</span><input class="field-in" value="${cust ? 'Listino cliente (prezzi dedicati, senza sconto)' : 'Listino generale'}" disabled></label>
      ${cust ? `<label class="cfield"><span>Cliente</span><input class="field-in" data-lf="cust.name" list="plCos" value="${esc((d.cust || {}).name || '')}" placeholder="Ragione sociale"${cat ? '' : ' disabled'}></label>
        <label class="cfield"><span>Codice cliente</span><input class="field-in" data-lf="cust.code" value="${esc((d.cust || {}).code || '')}"${cat ? '' : ' disabled'}></label>
        <label class="cfield"><span>P. IVA</span><input class="field-in" data-lf="cust.piva" value="${esc((d.cust || {}).piva || '')}"${cat ? '' : ' disabled'}></label>
        <datalist id="plCos">${people.companies().map(c => `<option value="${esc(c.d.name)}">`).join('')}</datalist>` : ''}
      <label class="cfield"><span>Valido dal</span><input class="field-in" type="date" data-lf="from" value="${esc(d.from || '')}"${cat ? '' : ' disabled'}></label>
      <label class="cfield"><span>Valido al</span><input class="field-in" type="date" data-lf="to" value="${esc(d.to || '')}"${cat ? '' : ' disabled'}></label>
    </div>
    ${cust ? '<p class="muted">Vale per l\'azienda che ha lo stesso codice cliente o la stessa P. IVA nella rubrica dell\'agente.</p>' : ''}
    <div class="ccard"><h3>Assegnato a</h3>${who.length ? `<div class="cchips" style="padding:0">${who.map(p => `<label class="chip list"><input type="checkbox" data-asg="${p.id}"${(pl.acl || []).includes(p.id) ? ' checked' : ''}${canAssign ? '' : ' disabled'}> ${esc(p.name)}</label>`).join('')}</div>` : '<p class="muted">Nessun agente da assegnare.</p>'}</div>
    <div class="ccard"><h3>Voci <span class="muted">${rows.length}</span></h3>
      ${cat ? `<div class="ctools"><label class="tfind">${ic('plus', 'sm')}<input data-addp list="plProds" placeholder="Aggiungi prodotto: codice o nome" autocomplete="off"></label>
        <select class="ysel" data-addcat><option value="">+ tutta una linea…</option>${categories().map(c => `<option value="${c.id}">${esc(c.d.name)}</option>`).join('')}</select>
        <button class="btn ghost small" data-a="bulk">Prezzi da base ±%</button>${cust ? '' : '<button class="btn ghost small" data-a="bulkmax">Sconto max a tutte</button>'}</div>
        <datalist id="plProds">${products().filter(p => !rows.some(r => r.p === p.id)).slice(0, 2000).map(p => `<option value="${esc(prodLabel(p))}">`).join('')}</datalist>` : ''}
      ${rows.length ? `<table class="ctable stack"><thead><tr><th>Prodotto</th><th class="n">Base</th><th class="n">Prezzo listino</th>${cust ? '' : '<th class="n">Sconto max %</th>'}${cat ? '<th></th>' : ''}</tr></thead><tbody>
        ${rows.map((r, i) => { const p = sGet(r.p); return `<tr><td data-l="Prodotto">${esc(prodLabel(p))}</td><td class="n" data-l="Base">${p ? eur2(p.d.price) : '—'}</td>
          <td class="n" data-l="Prezzo">${cat ? `<input class="cnum" data-r="${i}" data-c="price" inputmode="decimal" value="${esc(fmtN(r.price))}">` : eur2(r.price)}</td>
          ${cust ? '' : `<td class="n" data-l="Sconto max">${cat ? `<input class="cnum" data-r="${i}" data-c="max" inputmode="decimal" value="${esc(fmtN(r.max || 0))}">` : fmtN(r.max || 0) + '%'}</td>`}
          ${cat ? `<td><button class="ib" data-rm="${i}" aria-label="Togli">${ic('close')}</button></td>` : ''}</tr>`; }).join('')}</tbody></table>` : '<p class="muted">Nessuna voce.</p>'}
    </div></div></div>`;
  if (keep) { const n = keep[2] ? $(`[data-lf="${keep[2]}"]`, el) : $(`[data-r="${keep[0]}"][data-c="${keep[1]}"]`, el); if (n) n.focus(); }
}
function markDirty() {
  L.dirty = true;
  clearTimeout(L.t);
  L.t = setTimeout(flushList, 800);
}
export function flushList() {
  clearTimeout(L.t);
  if (!L.id || !L.dirty) return;
  const id = L.id, d = structuredClone(L.d);
  L.dirty = false;
  sPut([{ id, kind: 'pricelist', d }]).catch(e => toast(e.message));
}

// ---------- eventi ----------
function bind(el) {
  el._bound = true;
  el._flush = flushList;
  el.addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.q !== undefined) { T.q = t.value; clearTimeout(el._qt); el._qt = setTimeout(() => { el._sig = null; renderCatalog(el, null); }, 150); return; }
    if (t.dataset.lf && L.id) { const f = t.dataset.lf; if (f.startsWith('cust.')) { L.d.cust = L.d.cust || {}; L.d.cust[f.slice(5)] = t.value; } else L.d[f] = t.value; markDirty(); }
    if (t.dataset.r !== undefined && L.id) { const r = L.d.rows[+t.dataset.r]; if (r) { r[t.dataset.c] = num(t.value); markDirty(); } }
  });
  el.addEventListener('change', async e => {
    const t = e.target;
    if (t.dataset.catf !== undefined) { T.cat = t.value; el._sig = null; renderCatalog(el, null); }
    if (t.dataset.lf === 'cust.name' && L.id) {
      const co = people.findCompany(t.value);
      if (co) { L.d.cust = { ...(L.d.cust || {}), name: co.d.name, code: (L.d.cust || {}).code || co.d.code || '', piva: (L.d.cust || {}).piva || co.d.piva || '' }; markDirty(); el._sig = null; renderList(el, L.id); }
    }
    if (t.dataset.asg) {
      const pl = sGet(L.id); if (!pl) return;
      const set = new Set(pl.acl || []);
      if (t.checked) set.add(+t.dataset.asg); else set.delete(+t.dataset.asg);
      try { await assign(L.id, [...set]); } catch (err) { toast(err.message); t.checked = !t.checked; }
    }
    if (t.dataset.addp !== undefined && t.value.trim()) {
      const k = norm(t.value);
      t.value = '';
      const p = products().find(x => norm(prodLabel(x)) === k) || products().find(x => norm(x.d.code) === k) || products().find(x => norm(prodLabel(x)).includes(k));
      if (!p) { toast('Prodotto non trovato.'); return; }
      L.d.rows = L.d.rows || [];
      if (!L.d.rows.some(r => r.p === p.id)) L.d.rows.push({ p: p.id, price: +p.d.price || 0, max: 0 });
      markDirty(); el._sig = null; renderList(el, L.id);
      setTimeout(() => { const n = $('[data-addp]', el); if (n) n.focus(); }, 0);
    }
    if (t.dataset.addcat !== undefined && t.value) {
      L.d.rows = L.d.rows || [];
      let n = 0;
      for (const p of products().filter(x => x.d.cat === t.value && !x.d.off)) if (!L.d.rows.some(r => r.p === p.id)) { L.d.rows.push({ p: p.id, price: +p.d.price || 0, max: 0 }); n++; }
      toast(`${n} prodotti aggiunti.`);
      markDirty(); el._sig = null; renderList(el, L.id);
    }
  });
  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-tab],[data-a],[data-prod],[data-pl],[data-rm]');
    if (!b) return;
    if (b.dataset.tab) { T.tab = b.dataset.tab; el._sig = null; return renderCatalog(el, null); }
    if (b.dataset.pl) return go({ cid: b.dataset.pl });
    if (b.dataset.prod) return editProduct(sGet(b.dataset.prod));
    if (b.dataset.rm !== undefined) { L.d.rows.splice(+b.dataset.rm, 1); markDirty(); el._sig = null; return renderList(el, L.id); }
    const a = b.dataset.a;
    if (a === 'plback') { flushList(); T.tab = 'list'; return go({ cid: null }); }
    if (ro()) return;
    if (a === 'newp') return editProduct(null);
    if (a === 'cats') return editCats();
    if (a === 'impp') return importProducts();
    if (a === 'newl') {
      const cust = b.dataset.t === 'cust';
      const [id] = await sPut([{ kind: 'pricelist', d: { name: cust ? 'Listino cliente' : 'Nuovo listino', type: cust ? 'cust' : 'gen', cust: cust ? { name: '', code: '', piva: '' } : null, from: '', to: '', rows: [] }, acl: [] }]);
      return go({ cid: id });
    }
    if (a === 'pldel') {
      if (!await confirmDialog('Eliminare il listino?', 'Gli agenti non lo vedranno più. Le opportunità già fatte tengono i loro prezzi.', { ok: 'Elimina', danger: true })) return;
      L.dirty = false; const id = L.id; L.id = null;
      await sDel(id, 'pricelist'); T.tab = 'list'; return go({ cid: null });
    }
    if (a === 'bulk') {
      const r0 = await promptDialog('Prezzi da prezzo base', { label: 'Più o meno questa percentuale (es. -10 = 10% in meno)', value: '0', ok: 'Applica', type: 'text' });
      if (!r0) return;
      const pc = num(r0.value);
      for (const r of L.d.rows || []) { const p = sGet(r.p); if (p) r.price = Math.round((+p.d.price || 0) * (1 + pc / 100) * 100) / 100; }
      markDirty(); el._sig = null; renderList(el, L.id);
    }
    if (a === 'bulkmax') {
      const r0 = await promptDialog('Sconto massimo per tutte le voci', { label: 'Percentuale', value: '10', ok: 'Applica' });
      if (!r0) return;
      for (const r of L.d.rows || []) r.max = Math.max(0, Math.min(100, num(r0.value)));
      markDirty(); el._sig = null; renderList(el, L.id);
    }
  });
}

function editProduct(p) {
  const cat = canCatalog() && !ro();
  const d = p ? p.d : { code: '', name: '', cat: '', unit: 'pz', price: 0, desc: '' };
  const dis = cat ? '' : ' disabled';
  const s = sheet(`<h3>${p ? esc(prodLabel(p)) : 'Nuovo prodotto'}</h3>
    <div class="cgrid">
      <label class="cfield"><span>Codice</span><input class="field-in" id="ppC" value="${esc(d.code || '')}"${dis}></label>
      <label class="cfield"><span>Nome</span><input class="field-in" id="ppN" value="${esc(d.name || '')}"${dis}></label>
      <label class="cfield"><span>Linea di prodotto</span><select class="field-in" id="ppK"${dis}><option value="">—</option>${categories().map(c => `<option value="${c.id}"${d.cat === c.id ? ' selected' : ''}>${esc(c.d.name)}</option>`).join('')}</select></label>
      <label class="cfield"><span>Unità di misura</span><input class="field-in" id="ppU" value="${esc(d.unit || '')}"${dis}></label>
      <label class="cfield"><span>Prezzo base €</span><input class="field-in" id="ppP" inputmode="decimal" value="${esc(fmtN(d.price))}"${dis}></label>
      <label class="cfield"><span>Fuori catalogo</span><label class="check-line"><input type="checkbox" id="ppO"${d.off ? ' checked' : ''}${dis}> non più vendibile</label></label>
      <label class="cfield wide"><span>Descrizione</span><textarea class="field-in" id="ppD" rows="3"${dis}>${esc(d.desc || '')}</textarea></label>
    </div>
    <div class="row-btns">${cat && p ? '<button class="btn ghost" data-del style="margin-right:auto;color:var(--danger)">Elimina</button>' : ''}<button class="btn ghost" data-x>${cat ? 'Annulla' : 'Chiudi'}</button>${cat ? '<button class="btn primary" data-ok>Salva</button>' : ''}</div>`, { label: 'Prodotto', wide: true });
  $('[data-x]', s).onclick = closeOverlay;
  if (!cat) return;
  $('[data-ok]', s).onclick = async () => {
    const nd = { ...d, code: $('#ppC', s).value.trim(), name: $('#ppN', s).value.trim(), cat: $('#ppK', s).value, unit: $('#ppU', s).value.trim(), price: num($('#ppP', s).value), off: $('#ppO', s).checked, desc: $('#ppD', s).value };
    if (!nd.name && !nd.code) { $('#ppN', s).focus(); return; }
    const dup = products().find(x => x.id !== (p && p.id) && nd.code && norm(x.d.code) === norm(nd.code));
    if (dup) { toast('Esiste già un prodotto con questo codice.'); return; }
    try { await sPut([{ id: p ? p.id : undefined, kind: 'product', d: nd }]); closeOverlay(); } catch (e) { toast(e.message); }
  };
  const del = $('[data-del]', s);
  if (del) del.onclick = async () => {
    closeOverlay();
    if (!await confirmDialog('Eliminare il prodotto?', 'Meglio segnarlo «fuori catalogo» se è già in listini o opportunità.', { ok: 'Elimina', danger: true })) return;
    await sDel(p.id, 'product');
  };
}

function editCats() {
  const draw = () => {
    const s = sheet(`<h3>Linee di prodotto</h3><p class="muted">Servono a filtrare il catalogo e per gli obiettivi di budget per linea.</p>
      <div class="cppl">${categories().map(c => `<div class="cpr"><input class="field-in" data-cn="${c.id}" value="${esc(c.d.name)}"><button class="ib" data-cdel="${c.id}" aria-label="Elimina">${ic('trash')}</button></div>`).join('') || '<p class="muted">Nessuna linea.</p>'}</div>
      <div class="ctools" style="margin-top:10px"><input class="field-in" id="cnNew" placeholder="Nuova linea"><button class="btn primary small" data-add>Aggiungi</button></div>
      <div class="row-btns"><button class="btn ghost" data-x>Chiudi</button></div>`, { label: 'Linee' });
    $('[data-x]', s).onclick = closeOverlay;
    $('[data-add]', s).onclick = async () => { const v = $('#cnNew', s).value.trim(); if (!v) return; await sPut([{ kind: 'category', d: { name: v } }]); closeOverlay(); draw(); };
    s.addEventListener('change', async e => { const id = e.target.dataset.cn; if (id && e.target.value.trim()) await sPut([{ id, kind: 'category', d: { ...sGet(id).d, name: e.target.value.trim() } }]); });
    s.addEventListener('click', async e => { const b = e.target.closest('[data-cdel]'); if (!b) return; if (products().some(p => p.d.cat === b.dataset.cdel)) { toast('Ci sono prodotti in questa linea: spostali prima.'); return; } await sDel(b.dataset.cdel, 'category'); closeOverlay(); draw(); });
  };
  draw();
}

/** Prodotti da Excel/CSV: codice, nome, linea, U.M., prezzo, descrizione. Stesso codice = aggiornamento. */
async function importProducts() {
  const [f] = await pickFile('.xlsx,.csv,.txt');
  if (!f) return;
  let rows;
  try { const sh = (await readTable(f)).filter(s => s.rows.length); rows = sh[0].rows; } catch (e) { toast(e.message); return; }
  const hi = Math.max(0, rows.slice(0, 10).findIndex(r => r.filter(x => String(x).trim()).length >= 2));
  const H = rows[hi].map(x => norm(x));
  const col = (...w) => H.findIndex(h => w.some(x => h === x || h.startsWith(x)));
  const iC = col('codice', 'cod', 'code', 'sku', 'articolo'), iN = col('descrizione', 'prodotto', 'nome', 'name', 'denominazione'), iK = col('linea', 'categoria', 'famiglia', 'gruppo', 'category');
  const iU = col('u.m', 'um', 'unita', 'unit'), iP = col('prezzo', 'listino', 'price', 'importo'), iD = col('note', 'dettagli', 'descrizione estesa');
  if (iN < 0 && iC < 0) { toast('Non trovo le colonne codice o descrizione.'); return; }
  const data = rows.slice(hi + 1).filter(r => (iC >= 0 && String(r[iC] || '').trim()) || (iN >= 0 && String(r[iN] || '').trim()));
  if (!await confirmDialog('Importare i prodotti?', `${data.length} righe da «${esc(f.name)}». Colonne: ${[iC >= 0 && 'codice', iN >= 0 && 'nome', iK >= 0 && 'linea', iU >= 0 && 'U.M.', iP >= 0 && 'prezzo'].filter(Boolean).join(', ')}. I prodotti con lo stesso codice vengono aggiornati.`, { ok: 'Importa' })) return;
  const cats = new Map(categories().map(c => [norm(c.d.name), c.id]));
  const newCats = [];
  for (const r of data) { const k = iK >= 0 ? String(r[iK] || '').trim() : ''; if (k && !cats.has(norm(k))) { const id = crypto.randomUUID(); cats.set(norm(k), id); newCats.push({ id, kind: 'category', d: { name: k } }); } }
  const byCode = new Map(products().filter(p => p.d.code).map(p => [norm(p.d.code), p]));
  const ops = data.map(r => {
    const code = iC >= 0 ? String(r[iC] || '').trim() : '';
    const ex = code ? byCode.get(norm(code)) : null;
    const d = { ...(ex ? ex.d : {}), code, name: iN >= 0 ? String(r[iN] || '').trim() : (ex ? ex.d.name : ''), cat: iK >= 0 && String(r[iK] || '').trim() ? cats.get(norm(r[iK])) : (ex ? ex.d.cat : ''), unit: iU >= 0 ? String(r[iU] || '').trim() : (ex ? ex.d.unit : 'pz'), price: iP >= 0 ? num(r[iP]) : (ex ? ex.d.price : 0) };
    if (iD >= 0 && iD !== iN) d.desc = String(r[iD] || '');
    return { id: ex ? ex.id : undefined, kind: 'product', d };
  });
  try { await sPut([...newCats, ...ops]); toast(`${ops.length} prodotti importati.`); } catch (e) { toast(e.message); }
}
