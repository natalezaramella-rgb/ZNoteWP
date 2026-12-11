// Markdown ⇄ HTML per l'editor visuale. Il testo è sempre salvato in Markdown.
/* global marked, DOMPurify, TurndownService, turndownPluginGfm */

const URI_OK = /^(?:(?:https?|mailto|tel|znk):|#|\/|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;

// breaks: un a capo singolo resta un a capo (testi scritti da Claude o incollati riga per riga).
marked.use({ gfm: true, breaks: true });

const purifyCfg = {
  ALLOWED_URI_REGEXP: URI_OK,
  ADD_ATTR: ['data-znk', 'target'],
  FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'video', 'audio', 'source', 'svg', 'math'],
  FORBID_ATTR: ['style', 'srcset'],
};

// Evidenziatore e colore del testo (3.11.0): salvati in Markdown come HTML in linea con una classe
// (<mark class="hl-y">, <span class="tc-r">), mai con style: i colori veri li decide il CSS del tema chiaro/scuro.
export const HL = [['y', 'Giallo'], ['g', 'Verde'], ['b', 'Azzurro'], ['p', 'Rosa'], ['o', 'Arancione']];
export const TC = [['r', 'Rosso'], ['o', 'Arancione'], ['g', 'Verde'], ['b', 'Blu'], ['v', 'Viola'], ['m', 'Grigio']];
/** Colori per le email (sfondo bianco), dove le classi non valgono. */
export const MAIL_HL = { y: '#FFF1A8', g: '#CFF2D8', b: '#CFE6FF', p: '#FFD6E7', o: '#FFE0BF' };
export const MAIL_TC = { r: '#C62828', o: '#C2560A', g: '#1E7A44', b: '#2F62C9', v: '#7A47C2', m: '#6B7280' };
const HL_KEYS = HL.map(x => x[0]), TC_KEYS = TC.map(x => x[0]);
/** Chiave del colore di un elemento: 'hl-y', 'tc-r'… oppure ''. */
export function colorKey(node) {
  if (!node || node.nodeType !== 1) return '';
  if (node.nodeName === 'MARK') { const m = /(?:^|\s)hl-([a-z])(?:\s|$)/.exec(node.className || ''); return 'hl-' + (m && HL_KEYS.includes(m[1]) ? m[1] : 'y'); }
  if (node.nodeName === 'SPAN') { const m = /(?:^|\s)tc-([a-z])(?:\s|$)/.exec(node.className || ''); return m && TC_KEYS.includes(m[1]) ? 'tc-' + m[1] : ''; }
  return '';
}

export function sanitize(html) {
  return DOMPurify.sanitize(html, purifyCfg);
}

/** Markdown → HTML pronto per l'editor (caselle, riferimenti znk: a disegni, immagini e attività). */
export function mdToHtml(md) {
  const raw = marked.parse(String(md || ''));
  const clean = DOMPurify.sanitize(raw, { ...purifyCfg, FORBID_TAGS: purifyCfg.FORBID_TAGS.filter(t => t !== 'input'), ADD_ATTR: ['data-znk', 'target', 'checked', 'type', 'disabled'] });
  const tpl = document.createElement('template');
  tpl.innerHTML = clean;
  const root = tpl.content;
  root.querySelectorAll('li').forEach(li => {
    let first = li.firstElementChild;
    if (first && first.tagName === 'P') first = first.firstElementChild || first;
    const box = li.querySelector(':scope > input[type=checkbox], :scope > p > input[type=checkbox]');
    if (box) {
      li.classList.add('task-item');
      if (box.checked || box.hasAttribute('checked')) li.classList.add('done');
      const next = box.nextSibling;
      if (next && next.nodeType === 3) next.textContent = next.textContent.replace(/^\s+/, '');
      box.remove();
      const ul = li.parentElement;
      if (ul) ul.classList.add('todo');
    }
  });
  root.querySelectorAll('input').forEach(i => i.remove());
  // Solo le classi di colore conosciute restano su mark e span.
  root.querySelectorAll('mark, span').forEach(x => { const k = colorKey(x); if (k) x.className = k; else if (x.nodeName === 'SPAN') x.replaceWith(...x.childNodes); else x.className = 'hl-y'; });
  // Righe vuote volute (&nbsp; in Markdown): paragrafo vuoto vero, senza spazio dentro.
  root.querySelectorAll('p').forEach(p => { if (p.childNodes.length === 1 && p.firstChild.nodeType === 3 && p.firstChild.textContent === '\u00a0') p.innerHTML = '<br>'; });
  root.querySelectorAll('img').forEach(img => {
    const src = img.getAttribute('src') || '';
    if (src.startsWith('znk:')) {
      const ref = src.slice(4);
      img.setAttribute('data-znk', ref);
      img.removeAttribute('src');
      img.classList.add(ref.startsWith('drawing/') ? 'znk-drawing' : 'znk-img', 'loading');
      img.setAttribute('draggable', 'false');
    } else if (!src.startsWith('data:image/')) {
      // Immagini esterne non caricate: proteggono la riservatezza (niente richieste verso altri siti).
      const a = document.createElement('a');
      a.href = src; a.textContent = img.alt || 'immagine esterna';
      img.replaceWith(a);
    }
  });
  root.querySelectorAll('a').forEach(a => {
    const href = a.getAttribute('href') || '';
    if (href.startsWith('znk:')) {
      a.setAttribute('data-znk', href.slice(4));
      a.classList.add(href.startsWith('znk:task/') ? 'znk-task' : href.startsWith('znk:att/') ? 'znk-att' : 'znk-link');
      a.setAttribute('href', '#');
    } else {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    }
  });
  const div = document.createElement('div');
  div.appendChild(root);
  return div.innerHTML;
}

