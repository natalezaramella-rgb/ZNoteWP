// CRM › organigramma, obiettivi e squadra.
//
// - Ogni agente con un superiore pubblica una «copia per i superiori» (elemento condiviso 'sh', cifrato con la
//   chiave di gruppo; il sito la fa leggere solo a lui e a chi gli sta sopra) con appuntamenti recenti e futuri e
//   opportunità dell'anno in corso e del precedente.
// - Il superiore dà a ogni agente un obiettivo annuo (elemento 'budget', acl = agente): totale e, facoltativi,
//   per linea di prodotto (categoria del catalogo) e per il totale dei progetti.
// - Obiettivi: l'agente vede il suo raggiungimento; Squadra: il superiore vede la classifica e, con un clic,
//   il dettaglio dell'agente (obiettivi per voce, opportunità, agenda, listini assegnati).
import { ic } from './icons.js';
import { esc, sheet, closeOverlay, toast } from './ui.js';
import * as store from './store.js';
import { app } from './ctx.js';
import { ro, crmInfo, myId, isManager, personName, go, eur, kEur, num, fmtN } from './crm-core.js';
import { sAll, sGet, sPut, assign, ready, onShared } from './crm-shared.js';
import { categories, products, pricelists, keyBanner } from './crm-catalog.js';
import { STAGES, appts, opps, oppValue, oppYear, todayIso, fdate, extraToday, TYPES } from './crm-sales.js';

