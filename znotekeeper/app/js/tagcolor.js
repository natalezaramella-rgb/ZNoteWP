// Colori dei tag: un colore per tag, uguale in Diario, Attività, Progetti e Riunioni.
// Sta nelle impostazioni (cifrate come il resto) sotto tagColors {tag: chiave}.
import { esc, sheet, choose, toast } from './ui.js';
import * as store from './store.js';
import { app } from './ctx.js';

// Chiavi legate al tema, così i colori restano leggibili sia in chiaro sia in scuro.
export const PALETTE = [['s4', 'Viola'], ['s3', 'Blu'], ['s6', 'Verde acqua'], ['s2', 'Verde'], ['yellow', 'Giallo'], ['s1', 'Arancione'], ['red', 'Rosso'], ['s5', 'Rosa'], ['muted', 'Grigio']];
export const colorCss = k => k === 'red' ? 'var(--st-red,#D9443A)' : k === 'yellow' ? 'var(--st-yellow,#B8900A)' : /^(s[1-6]|muted)$/.test(k || '') ? `var(--${k})` : '';

const colors = () => { const m = store.settings().tagColors; return m && typeof m === 'object' ? m : {}; };
export const tagColor = t => colorCss(colors()[t]);
/** Attributi da mettere su un .chip.tag: colore del tag, se scelto. */
export function tc(t) {
  const c = tagColor(t);
  return c ? ` data-tc style="--tc:${c}"` : '';
}
export function setTagColor(t, k) {
  if (!store.canWrite()) { toast('Offline: sola lettura.'); return false; }
  store.update('settings', d => { const m = { ...(d.tagColors || {}) }; if (k) m[t] = k; else delete m[t]; d.tagColors = m; });
  return true;
}
export async function pickTagColor(t) {
  const cur = colors()[t] || '';
  const v = await choose(`Colore di #${t}`, [
    { value: '', label: 'Nessuno', html: `<span class="chip tag">#${esc(t)}</span><span>Nessuno (colore normale)</span>` },
    ...PALETTE.map(([k, l]) => ({ value: k, label: l, html: `<span class="chip tag" data-tc style="--tc:${colorCss(k)}">#${esc(t)}</span><span>${esc(l)}</span>` })),
  ], { current: cur });
  if (v === null) return false;
  return setTagColor(t, v);
}
/** Elenco di tutti i tag con il loro colore. «tags» è l'elenco [tag, n] da mostrare. */
export function manageTagColors(tags, onDone) {
  const list = [...new Map(tags.map(([t, n]) => [t, n])).entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const el = sheet(`<h3>Colori dei tag</h3>
    <p class="muted" style="font-size:13px">Tocca un tag per scegliere il colore. Vale ovunque compare il tag: Diario, Attività, Progetti e Riunioni.</p>
    <div class="tcl">${list.length ? list.map(([t, n]) => `<button class="chip tag needs-net" data-t="${esc(t)}"${tc(t)}>#${esc(t)} <span class="n">${n}</span></button>`).join('') : '<p class="muted">Ancora nessun tag.</p>'}</div>
    <div class="row-end"><button class="btn primary" data-close>Fatto</button></div>`, { label: 'Colori dei tag' });
  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    if (await pickTagColor(b.dataset.t)) { app.render(); setTimeout(() => manageTagColors(tags, onDone), 30); }
  });
}