// ---------- HTML → Markdown ----------
const td = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*', strongDelimiter: '**', hr: '---' });
td.use([turndownPluginGfm.tables, turndownPluginGfm.strikethrough]);
td.addRule('taskItem', {
  filter: node => node.nodeName === 'LI' && node.classList.contains('task-item'),
  replacement: (content, node) => {
    content = content.replace(/^\n+/, '').replace(/\n+$/, '\n').replace(/\n/gm, '\n    ');
    const box = node.classList.contains('done') ? '[x] ' : '[ ] ';
    return '- ' + box + content + (node.nextSibling && !/\n$/.test(content) ? '\n' : '');
  },
});
td.addRule('znkImg', {
  filter: node => node.nodeName === 'IMG' && node.hasAttribute('data-znk'),
  replacement: (c, node) => `![${(node.getAttribute('alt') || '').replace(/[[\]]/g, '')}](znk:${node.getAttribute('data-znk')})`,
});
td.addRule('znkLink', {
  filter: node => node.nodeName === 'A' && node.hasAttribute('data-znk'),
  replacement: (c, node) => `[${c.replace(/[[\]]/g, '')}](znk:${node.getAttribute('data-znk')})`,
});
td.addRule('colorMark', {
  filter: node => node.nodeName === 'MARK',
  replacement: (c, node) => c.trim() ? `<mark class="${colorKey(node)}">${c}</mark>` : c,
});
td.addRule('colorSpan', {
  filter: node => node.nodeName === 'SPAN' && !!colorKey(node),
  replacement: (c, node) => c.trim() ? `<span class="${colorKey(node)}">${c}</span>` : c,
});
td.addRule('strikeS', { filter: ['s', 'strike'], replacement: c => `~~${c}~~` });
td.addRule('underline', { filter: ['u'], replacement: c => c });
td.addRule('divs', { filter: node => node.nodeName === 'DIV' && !node.classList.length, replacement: c => `\n\n${c}\n\n` });
// Due elenchi uno dopo l'altro in Markdown diventerebbero uno solo: un commento vuoto li tiene separati.
td.addRule('listSep', {
  filter: node => (node.nodeName === 'UL' || node.nodeName === 'OL') && node.previousElementSibling && /^(UL|OL)$/.test(node.previousElementSibling.nodeName) && node.parentNode && !/^(LI)$/.test(node.parentNode.nodeName),
  replacement: content => '\n\n<!-- -->\n\n' + content.replace(/^\n+/, '') + '\n\n',
});
// Un paragrafo vuoto (solo <br>) è una riga lasciata vuota apposta: in Markdown diventa &nbsp;,
// così più a capo di fila restano dopo il salvataggio (il Markdown normale li fonderebbe in uno).
td.addRule('emptyP', { filter: node => node.nodeName === 'P' && !node.textContent.trim() && !node.querySelector('img'), replacement: () => '\n\n&nbsp;\n\n' });
// Un a capo dentro una cella spezzerebbe la riga della tabella Markdown.
td.addRule('cellBr', { filter: node => node.nodeName === 'BR' && !!node.parentNode && !!node.parentNode.closest && !!node.parentNode.closest('td,th'), replacement: () => ' ' });
td.remove(['style', 'script', 'meta', 'title']);

export function htmlToMd(el) {
  const html = (typeof el === 'string' ? el : el.innerHTML).replace(/\u200b/g, '');
  return td.turndown(html).replace(/\n{3,}/g, '\n\n').replace(/^(?:\s*&nbsp;\s*\n)+/, '').replace(/(?:\n\s*&nbsp;\s*)+$/, '').trim() + '\n';
}