const WON = 4, LOST = 5;
const DEF_PROB = [10, 25, 40, 60, 100, 0];
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); const x = new Date(y, m - 1, d + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const coName = id => { const c = id ? store.get(id) : null; return c && c.d ? c.d.name : ''; };
const lineTot = l => Math.round((+l.qty || 0) * (+l.price || 0) * (100 - (+l.disc || 0))) / 100;

// ---------- dati in forma comune (miei o dalla copia condivisa) ----------
function myOpps() {
  const pc = new Map(products().map(p => [p.id, p.d.cat || '']));
  const y = new Date().getFullYear();
  return opps().filter(o => oppYear(o) >= y - 1 || (o.d.stage || 0) < WON).map(o => ({
    id: o.id, title: o.d.title || '', co: coName(o.d.co), stage: o.d.stage || 0, prob: o.d.prob ?? DEF_PROB[o.d.stage || 0],
    due: o.d.due || '', dc: o.d.dc || '', year: oppYear(o), value: oppValue(o),
    lines: (o.d.lines || []).map(l => ({ t: l.t, cat: l.t === 'p' ? pc.get(l.p) || '' : '', tot: lineTot(l) })),
  }));
}
function myAppts() {
  const t = todayIso(), from = addDays(t, -90), to = addDays(t, 60);
  return appts().filter(a => a.d.date >= from && a.d.date <= to).map(a => {
    const c = a.d.co ? store.get(a.d.co) : null;
    return { id: a.id, co: c && c.d ? c.d.name : '', city: c && c.d ? c.d.city || '' : '', title: a.d.title || '', type: a.d.type || 'visita', date: a.d.date, time: a.d.time || '', st: a.d.st, outcome: a.d.st === 'done' ? a.d.outcome || '' : '', next: a.d.next || '' };
  });
}
const shOf = uid => sGet('sh-' + uid);
const dataOf = uid => uid === myId() ? { opps: myOpps(), appts: myAppts(), at: null } : ((shOf(uid) || {}).d || null);
export const budgetId = (uid, y) => `bud-${uid}-${y}`;
export const budgetOf = (uid, y) => { const b = sGet(budgetId(uid, y)); return b && b.d ? b.d : null; };

/** Raggiungimento dell'anno: vinto totale, per linea, progetti. */
export function achieved(data, y) {
  const won = ((data && data.opps) || []).filter(o => o.stage === WON && o.year === y);
  const r = { total: 0, cats: {}, proj: 0, n: won.length };
  for (const o of won) {
    r.total += o.value;
    for (const l of o.lines || []) {
      if (l.t === 'p' && l.cat) r.cats[l.cat] = (r.cats[l.cat] || 0) + l.tot;
      if (l.t === 'j') r.proj += l.tot;
    }
  }
  return r;
}
function pipeOf(data) {
  const open = ((data && data.opps) || []).filter(o => o.stage < WON);
  return { open: open.reduce((a, o) => a + o.value, 0), weighted: open.reduce((a, o) => a + o.value * (o.prob ?? 0) / 100, 0), n: open.length };
}
const pct = (v, b) => b > 0 ? Math.round(v / b * 100) : null;
const goals = (b, a) => {
  if (!b) return [];
  const out = [{ k: 'total', l: 'Totale', v: a.total, b: +b.total || 0 }];
  for (const [c, amt] of Object.entries(b.cats || {})) if (+amt > 0) { const cc = sGet(c); out.push({ k: c, l: cc && cc.d ? cc.d.name : 'Linea eliminata', v: a.cats[c] || 0, b: +amt }); }
  if (+b.proj > 0) out.push({ k: 'proj', l: 'Progetti', v: a.proj, b: +b.proj });
  return out;
};
const bar = (v, b) => { const p = pct(v, b); const w = Math.min(100, p || 0); return `<div class="cgoal"><div class="cbarp"><i style="width:${w}%;background:var(--${p >= 100 ? 's2' : p >= 60 ? 's4' : 's1'})"></i></div><b>${p === null ? '—' : p + '%'}</b></div>`; };
const goalRows = (b, a) => goals(b, a).map(g => `<div class="cgoalrow"><span><b>${esc(g.l)}</b><small>${eur(g.v)} su ${eur(g.b)}${g.b > g.v ? ` · mancano ${eur(g.b - g.v)}` : ''}</small></span>${bar(g.v, g.b)}</div>`).join('');

// ---------- pubblicazione della copia per i superiori ----------
let pubSig = '', pubAt = 0, pubBusy = false;
async function publish() {
  const ci = crmInfo();
  if (!ci || !ci.boss || !ready() || ro() || pubBusy || !store.S.space) return;
  const d = { opps: myOpps(), appts: myAppts() };
  const sig = JSON.stringify(d);
  if (sig === pubSig || Date.now() - pubAt < 20000) return;
  pubBusy = true;
  try { await sPut([{ id: 'sh-' + ci.id, kind: 'sh', d: { ...d, at: new Date().toISOString() } }]); pubSig = sig; } catch (e) { console.warn('CRM copia superiori', e); } finally { pubBusy = false; pubAt = Date.now(); }
}
setInterval(() => { publish().catch(() => {}); }, 10000);
export const _publish = () => { pubAt = 0; return publish(); };

// ---------- Obiettivi (agente) ----------
const OB = { year: new Date().getFullYear() };
const years = () => { const y = new Date().getFullYear(); return [y + 1, y, y - 1]; };
const ysel = (v, attr) => `<select class="ysel" ${attr}>${years().map(y => `<option${y === v ? ' selected' : ''}>${y}</option>`).join('')}</select>`;
export function renderGoals(el) {
  const me = myId(), y = OB.year;
  const b = budgetOf(me, y), a = achieved(dataOf(me), y), p = pipeOf(dataOf(me));
  const sig = JSON.stringify([y, b, a, p, ready()]);
  if (el._sig === sig) return; el._sig = sig;
  if (!el._bound) { el._bound = true; el.addEventListener('change', e => { if (e.target.dataset.oby !== undefined) { OB.year = +e.target.value; el._sig = null; renderGoals(el); } }); el.addEventListener('click', e => { const t = e.target.closest('[data-go]'); if (t) go({ cv: t.dataset.go, cid: null }); }); }
  const g = goals(b, a);
  el.innerHTML = `<div class="scroll"><div class="cpagein">
    <h2>${ic('target')}Obiettivi ${ysel(y, 'data-oby')}</h2>${keyBanner()}
    <div class="ckpis"><div class="ckpi"><small>Vinto nel ${y}</small><b>${kEur(a.total)}</b><span>${a.n} opportunità</span></div>
      <div class="ckpi"><small>Obiettivo</small><b>${b && +b.total ? kEur(+b.total) : '—'}</b><span>${b && +b.total ? (pct(a.total, +b.total) + '% raggiunto') : 'non ancora assegnato'}</span></div>
      <div class="ckpi"><small>Pipeline aperta</small><b>${kEur(p.open)}</b><span>pesata ${kEur(p.weighted)}</span></div></div>
    <div class="ccard"><h3>Raggiungimento</h3>${g.length ? goalRows(b, a) : `<p class="muted">Per il ${y} non c'è ancora un obiettivo: lo assegna il tuo responsabile${crmInfo() && crmInfo().boss ? ' (' + esc(personName(crmInfo().boss)) + ')' : ''}.</p>`}
      <p class="muted" style="margin-top:10px">Conta il valore delle opportunità vinte nell'anno (data di vittoria). Le righe di prodotto valgono per la loro linea, le righe di progetto per i progetti.</p>
      <button class="linkbtn" data-go="opp">Vai alle opportunità</button></div>
  </div></div>`;
}
extraToday.push({
  sig: () => JSON.stringify(budgetOf(myId(), new Date().getFullYear())),
  kpi: () => { const y = new Date().getFullYear(), b = budgetOf(myId(), y); if (!b || !+b.total) return ''; const a = achieved(dataOf(myId()), y); return `<button class="ckpi ckpib" data-go="obiettivi"><small>Obiettivo ${y}</small><b>${pct(a.total, +b.total)}%</b><span>${kEur(a.total)} su ${kEur(+b.total)}</span></button>`; },
});

// ---------- Squadra (superiore) ----------
const SQ = { year: new Date().getFullYear() };
export function teamRows(y) {
  const ci = crmInfo() || {};
  const t = todayIso(), from = addDays(t, -30), to = addDays(t, 7);
  return (ci.team || []).map(uid => {
    const data = dataOf(uid), b = budgetOf(uid, y), a = achieved(data, y), p = pipeOf(data);
    const ap = (data && data.appts) || [];
    const person = (ci.people || []).find(x => x.id === uid) || {};
    return { uid, name: personName(uid), boss: person.boss, data, b, a, p, pc: b && +b.total ? a.total / +b.total : null,
      visits: ap.filter(x => x.st === 'done' && x.type === 'visita' && x.date >= from && x.date <= t).length,
      next: ap.filter(x => x.st === 'plan' && x.date >= t && x.date <= to).length };
  }).sort((x, y2) => (y2.pc ?? -1) - (x.pc ?? -1) || y2.a.total - x.a.total);
}
export function renderTeam(el, id) {
  if (!el._bound) bindTeam(el);
  const y = SQ.year;
  const rows = teamRows(y);
  const uid = id && /^u\d+$/.test(id) ? +id.slice(1) : 0;
  const sig = JSON.stringify([y, uid, rows.map(r => [r.uid, r.b, r.a, r.p, r.visits, r.next, r.data && r.data.at]), uid ? [sAll('pricelist').map(p => p.id + p.acl), shOf(uid) && shOf(uid).d] : 0, ready()]);
  if (el._sig === sig) return; el._sig = sig;
  if (uid) return agentDetail(el, uid, y, rows.find(r => r.uid === uid));
  const tot = rows.reduce((s, r) => ({ b: s.b + (r.b ? +r.b.total || 0 : 0), w: s.w + r.a.total, p: s.p + r.p.open }), { b: 0, w: 0, p: 0 });
  el.innerHTML = `<div class="scroll"><div class="cpagein">
    <h2>${ic('org')}Squadra ${ysel(y, 'data-sqy')}</h2>${keyBanner()}
    <div class="ckpis"><div class="ckpi"><small>Obiettivo squadra ${y}</small><b>${kEur(tot.b)}</b><span>${rows.length} agenti</span></div>
      <div class="ckpi"><small>Vinto</small><b>${kEur(tot.w)}</b><span>${tot.b ? pct(tot.w, tot.b) + '% dell\'obiettivo' : ''}</span></div>
      <div class="ckpi"><small>Pipeline aperta</small><b>${kEur(tot.p)}</b></div></div>
    <div class="ccard"><h3>Classifica ${y}</h3>
    <table class="ctable stack crank"><thead><tr><th>#</th><th>Agente</th><th class="n">Obiettivo</th><th class="n">Vinto</th><th>Raggiungimento</th><th class="n">Pipeline</th><th class="n">Visite 30 g</th><th class="n">Prossimi 7 g</th></tr></thead><tbody>
    ${rows.map((r, i) => `<tr data-ag="${r.uid}" tabindex="0"><td data-l="#">${i + 1}</td><td data-l="Agente"><b>${esc(r.name)}</b>${r.boss && r.boss !== myId() ? `<small class="muted"> · con ${esc(personName(r.boss))}</small>` : ''}${r.data ? '' : '<small class="muted"> · dati non ancora condivisi</small>'}</td>
      <td class="n" data-l="Obiettivo">${r.b && +r.b.total ? eur(+r.b.total) : '<span class="muted">—</span>'}</td><td class="n" data-l="Vinto">${eur(r.a.total)}</td>
      <td data-l="Raggiungimento">${r.b && +r.b.total ? bar(r.a.total, +r.b.total) : '<span class="muted">senza obiettivo</span>'}</td>
      <td class="n" data-l="Pipeline">${kEur(r.p.open)}</td><td class="n" data-l="Visite 30 g">${r.visits}</td><td class="n" data-l="Prossimi 7 g">${r.next}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Nessun agente sotto di te.</td></tr>'}
    </tbody></table><p class="muted">Tocca un agente per il dettaglio, gli obiettivi e i listini.</p></div>
  </div></div>`;
}
function agentDetail(el, uid, y, r) {
  if (!r) { el.innerHTML = '<div class="cpagein"><p class="muted">Agente non trovato nella tua squadra.</p></div>'; return; }
  const data = r.data || { opps: [], appts: [] };
  const t = todayIso();
  const yo = data.opps.filter(o => o.year === y || o.stage < WON);
  const up = data.appts.filter(a => a.st === 'plan' && a.date >= t).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).slice(0, 15);
  const past = data.appts.filter(a => a.st === 'done').sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)).slice(0, 15);
  const pls = pricelists();
  const ty = k => (TYPES.find(x => x[0] === k) || TYPES[0])[1];
  el.innerHTML = `<div class="scroll"><div class="cpagein">
    <h2><button class="ib" data-back aria-label="Torna alla classifica">${ic('back')}</button>${ic('person')}${esc(r.name)} ${ysel(y, 'data-sqy')}<span class="sp"></span>${ro() ? '' : `<button class="btn primary small" data-a="budget">${ic('target', 'sm')}Obiettivi ${y}</button>`}</h2>
    ${r.data ? `<p class="muted">Dati condivisi dall'agente${data.at ? ' il ' + fdate(data.at.slice(0, 10)) + ' alle ' + new Date(data.at).toTimeString().slice(0, 5) : ''}.</p>` : '<p class="cdup">L\'agente non ha ancora condiviso i suoi dati: succede da solo la prossima volta che apre l\'app.</p>'}
    <div class="ckpis"><div class="ckpi"><small>Vinto nel ${y}</small><b>${kEur(r.a.total)}</b><span>${r.a.n} opportunità</span></div>
      <div class="ckpi"><small>Obiettivo</small><b>${r.b && +r.b.total ? kEur(+r.b.total) : '—'}</b><span>${r.pc !== null ? Math.round(r.pc * 100) + '% raggiunto' : 'da assegnare'}</span></div>
      <div class="ckpi"><small>Pipeline aperta</small><b>${kEur(r.p.open)}</b><span>pesata ${kEur(r.p.weighted)} · ${r.p.n} aperte</span></div>
      <div class="ckpi"><small>Visite ultimi 30 g</small><b>${r.visits}</b><span>${r.next} appuntamenti nei prossimi 7 g</span></div></div>
    <div class="cgrid2"><div>
      <div class="ccard"><h3>Obiettivi ${y}</h3>${r.b ? goalRows(r.b, r.a) : '<p class="muted">Nessun obiettivo per quest\'anno.</p>'}</div>
      <div class="ccard"><h3>Opportunità</h3>${yo.length ? `<table class="ctable stack"><thead><tr><th>Opportunità</th><th>Fase</th><th class="n">Valore</th><th>Obiettivo</th></tr></thead><tbody>${yo.sort((a, b) => a.stage - b.stage || b.value - a.value).map(o => `<tr><td data-l="Opportunità"><b>${esc(o.title || 'Opportunità')}</b><small class="muted"> · ${esc(o.co)}</small></td><td data-l="Fase"><span class="cstage" style="--c:var(--${STAGES[o.stage][1]})">${STAGES[o.stage][0]}</span></td><td class="n" data-l="Valore">${eur(o.value)}</td><td data-l="Data">${o.stage >= WON ? fdate(o.dc) : fdate(o.due)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nessuna opportunità.</p>'}</div>
    </div><div>
      <div class="ccard"><h3>Prossimi appuntamenti</h3>${up.map(a => `<div class="crow"><span class="ctime">${esc(fdate(a.date).slice(0, 5))}<br>${esc(a.time || '—')}</span><span class="cmid"><b>${esc(a.co || a.title)}</b><small>${esc([ty(a.type), a.title, a.city].filter(Boolean).join(' · '))}</small></span></div>`).join('') || '<p class="muted">Niente in agenda.</p>'}</div>
      <div class="ccard"><h3>Ultime visite</h3>${past.map(a => `<div class="crow"><span class="ctime">${esc(fdate(a.date).slice(0, 5))}</span><span class="cmid"><b>${esc(a.co || a.title)}</b><small>${esc([a.outcome && a.outcome.split('\n')[0], a.next && 'poi: ' + a.next].filter(Boolean).join(' · ') || ty(a.type))}</small></span></div>`).join('') || '<p class="muted">Nessuna visita registrata.</p>'}</div>
      <div class="ccard"><h3>Listini assegnati</h3>${pls.length ? pls.map(p => `<label class="check-line"><input type="checkbox" data-pl="${p.id}"${(p.acl || []).includes(uid) ? ' checked' : ''}${ro() ? ' disabled' : ''}> ${esc(p.d.name || 'Listino')}${p.d.type === 'cust' ? ' <small class="muted">(cliente)</small>' : ''}</label>`).join('') : '<p class="muted">Nessun listino visibile.</p>'}</div>
    </div></div>
  </div></div>`;
}
function editBudget(uid, y) {
  const b = budgetOf(uid, y) || { total: 0, cats: {}, proj: 0 };
  const cats = categories();
  const s = sheet(`<h3>Obiettivi ${y} · ${esc(personName(uid))}</h3>
    <div class="cgrid"><label class="cfield wide"><span>Obiettivo totale (€)</span><input class="field-in" id="bgT" inputmode="decimal" value="${+b.total ? fmtN(b.total, 2) : ''}" placeholder="es. 250.000"></label>
    ${cats.map(c => `<label class="cfield"><span>${esc(c.d.name)}</span><input class="field-in" data-bc="${c.id}" inputmode="decimal" value="${+(b.cats || {})[c.id] ? fmtN(b.cats[c.id], 2) : ''}" placeholder="facoltativo"></label>`).join('')}
    <label class="cfield"><span>Totale progetti</span><input class="field-in" id="bgP" inputmode="decimal" value="${+b.proj ? fmtN(b.proj, 2) : ''}" placeholder="facoltativo"></label></div>
    <p class="muted">Le linee sono le categorie del catalogo. Lascia vuoto ciò che non vuoi misurare.</p>
    <div class="row-btns"><button class="btn ghost" data-x>Annulla</button><button class="btn primary" data-ok>Salva</button></div>`, { label: 'Obiettivi', wide: true });
  s.querySelector('[data-x]').onclick = closeOverlay;
  s.querySelector('[data-ok]').onclick = async () => {
    const d = { uid, year: y, total: num(s.querySelector('#bgT').value) || 0, cats: {}, proj: num(s.querySelector('#bgP').value) || 0 };
    s.querySelectorAll('[data-bc]').forEach(i => { const v = num(i.value); if (v > 0) d.cats[i.dataset.bc] = v; });
    try { await sPut([{ id: budgetId(uid, y), kind: 'budget', d, acl: [uid] }]); closeOverlay(); toast('Obiettivi salvati.'); } catch (e) { toast(e.message); }
  };
}
function bindTeam(el) {
  el._bound = true;
  el.addEventListener('change', async e => {
    const t = e.target;
    if (t.dataset.sqy !== undefined) { SQ.year = +t.value; el._sig = null; return renderTeam(el, app.R.cid); }
    if (t.dataset.pl) {
      const p = sGet(t.dataset.pl), uid = +String(app.R.cid).slice(1);
      const acl = new Set(p.acl || []); if (t.checked) acl.add(uid); else acl.delete(uid);
      try { await assign(p.id, [...acl]); toast(t.checked ? 'Listino assegnato.' : 'Listino tolto.'); } catch (er) { t.checked = !t.checked; toast(er.message); }
    }
  });
  el.addEventListener('click', e => {
    const row = e.target.closest('[data-ag]');
    if (row) return go({ cid: 'u' + row.dataset.ag });
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.back !== undefined) return go({ cid: null });
    if (b.dataset.a === 'budget') return editBudget(+String(app.R.cid).slice(1), SQ.year);
  });
  el.addEventListener('keydown', e => { const row = e.target.closest('[data-ag]'); if (row && e.key === 'Enter') go({ cid: 'u' + row.dataset.ag }); });
}
export { isManager, onShared };
