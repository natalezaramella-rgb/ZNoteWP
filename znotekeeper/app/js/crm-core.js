// CRM: funzioni comuni alle schermate (campi, importi, navigazione).
import { esc } from './ui.js';
import { app } from './ctx.js';
import * as store from './store.js';
import { S } from './store.js';

export const ro = () => S.offline || app.readonly;
export const crmInfo = () => (S.me && S.me.crm) || null;
export const isManager = () => !!(crmInfo() && (crmInfo().team || []).length);
export const canCatalog = () => !!(crmInfo() && crmInfo().cat);
export const myId = () => (crmInfo() && crmInfo().id) || 0;
export const personName = uid => { const p = ((crmInfo() && crmInfo().people) || []).find(x => x.id === +uid); return p ? p.name : 'Utente ' + uid; };
export const nid = () => Math.random().toString(36).slice(2, 10);
export const norm = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
export const hay = (...a) => norm(a.flat().filter(Boolean).join(' '));

const EUR = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const EUR2 = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const eur = v => EUR.format(Math.round(+v || 0));
export const eur2 = v => EUR2.format(+v || 0);
export const num = v => { const n = parseFloat(String(v ?? '').replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return isFinite(n) ? n : 0; };
export const fmtN = (v, d = 2) => (+v || 0).toLocaleString('it-IT', { maximumFractionDigits: d });
export const kEur = v => Math.abs(v) >= 1e6 ? fmtN(v / 1e6, 1) + ' mln €' : Math.abs(v) >= 1e4 ? fmtN(v / 1e3, 0) + 'k €' : eur(v);

export const go = patch => app.go({ view: 'crm', ...patch });
export const mapsUrl = q => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
export const telUrl = v => 'tel:' + String(v || '').replace(/[^\d+]/g, '');
export const webUrl = v => /^https?:\/\//i.test(v) ? v : 'https://' + v;
export const addrOf = d => [d.addr, [d.cap, d.city].filter(Boolean).join(' '), d.prov].filter(Boolean).join(', ');

/** Campo modificabile: input con data-f; la schermata salva su «input» (con ritardo) e su «change». */
export function fieldHTML(d, [f, label, type = 'text', opts], extra = '') {
  const v = d[f] ?? '';
  const dis = ro() ? ' disabled' : '';
  let input;
  if (type === 'select') input = `<select class="field-in" data-f="${f}"${dis}>${opts.map(o => { const [k, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(k)}"${String(v) === String(k) ? ' selected' : ''}>${esc(l)}</option>`; }).join('')}</select>`;
  else if (type === 'textarea') input = `<textarea class="field-in" data-f="${f}" rows="4"${dis}>${esc(v)}</textarea>`;
  else input = `<input class="field-in" data-f="${f}" type="${type}" value="${esc(v)}"${type === 'number' ? ' inputmode="decimal" step="any"' : ''}${dis} ${opts ? `list="${opts}"` : ''}>`;
  return `<label class="cfield ${type === 'textarea' ? 'wide' : ''}" ${extra}><span>${esc(label)}</span>${input}</label>`;
}

/**
 * Lega i campi data-f di un contenitore all'elemento: salva mentre si scrive, senza ridisegnare la scheda.
 * `after(d, f)` può correggere i dati prima del salvataggio.
 */
export function bindFields(el, getId, { after = null, numeric = [] } = {}) {
  const timers = new Map();
  const commit = inp => {
    const id = getId(); if (!id || ro()) return;
    const f = inp.dataset.f;
    let v = inp.type === 'checkbox' ? inp.checked : inp.value;
    if (numeric.includes(f) || inp.type === 'number') v = v === '' ? '' : num(v);
    const it = store.get(id); if (!it || !it.d) return;
    if (JSON.stringify(it.d[f] ?? '') === JSON.stringify(v ?? '')) return;
    store.update(id, d => { d[f] = v; if (after) after(d, f); });
    el._sig = sigOf(store.get(id));
  };
  el.addEventListener('input', e => {
    const inp = e.target.closest('[data-f]'); if (!inp || inp.tagName === 'SELECT') return;
    clearTimeout(timers.get(inp)); timers.set(inp, setTimeout(() => commit(inp), 600));
  });
  el.addEventListener('change', e => { const inp = e.target.closest('[data-f]'); if (inp) { clearTimeout(timers.get(inp)); commit(inp); } });
  el.addEventListener('focusout', e => { const inp = e.target.closest('[data-f]'); if (inp && timers.has(inp)) { clearTimeout(timers.get(inp)); commit(inp); timers.delete(inp); } });
  return () => { for (const [inp, t] of timers) { clearTimeout(t); commit(inp); } timers.clear(); };
}
export const sigOf = it => it ? it.id + '|' + (it.updated_at || '') + '|' + JSON.stringify(it.d) : '';
/** Ridisegna solo se serve; un campo in modifica non perde il fuoco né il testo. */
export function needsDraw(el, sig) {
  if (el._sig === sig) return false;
  el._sig = sig;
  return true;
}
/** Dopo un ridisegno, rimette il fuoco sul campo che lo aveva. */
export function keepFocus(el, fn) {
  const a = document.activeElement;
  const f = a && el.contains(a) && a.dataset && a.dataset.f ? a.dataset.f : null;
  const pos = f && 'selectionStart' in a ? [a.selectionStart, a.selectionEnd] : null;
  const sc = [...el.querySelectorAll('.scroll')].map(s => s.scrollTop);
  fn();
  [...el.querySelectorAll('.scroll')].forEach((s, i) => { if (sc[i]) s.scrollTop = sc[i]; });
  if (f) { const n = el.querySelector(`[data-f="${f}"]`); if (n) { n.focus(); try { if (pos) n.setSelectionRange(...pos); } catch (e) { /* */ } } }
}
export const tagsInput = (tags, ph = 'tag, separati da virgola') => `<input class="field-in" data-tags data-tagfield autocomplete="off" value="${esc((tags || []).join(', '))}" placeholder="${ph}">`;
export const parseTags = v => [...new Set(String(v || '').split(/[,\s]+/).map(t => t.replace(/^#+/, '').trim().toLowerCase()).filter(Boolean))];

/** Riquadri aggiunti alla scheda di un'azienda o di un contatto da altre parti del CRM (visite, opportunità…). */
export const coSections = [];
export const ctSections = [];
/** Righe in più per l'elenco aziende: badge (es. visita in ritardo). */
export const coBadges = [];