/** HTML di un'email → Markdown (immagini esterne tolte, quelle allegate collegate). */
export function emailHtmlToMd(html, cidMap = {}) {
  const clean = DOMPurify.sanitize(html, { ...purifyCfg, FORBID_TAGS: [...purifyCfg.FORBID_TAGS, 'img'], WHOLE_DOCUMENT: false });
  let md = td.turndown(clean);
  for (const [cid, ref] of Object.entries(cidMap)) md = md.replaceAll(`cid:${cid}`, `znk:${ref}`);
  return md.replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

// Solo formattazione in linea: niente link né blocchi, va bene anche dentro un pulsante o una riga cliccabile.
const INLINE_CFG = { ALLOWED_TAGS: ['strong', 'b', 'em', 'i', 'code', 'del', 's', 'mark', 'span', 'br'], ALLOWED_ATTR: ['class'] };
function inlineHtml(text) {
  const tpl = document.createElement('template');
  tpl.innerHTML = DOMPurify.sanitize(marked.parseInline(String(text || '')), INLINE_CFG);
  tpl.content.querySelectorAll('mark, span').forEach(x => { const k = colorKey(x); if (k) x.className = k; else if (x.nodeName === 'SPAN') x.replaceWith(...x.childNodes); else x.className = 'hl-y'; });
  tpl.content.querySelectorAll('[class]:not(mark):not(span)').forEach(x => x.removeAttribute('class'));
  const d = document.createElement('div'); d.appendChild(tpl.content); return d.innerHTML;
}
/** Una riga (titolo) con grassetto, corsivo, codice, barrato e colori del Markdown; il resto come testo. */
export function mdInline(text) { return inlineHtml(String(text || '').replace(/\n+/g, ' ')); }
/** Anteprima breve di un testo Markdown: le prime righe, con la formattazione in linea, senza immagini. */
export function mdPreview(md, lines = 3) {
  const out = [];
  for (let l of String(md || '').replace(/<!--[\s\S]*?-->/g, '').split('\n')) {
    l = l.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/&nbsp;/g, ' ');
    if (!l.trim() || /^\s*(```|-{3,}|\|?\s*:?-{2,})/.test(l)) continue;
    const box = /^\s*[-*+]\s+\[([ xX])\]\s+/.exec(l);
    l = l.replace(/^\s{0,3}(#{1,6}|>|[-*+]\s+\[[ xX]\]|[-*+]|\d+\.)\s+/, '').replace(/^\||\|$/g, '').replace(/\|/g, ' · ');
    out.push((box ? (box[1] === ' ' ? '☐ ' : '☑ ') : '') + inlineHtml(l.trim()));
    if (out.length >= lines) break;
  }
  return out.join('<br>');
}

/** Testo semplice per anteprime e ricerca. */
export function mdText(md) {
  return String(md || '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?(?:mark|span)\b[^>]*>/gi, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]\s+\[[ xX]\]|[-*+]|\d+\.)\s+/gm, '')
    .replace(/^-{3,}$/gm, ' ')
    .replace(/\\([\\`*_{}\[\]()#+\-.!|~>])/g, (m, c) => c === '*' || c === '_' || c === '~' || c === '`' || c === '|' ? '\u0001' + c : c)
    .replace(/(^|[^\u0001])[*_~`|]/g, '$1')
    .replace(/(^|[^\u0001])[*_~`|]/g, '$1')
    .replace(/\u0001/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export const hasDrawing = md => /\]\(znk:drawing\//.test(md || '');
export const firstDrawing = md => { const m = /\]\(znk:drawing\/([A-Za-z0-9_-]+)\)/.exec(md || ''); return m ? m[1] : null; };
export const firstImage = md => { const m = /\]\(znk:img\/([A-Za-z0-9_-]+)\)/.exec(md || ''); return m ? m[1] : null; };
export const refsIn = md => [...String(md || '').matchAll(/\(znk:(drawing|img|att)\/([A-Za-z0-9_-]+)\)/g)].map(m => ({ type: m[1], id: m[2] }));
export const tagsIn = md => [...new Set([...String(md || '').matchAll(/(?:^|\s)\\?#([\p{L}\p{N}_-]{2,40})/gu)].map(m => m[1].toLowerCase()))];
/** Tag di un'attività: quelli scelti a mano (d.tags) più gli #hashtag scritti nel titolo o nelle note. */
export const taskTagsOf = d => [...new Set([...((d && d.tags) || []), ...tagsIn(((d && d.title) || '') + ' ' + ((d && d.notes) || ''))])];
export const normTag = s => String(s || '').trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 40);
