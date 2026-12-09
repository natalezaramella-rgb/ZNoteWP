// Rubrica unica: aziende e contatti cifrati, usati da CRM, Riunioni, Progetti e Attività.
// Un contatto può stare in più aziende, ognuna con un ruolo facoltativo (d.links = [{co, role}]).
import * as store from './store.js';

export const norm = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const byName = (a, b) => String(a.d.name || '').localeCompare(String(b.d.name || ''), 'it', { sensitivity: 'base' });
export const companies = () => store.all('company').sort(byName);
export const contacts = () => store.all('contact').sort(byName);
export const coName = id => { const c = store.get(id); return c && store.alive(c) ? c.d.name || '' : ''; };
export const findCompany = name => { const k = norm(name); return k ? companies().find(c => norm(c.d.name) === k) || null : null; };
export const findContact = name => { const k = norm(name); return k ? contacts().find(c => norm(c.d.name) === k) || null : null; };
/** Aziende collegate (vive) di un contatto, con ruolo. */
export const linksOf = ct => ((ct && ct.d && ct.d.links) || []).filter(l => coName(l.co));
/** Contatti di un'azienda, con il ruolo che hanno lì. */
export const peopleOf = coId => contacts().flatMap(ct => linksOf(ct).filter(l => l.co === coId).map(l => ({ ct, role: l.role || '' })));
/** Prima azienda del contatto (quella mostrata nelle Riunioni). */
export const firstCo = ct => { const l = linksOf(ct)[0]; return l ? coName(l.co) : ''; };

/** Vista compatibile con la vecchia rubrica delle Riunioni: { nome: { email, az } }. */
export function personMap() {
  const out = {};
  for (const ct of contacts()) if (ct.d.name) out[ct.d.name] = { email: ct.d.email || '', az: firstCo(ct) };
  return out;
}

/** Azienda per nome: la trova o la crea. */
export function ensureCompany(name) {
  name = String(name || '').trim();
  if (!name) return null;
  const c = findCompany(name);
  if (c) return c.id;
  return store.create('company', null, { name, tags: [] }, { sort: 0 });
}

export function newContact(d) {
  return store.create('contact', null, { name: '', email: '', phone: '', mobile: '', notes: '', tags: [], links: [], ...d }, { sort: 0 });
}

/**
 * Salva una persona dalle Riunioni (nome, email, azienda). Se l'azienda cambia, la nuova diventa la prima
 * collegata; le altre aziende e i ruoli restano.
 */
export function savePerson(old, name, email, az) {
  name = String(name || '').trim();
  const ct = (old && findContact(old)) || findContact(name);
  const coId = az ? ensureCompany(az) : null;
  if (!ct) {
    return newContact({ name, email: String(email || '').trim(), links: coId ? [{ co: coId, role: '' }] : [] });
  }
  store.update(ct.id, d => {
    d.name = name;
    d.email = String(email || '').trim();
    const links = (d.links || []).filter(l => coName(l.co));
    if (coId) {
      const i = links.findIndex(l => l.co === coId);
      const l = i >= 0 ? links.splice(i, 1)[0] : { co: coId, role: '' };
      links.unshift(l);
    } else if (!az && links.length) links.shift();
    d.links = links;
  });
  return ct.id;
}

export function delPerson(name) {
  const ct = findContact(name);
  if (ct) store.trash(ct.id);
}

/**
 * 3.0.0: la rubrica delle Riunioni (settings.contacts) diventa contatti e aziende cifrati, una volta sola.
 * settings.contacts resta com'è come copia di sicurezza.
 */
export async function migrate() {
  const st = store.get('settings');
  if (!st || !st.d || st.d.rubrica2 || !store.canWrite()) return false;
  const old = st.d.contacts && typeof st.d.contacts === 'object' ? st.d.contacts : {};
  const del = new Set(st.d.contactsDel || []);
  let n = 0;
  for (const [name, v] of Object.entries(old)) {
    if (!name || del.has(name) || findContact(name)) continue;
    const e = typeof v === 'string' ? { email: v, az: '' } : (v || {});
    const co = e.az ? ensureCompany(e.az) : null;
    newContact({ name, email: e.email || '', links: co ? [{ co, role: '' }] : [] });
    n++;
  }
  await store.update('settings', d => { d.rubrica2 = true; });
  return n;
}
