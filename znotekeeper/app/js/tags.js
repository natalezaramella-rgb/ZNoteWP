// Tag comuni a tutte le funzioni (2.3.0): un #tag è lo stesso in Diario, Attività, Progetti e Riunioni.
// Si scrive #parola nel testo (o si aggiunge a mano in attività e progetti); colori in tagcolor.js.
// Foglio segreto e I miei secrets restano fuori apposta: sono protetti da una password in più.
import * as store from './store.js';
import { tagsIn, taskTagsOf } from './md.js';

const uniq = a => [...new Set(a)];
export const meetTagsOf = d => tagsIn([d.title, d.md, ...(d.dec || []).map(x => x.t), ...(d.act || []).map(x => x.t)].map(s => s || '').join('\n'));
export const projTagsOf = p => uniq([...((p.d && p.d.tags) || []), ...tagsIn([p.d.title, p.d.desc, ...store.children(p.id, 'pnote').map(n => (n.d.t || '') + '\n' + (n.d.md || ''))].map(s => s || '').join('\n'))]);

function taskAlive(t) {
  let l = store.get(t.parent_id); if (l && l.kind === 'task') l = store.get(l.parent_id);
  return !!(l && store.alive(l));
}
/** Tag di un elemento qualsiasi. */
export function tagsOf(it) {
  if (!it || !it.d) return [];
  switch (it.kind) {
    case 'page': return tagsIn(it.d.md);
    case 'task': return taskTagsOf(it.d);
    case 'project': return projTagsOf(it);
    case 'meeting': return meetTagsOf(it.d);
    case 'company': case 'contact': case 'opp': return uniq([...(it.d.tags || []), ...tagsIn(it.d.notes || '')]);
    default: return [];
  }
}
/** Elementi con quel tag, per funzione. */
export function withTag(t) {
  const has = it => tagsOf(it).includes(t);
  return {
    pages: store.all('page').filter(has),
    tasks: store.all('task').filter(x => taskAlive(x) && has(x)),
    projs: store.all('project').filter(has),
    meets: store.all('meeting').filter(has).sort((a, b) => String(b.d.start || '').localeCompare(String(a.d.start || ''))),
  };
}
/** Tutti i tag in uso ovunque, con quante volte compaiono: [[tag, n]…] in ordine alfabetico. */
export function allTagCounts() {
  const m = new Map();
  const add = it => { for (const x of tagsOf(it)) m.set(x, (m.get(x) || 0) + 1); };
  store.all('page').forEach(add);
  store.all('task').filter(taskAlive).forEach(add);
  store.all('project').forEach(add);
  store.all('meeting').forEach(add);
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'it'));
}
/** Per la ricerca: un termine «#abc» trova gli elementi con un tag che inizia per abc. */
export const hasTagLike = (it, term) => tagsOf(it).some(x => x.startsWith(term));
