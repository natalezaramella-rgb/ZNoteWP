// Suggerimenti dei tag (2.3.1): scrivendo # in un testo compaiono i tag già usati in tutte le funzioni,
// filtrati mentre scrivi. Frecce per scegliere, Invio o Tab per inserire, Esc per chiudere.
// Vale in editor, titoli e campi di ricerca; non in Foglio segreto, I miei secrets e Impostazioni.
import { esc } from './ui.js';
import { app } from './ctx.js';
import { allTagCounts } from './tags.js';
import { tc } from './tagcolor.js';

const NO_VIEWS = new Set(['vault', 'secrets', 'settings', 'access']);
const RE = /(?:^|[\s(\[{,;])#([\p{L}\p{N}_-]{0,40})$/u;
let S = null;     // { el, kind:'input'|'ce', q, node, off, items, i, box }

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
function okField(el) {
  if (!el || NO_VIEWS.has(app.R && app.R.view)) return false;
  if (el.closest('[data-notags]')) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA') return !el.readOnly;
  if (el.tagName === 'INPUT') return /^(text|search|)$/.test(el.getAttribute('type') || '') && !el.readOnly && !el.list && !/TagIn$/.test(el.id);
  return false;
}
/** Testo prima del cursore e posizione, oppure null. */
function context(el) {
  if (el.isContentEditable) {
    const sel = getSelection();
    if (!sel.rangeCount || !sel.isCollapsed) return null;
    const n = sel.anchorNode;
    if (!n || n.nodeType !== 3 || !el.contains(n)) return null;
    if (n.parentElement && n.parentElement.closest('code,pre,a')) return null;
    const m = n.data.slice(0, sel.anchorOffset).match(RE);
    return m ? { kind: 'ce', q: m[1], node: n, off: sel.anchorOffset } : null;
  }
  if (el.selectionStart !== el.selectionEnd) return null;
  const m = el.value.slice(0, el.selectionStart).match(RE);
  return m ? { kind: 'input', q: m[1], off: el.selectionStart } : null;
}
function matches(q) {
  const all = allTagCounts();
  const n = norm(q);
  if (!n) return all.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'it')).slice(0, 8);
  const st = all.filter(([t]) => norm(t).startsWith(n) && norm(t) !== n);
  const inn = all.filter(([t]) => !norm(t).startsWith(n) && norm(t).includes(n));
  return [...st, ...inn].slice(0, 8);
}
function caretRect(c, el) {
  if (c.kind === 'ce') {
    const r = document.createRange();
    r.setStart(c.node, Math.max(0, c.off - c.q.length - 1)); r.setEnd(c.node, c.off);
    const b = r.getBoundingClientRect();
    if (b.width || b.height) return b;
  }
  return el.getBoundingClientRect();
}
function hide() { if (S) { S.box.remove(); S = null; } }
function draw() {
  S.box.innerHTML = `<div class="tsh">${S.q ? `Tag che contengono «${esc(S.q)}»` : 'Tag usati'} · Invio per inserire</div>` + S.items.map(([t, n], i) => {
    const k = norm(t).indexOf(norm(S.q));
    const lab = S.q && k >= 0 ? esc(t.slice(0, k)) + '<mark>' + esc(t.slice(k, k + S.q.length)) + '</mark>' + esc(t.slice(k + S.q.length)) : esc(t);
    return `<button type="button" class="${i === S.i ? 'on' : ''}" data-tagpick="${esc(t)}"><span class="chip tag"${tc(t)}><span>#${lab}</span></span><small>${n}</small></button>`;
  }).join('');
  const b = S.box.querySelector('.on'); if (b) b.scrollIntoView({ block: 'nearest' });
}
function show(el, c) {
  const items = matches(c.q);
  if (!items.length) { hide(); return; }
  if (!S || S.el !== el) { hide(); const box = document.createElement('div'); box.className = 'tsug'; box.setAttribute('role', 'listbox'); document.body.appendChild(box); S = { box }; box.addEventListener('pointerdown', e => { e.preventDefault(); const b = e.target.closest('[data-tagpick]'); if (b) pick(b.dataset.tagpick); }); }
  const keep = S.items && S.q === c.q ? S.i : 0;
  Object.assign(S, c, { el, items, i: Math.min(keep, items.length - 1) });
  draw();
  const r = caretRect(c, el), w = Math.min(280, innerWidth - 16);
  S.box.style.width = w + 'px';
  S.box.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  const below = r.bottom + 6, h = Math.min(S.box.scrollHeight, 300);
  if (below + h > innerHeight - 8 && r.top - h - 6 > 8) { S.box.style.top = (r.top - h - 6) + 'px'; } else S.box.style.top = below + 'px';
}
function pick(t) {
  if (!S) return;
  const { el, kind, q, node, off } = S;
  hide();
  if (kind === 'ce') {
    el.focus();
    const r = document.createRange();
    r.setStart(node, off - q.length); r.setEnd(node, off);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    document.execCommand('insertText', false, t + ' ');
  } else {
    const v = el.value, a = off - q.length;
    const after = v.slice(off);
    const ins = t + (after.startsWith(' ') ? '' : ' ');
    el.value = v.slice(0, a) + ins + after;
    const p = a + ins.length + (after.startsWith(' ') ? 1 : 0);
    el.setSelectionRange(p, p);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.focus();
  }
}
function check(e) {
  const el = e.target;
  if (!okField(el)) { hide(); return; }
  const c = context(el.isContentEditable ? el.closest('[contenteditable=true]') || el : el);
  if (c) show(el.isContentEditable ? el.closest('[contenteditable=true]') || el : el, c); else hide();
}

export function initTagSuggest() {
  document.addEventListener('input', e => { if (e.isComposing) return; check(e); }, true);
  document.addEventListener('keydown', e => {
    if (!S) return;
    const k = e.key;
    if (k === 'ArrowDown' || k === 'ArrowUp') { S.i = (S.i + (k === 'ArrowDown' ? 1 : -1) + S.items.length) % S.items.length; draw(); }
    else if (k === 'Enter' || k === 'Tab') pick(S.items[S.i][0]);
    else if (k === 'Escape') hide();
    else return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  }, true);
  document.addEventListener('focusout', () => setTimeout(() => { if (S && document.activeElement !== S.el && !S.el.contains(document.activeElement)) hide(); }, 0), true);
  document.addEventListener('pointerdown', e => { if (S && !S.box.contains(e.target) && e.target !== S.el && !S.el.contains(e.target)) hide(); }, true);
  addEventListener('resize', hide);
  document.addEventListener('scroll', e => { if (S && !S.box.contains(e.target)) hide(); }, true);
  // Spostando il cursore con frecce sinistra/destra o clic, i suggerimenti seguono la parola sotto il cursore.
  document.addEventListener('keyup', e => { if (S && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Backspace')) check(e); }, true);
}
