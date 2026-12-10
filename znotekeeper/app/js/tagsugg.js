// Suggerimenti dei tag (2.3.1, rifatto in 3.10.0): scrivendo # in un testo compaiono subito i tag già usati
// in tutte le funzioni (Diario, Attività, Progetti, Riunioni, CRM); continuando a scrivere (#cli) il menu
// si restringe ai tag simili: prima quelli che iniziano così, poi quelli che lo contengono, poi quelli
// che gli somigliano (lettere nello stesso ordine o un errore di battitura).
// Nei campi dedicati ai tag (data-tagfield) il menu compare già al tocco, senza bisogno di #.
// Frecce per scegliere, Invio o Tab per inserire, Esc per chiudere; su telefono si tocca la voce.
// Non vale in Foglio segreto, I miei secrets e Impostazioni (i secrets hanno tag propri).
import { esc } from './ui.js';
import { app } from './ctx.js';
import * as store from './store.js';
import { allTagCounts, tagsOf } from './tags.js';
import { tc } from './tagcolor.js';

const NO_VIEWS = new Set(['vault', 'secrets', 'settings', 'access']);
const RE = /(?:^|[\s(\[{,;])#([\p{L}\p{N}_-]{0,40})$/u;
const MAX = 40;
let S = null;
let quiet = null;  // dopo una scelta il menu non si riapre da solo finché non si scrive o si tocca il campo
// S: { el, kind:'input'|'ce'|'field', q, node, off, start, items, i, box }

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const isField = el => el && el.tagName === 'INPUT' && el.hasAttribute('data-tagfield');

function okField(el) {
  if (!el || NO_VIEWS.has(app.R && app.R.view)) return false;
  if (el.closest('[data-notags]') || el.closest('.tsug')) return false;
  if (el.readOnly || el.disabled) return false;
  if (isField(el)) return true;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'INPUT') return /^(text|search|)$/.test(el.getAttribute('type') || '') && !el.list && !/TagIn$/.test(el.id);
  return false;
}
const root = el => el.isContentEditable ? el.closest('[contenteditable=true],[contenteditable=""]') || el : el;

/** Testo prima del cursore e posizione, oppure null. */
function context(el) {
  if (isField(el)) {
    if (el.selectionStart !== el.selectionEnd) return null;
    const off = el.selectionStart, before = el.value.slice(0, off);
    const sep = el.hasAttribute('data-tags') ? /[,\s]/ : /,/;
    let a = before.length; while (a > 0 && !sep.test(before[a - 1])) a--;
    const tok = before.slice(a).replace(/^\s+/, '');
    const start = before.length - tok.length;
    const q = tok.replace(/^#+/, '');
    if (!/^[\p{L}\p{N}_ -]{0,40}$/u.test(q)) return null;
    return { kind: 'field', q, off, start };
  }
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

/** Tutti i tag, CRM compreso (aziende, persone, opportunità), con il numero di usi. */
function tagPool(el) {
  const m = new Map(allTagCounts());
  for (const k of ['company', 'contact', 'opp']) for (const it of store.all(k)) for (const t of tagsOf(it)) m.set(t, (m.get(t) || 0) + 1);
  let out = [...m.entries()];
  // Campo tag di attività/progetti: solo i tag non ancora aggiunti (elenco preparato dalla vista).
  const dl = el && el.dataset.tagopts && document.getElementById(el.dataset.tagopts);
  if (dl && dl.options.length) { const ok = new Set([...dl.options].map(o => o.value)); out = out.filter(([t]) => ok.has(t)); }
  // Campo tag del CRM: niente tag già scritti nel campo.
  if (el && el.hasAttribute('data-tags')) {
    const have = new Set(el.value.split(/[,\s]+/).map(t => t.replace(/^#+/, '').toLowerCase()).filter(Boolean));
    const cur = S && S.el === el ? norm(S.q) : null;
    out = out.filter(([t]) => !have.has(t) || norm(t) === cur);
  }
  return out;
}
/** Somiglianza: lettere nell'ordine (cli → clienti, c-li) oppure un errore di battitura. */
function subseq(t, q) {   // lettere vicine e nello stesso ordine (al più una lettera in mezzo in più)
  let j = 0, a = -1, i = 0;
  for (; i < t.length && j < q.length; i++) if (t[i] === q[j]) { if (a < 0) a = i; j++; }
  return j === q.length && i - a <= q.length + 1;
}
function near(a, b) {   // distanza di modifica ≤ 1 sul prefisso della stessa lunghezza (± 1)
  for (const L of b.length >= 4 ? [b.length - 1, b.length, b.length + 1] : [b.length, b.length + 1]) {
    if (L < 2) continue;
    const s = a.slice(0, L);
    if (Math.abs(s.length - b.length) > 1) continue;
    let i = 0, j = 0, e = 0;
    while (i < s.length && j < b.length) {
      if (s[i] === b[j]) { i++; j++; continue; }
      if (++e > 1) break;
      if (s.length > b.length) i++; else if (s.length < b.length) j++; else { i++; j++; }
    }
    if (e + (s.length - i) + (b.length - j) <= 1) return true;
  }
  return false;
}
function matches(q, el) {
  const all = tagPool(el);
  const byUse = (a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'it');
  const n = norm(q);
  if (!n) return all.sort(byUse).slice(0, MAX);
  const seen = new Set(), out = [];
  const add = list => list.sort(byUse).forEach(x => { if (!seen.has(x[0])) { seen.add(x[0]); out.push(x); } });
  const N = all.map(x => [x, norm(x[0])]);
  add(N.filter(([, t]) => t.startsWith(n) && (t !== n || isField(el))).map(([x]) => x));
  add(N.filter(([, t]) => t.includes(n)).map(([x]) => x));
  add(N.filter(([, t]) => t.replace(/[-_]/g, '').includes(n.replace(/[-_]/g, ''))).map(([x]) => x));
  if (n.length >= 2) add(N.filter(([, t]) => subseq(t, n) && t[0] === n[0]).map(([x]) => x));
  if (n.length >= 3) add(N.filter(([, t]) => near(t, n)).map(([x]) => x));
  // Se si è già scritto per intero un tag esistente e non c'è altro, il menu non serve.
  return out.filter(([t]) => norm(t) !== n || out.length > 1 || isField(el)).slice(0, MAX);
}
function caretRect(c, el) {
  if (c.kind === 'ce') {
    const r = document.createRange();
    try { r.setStart(c.node, Math.max(0, c.off - c.q.length - 1)); r.setEnd(c.node, c.off); } catch { return el.getBoundingClientRect(); }
    const b = r.getBoundingClientRect();
    if (b.width || b.height) return b;
  }
  if (c.kind === 'input' && el.tagName === 'TEXTAREA') {
    // Riga del cursore in un'area di testo: misura con una copia invisibile.
    const b = el.getBoundingClientRect(), cs = getComputedStyle(el);
    const m = document.createElement('div');
    for (const p of ['font', 'letterSpacing', 'lineHeight', 'padding', 'border', 'boxSizing', 'whiteSpace', 'wordWrap', 'overflowWrap', 'tabSize']) m.style[p] = cs[p];
    Object.assign(m.style, { position: 'fixed', visibility: 'hidden', left: b.left + 'px', top: b.top + 'px', width: b.width + 'px', whiteSpace: 'pre-wrap', overflowWrap: 'break-word' });
    m.textContent = el.value.slice(0, c.off - c.q.length - 1);
    const s = document.createElement('span'); s.textContent = '#' + c.q; m.appendChild(s);
    document.body.appendChild(m);
    const r = s.getBoundingClientRect(); m.remove();
    const top = r.top - el.scrollTop, bottom = r.bottom - el.scrollTop;
    if (bottom > b.top && top < b.bottom) return { left: r.left, top, bottom, right: r.right };
  }
  return el.getBoundingClientRect();
}
function hide() { if (S) { S.box.remove(); S = null; } }
function label(t, q) {
  const k = q ? norm(t).indexOf(norm(q)) : -1;
  return k >= 0 ? esc(t.slice(0, k)) + '<mark>' + esc(t.slice(k, k + q.length)) + '</mark>' + esc(t.slice(k + q.length)) : esc(t);
}
function draw() {
  const head = S.q ? `Tag simili a «${esc(S.q)}»` : 'Tag usati';
  S.box.innerHTML = `<div class="tsh">${head}<span class="tsk"> · Invio per inserire</span></div>` + S.items.map(([t, n], i) =>
    `<button type="button" role="option" tabindex="-1" class="${i === S.i ? 'on' : ''}" data-tagpick="${esc(t)}"><span class="chip tag"${tc(t)}><span>#${label(t, S.q)}</span></span><small>${n}</small></button>`).join('');
  const b = S.box.querySelector('.on'); if (b) b.scrollIntoView({ block: 'nearest' });
}
function place() {
  if (!S) return;
  const vv = window.visualViewport;
  const vTop = vv ? vv.offsetTop : 0, vLeft = vv ? vv.offsetLeft : 0;
  const vH = vv ? vv.height : innerHeight, vW = vv ? vv.width : innerWidth;
  const r = caretRect(S, S.el), w = Math.min(300, vW - 16);
  S.box.style.width = w + 'px';
  S.box.style.left = Math.max(vLeft + 8, Math.min(r.left, vLeft + vW - w - 8)) + 'px';
  // Sotto il cursore se c'è posto (su telefono la tastiera riduce lo spazio), altrimenti sopra.
  const below = vTop + vH - 8 - (r.bottom + 6), above = r.top - 6 - (vTop + 8);
  const want = Math.min(S.box.scrollHeight, 300);
  const down = below >= Math.min(want, 160) || below >= above;
  const h = Math.max(80, Math.min(want, down ? below : above));
  S.box.style.maxHeight = h + 'px';
  S.box.style.top = (down ? r.bottom + 6 : r.top - 6 - Math.min(want, h)) + 'px';
}
function show(el, c) {
  const items = matches(c.q, el);
  if (!items.length) { hide(); return; }
  if (!S || S.el !== el) {
    hide();
    const box = document.createElement('div'); box.className = 'tsug'; box.setAttribute('role', 'listbox');
    document.body.appendChild(box); S = { box };
    // pointerdown + preventDefault: il campo resta attivo (su telefono la tastiera non si chiude).
    let sx = 0, sy = 0;
    box.addEventListener('pointerdown', e => { e.preventDefault(); sx = e.clientX; sy = e.clientY; });
    box.addEventListener('pointerup', e => {
      if (Math.abs(e.clientX - sx) > 8 || Math.abs(e.clientY - sy) > 8) return;   // era uno scorrimento del menu
      const b = e.target.closest('[data-tagpick]'); if (b) { e.preventDefault(); pick(b.dataset.tagpick); }
    });
    box.addEventListener('mousedown', e => e.preventDefault());
  }
  const same = S.items && S.q === c.q;
  const keep = same ? S.i : 0; if (!same) S.nav = false;
  Object.assign(S, c, { el, items, i: Math.min(keep, items.length - 1) });
  draw();
  place();
}
function pick(t) {
  if (!S) return;
  const { el, kind, q, node, off, start } = S;
  hide(); quiet = el;
  if (kind === 'ce') {
    el.focus();
    const r = document.createRange();
    r.setStart(node, off - q.length); r.setEnd(node, off);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    document.execCommand('insertText', false, t + ' ');
  } else if (kind === 'field') {
    const v = el.value;
    if (el.hasAttribute('data-tags')) {   // CRM: elenco separato da virgole, si salva al cambio
      const head = v.slice(0, start), tail = v.slice(off).replace(/^[^,\s]*/, '');
      const ins = t + (tail.trim() ? '' : ', ');
      el.value = head + ins + tail;
      const p = head.length + ins.length; el.setSelectionRange(p, p);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else {                              // Attività/Progetti: il tag scelto si aggiunge subito
      el.value = t;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    el.focus();
  } else {
    const a = off - q.length, after = el.value.slice(off);
    const sp = after.startsWith(' ');
    const ins = t + (sp ? '' : ' ');
    el.value = el.value.slice(0, a) + ins + after;
    const p = a + ins.length + (sp ? 1 : 0);
    el.setSelectionRange(p, p);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.focus();
  }
}
function check(el) {
  if (!el || !okField(el)) { hide(); return; }
  const r = root(el);
  const c = context(r);
  if (c) show(r, c); else hide();
}
let raf = 0;
const later = el => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => check(el)); };

export function initTagSuggest() {
  // Anche durante la composizione: le tastiere Android compongono ogni parola, e #cli deve filtrare subito.
  document.addEventListener('input', e => { if (e.isTrusted) quiet = null; if (e.target !== quiet) later(e.target); }, true);
  document.addEventListener('compositionend', e => later(e.target), true);
  // Campi tag dedicati: il menu compare appena si tocca il campo.
  document.addEventListener('focusin', e => { if (isField(e.target) && okField(e.target) && e.target !== quiet) later(e.target); }, true);
  document.addEventListener('click', e => { quiet = null; if (isField(e.target) && okField(e.target) && !S) later(e.target); }, true);
  document.addEventListener('keydown', e => {
    if (!S) return;
    const k = e.key;
    if (e.isComposing && k !== 'Escape') return;
    if (k === 'ArrowDown' || k === 'ArrowUp') { S.i = (S.i + (k === 'ArrowDown' ? 1 : -1) + S.items.length) % S.items.length; S.nav = true; draw(); }
    else if (k === 'Enter' || k === 'Tab') {
      // Invio inserisce il suggerimento solo se scelto con le frecce o (nei testi) se inizia come scritto:
      // così si può sempre creare un tag nuovo, anche se ne esiste uno simile.
      const top = S.items[S.i][0];
      const ok = k === 'Tab' || S.nav || (S.kind !== 'field' && S.q && norm(top).startsWith(norm(S.q)));
      if (!ok) { hide(); return; }
      pick(top);
    }
    else if (k === 'Escape') { quiet = S.el; hide(); }
    else return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  }, true);
  document.addEventListener('focusout', () => setTimeout(() => { if (S && document.activeElement !== S.el && !S.el.contains(document.activeElement)) hide(); }, 0), true);
  document.addEventListener('pointerdown', e => { if (S && !S.box.contains(e.target) && e.target !== S.el && !S.el.contains(e.target)) hide(); }, true);
  // Tastiera del telefono che si apre/chiude, rotazione, scorrimento: il menu si riposiziona invece di sparire.
  const re = () => { if (S) requestAnimationFrame(place); };
  addEventListener('resize', re);
  if (window.visualViewport) { visualViewport.addEventListener('resize', re); visualViewport.addEventListener('scroll', re); }
  document.addEventListener('scroll', e => { if (S && !S.box.contains(e.target)) re(); }, true);
  // Spostando il cursore (frecce, clic, tocco) i suggerimenti seguono la parola sotto il cursore.
  document.addEventListener('keyup', e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Backspace' || e.key === 'Home' || e.key === 'End') later(e.target); }, true);
  document.addEventListener('selectionchange', () => {
    const a = document.activeElement;
    if (!a || a === document.body) return;
    if (S && (a === S.el || S.el.contains(a)) && a !== quiet) later(a);
  });
}
