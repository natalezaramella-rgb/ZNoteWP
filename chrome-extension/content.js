// ZNoteKeeper Password nella pagina: riconosce i campi di accesso, propone le voci del sito e le compila
// solo dopo un clic vero; quando invii un modulo con una password chiede se salvarla.
(() => {
  if (window.__znkPw) return;
  window.__znkPw = true;

  const send = m => new Promise(res => {
    try { chrome.runtime.sendMessage(m, r => { void chrome.runtime.lastError; res(r || { ok: false }); }); } catch (e) { res({ ok: false }); }
  });
  const TOP = window === window.top;

  // ---------- campi ----------
  const visible = el => !!(el && el.isConnected && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
  const usable = el => visible(el) && !el.disabled && !el.readOnly;
  const isPw = el => el instanceof HTMLInputElement && el.type === 'password';
  const USERISH = /user|login|mail|account|utente|nome|name|id|codice|cf|phone|tel/i;
  const isText = el => el instanceof HTMLInputElement && ['text', 'email', 'tel', ''].includes(el.type) && el.getAttribute('type') !== 'hidden';
  const isUserField = el => isText(el) && (/username|email/.test(el.autocomplete || '') || el.type === 'email' || USERISH.test((el.name || '') + ' ' + (el.id || '') + ' ' + (el.placeholder || '') + ' ' + (el.getAttribute('aria-label') || '')));
  const pwFields = (root = document) => [...root.querySelectorAll('input[type=password]')].filter(usable);
  const scope = el => (el && el.form) || document;
  function userFieldFor(pw) {
    const root = scope(pw);
    const all = [...root.querySelectorAll('input')].filter(x => isText(x) && usable(x));
    const before = all.filter(x => x.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING);
    const pick = [...before].reverse().find(isUserField) || before[before.length - 1];
    if (pick) return pick;
    return [...document.querySelectorAll('input[autocomplete~=username]')].find(usable) || null;
  }
  const loginField = el => isPw(el) || (isUserField(el) && (pwFields(scope(el)).length > 0 || /username/.test(el.autocomplete || '') || el.type === 'email'));

  function setValue(el, v) {
    if (!el) return;
    el.focus();
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function fill(target, user, pw) {
    let pwEl = target && isPw(target) ? target : null;
    let userEl = target && !isPw(target) ? target : null;
    const root = scope(target);
    if (!pwEl) pwEl = pwFields(root)[0] || (root !== document ? pwFields()[0] : null) || null;
    if (!userEl && pwEl) userEl = userFieldFor(pwEl);
    if (!userEl && !pwEl) { userEl = [...document.querySelectorAll('input')].find(x => usable(x) && isUserField(x)) || null; }
    if (userEl && user) setValue(userEl, user);
    if (pwEl && pw) setValue(pwEl, pw);
    if (pwEl) pwEl.focus();
  }

  // ---------- interfaccia (shadow DOM chiuso: la pagina non la legge e non la tocca) ----------
  const CSS = `
    :host{all:initial}
    .box{position:fixed;z-index:2147483647;font:13px/1.35 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#E1E7EF;background:#12161D;border:1px solid #2A313C;border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.35);overflow:hidden;min-width:240px;max-width:340px}
    .hd{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid #2A313C;font-weight:600}
    .z{width:18px;height:18px;border-radius:5px;background:#FFD500;color:#0A0C10;display:grid;place-items:center;font:800 12px/1 system-ui}
    .it{display:block;width:100%;text-align:left;background:none;border:0;color:inherit;padding:8px 12px;cursor:pointer;font:inherit}
    .it:hover,.it:focus{background:#1C222B;outline:none}
    .t{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .u{color:#9AA5B4;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .msg{padding:10px 12px;color:#C9D1DC}
    .row{display:flex;gap:6px;justify-content:flex-end;padding:0 10px 10px;flex-wrap:wrap}
    .b{border:1px solid #2A313C;background:#1C222B;color:#E1E7EF;border-radius:7px;padding:6px 10px;font:inherit;cursor:pointer}
    .b.p{background:#FFD500;color:#0A0C10;border-color:#FFD500;font-weight:600}
    .x{margin-left:auto;background:none;border:0;color:#9AA5B4;cursor:pointer;font-size:16px;line-height:1}
  `;
  let host = null;
  let shadow = null;
  function ui() {
    if (host && host.isConnected) return shadow;
    host = document.createElement('znk-password');
    shadow = host.attachShadow({ mode: 'closed' });
    const st = document.createElement('style');
    st.textContent = CSS;
    shadow.appendChild(st);
    document.documentElement.appendChild(host);
    return shadow;
  }
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function header(title, onClose) {
    const h = el('div', 'hd');
    h.append(el('span', 'z', 'Z'), el('span', '', title));
    const x = el('button', 'x', '×');
    x.setAttribute('aria-label', 'Chiudi');
    x.addEventListener('click', e => { if (e.isTrusted) onClose(); });
    h.append(x);
    return h;
  }

  // ---------- menu sotto il campo ----------
  let menu = null;
  let menuFor = null;
  function closeMenu() { if (menu) menu.remove(); menu = null; menuFor = null; }
  function place(box, target) {
    const r = target.getBoundingClientRect();
    const top = r.bottom + 4 + 200 > innerHeight && r.top > 220 ? Math.max(4, r.top - 4 - box.offsetHeight) : r.bottom + 4;
    box.style.top = top + 'px';
    box.style.left = Math.max(4, Math.min(r.left, innerWidth - box.offsetWidth - 8)) + 'px';
  }
  function showMenu(target, st) {
    closeMenu();
    const s = ui();
    const box = el('div', 'box');
    box.append(header('ZNoteKeeper', closeMenu));
    if (!st.unlocked) {
      box.append(el('div', 'msg', 'ZNoteKeeper è bloccato.'));
      const row = el('div', 'row');
      const b = el('button', 'b p', 'Sblocca');
      b.addEventListener('click', async e => {
        if (!e.isTrusted) return;
        const r = await send({ t: 'answer', act: 'open' });
        closeMenu();
        if (r && r.noPopup) toast('Clicca l\'icona di ZNoteKeeper in alto a destra per sbloccarlo.');
      });
      row.append(b);
      box.append(row);
    } else {
      for (const m of st.matches) {
        const it = el('button', 'it');
        it.append(el('div', 't', m.title), el('div', 'u', m.user || '(senza utente)'));
        it.addEventListener('mousedown', e => e.preventDefault()); // il campo resta selezionato
        it.addEventListener('click', async e => {
          if (!e.isTrusted) return;
          const t = target;
          closeMenu();
          const r = await send({ t: 'fill', id: m.id });
          if (r.ok) fill(t, r.user, r.pw); else toast(r.error || 'Non riuscito.');
        });
        box.append(it);
      }
    }
    s.append(box);
    menu = box;
    menuFor = target;
    place(box, target);
  }

  // ---------- avvisi e richiesta di salvataggio ----------
  let bar = null;
  function closeBar() { if (bar) bar.remove(); bar = null; }
  function toast(text) {
    if (!TOP) return;
    closeBar();
    const box = el('div', 'box');
    box.style.top = '12px'; box.style.right = '12px';
    box.append(header('ZNoteKeeper', closeBar), el('div', 'msg', text));
    ui().append(box);
    bar = box;
    setTimeout(() => { if (bar === box) closeBar(); }, 5000);
  }
  function ask(a) {
    if (!TOP || !a) return;
    closeBar();
    const box = el('div', 'box');
    box.style.top = '12px'; box.style.right = '12px';
    const title = a.type === 'update' ? 'Aggiornare la password?' : a.type === 'locked' ? 'Salvare la password?' : 'Salvare la password?';
    box.append(header(title, () => { send({ t: 'answer', act: 'later' }); closeBar(); }));
    const who = a.user ? `${a.user} su ${a.host}` : a.host;
    const text = a.type === 'update' ? `In ZNoteKeeper la password di «${a.title}» (${who}) è diversa. Aggiorno quella salvata?`
      : a.type === 'locked' ? `Vuoi salvare la password per ${who}? ZNoteKeeper è bloccato: aprilo dall'icona dell'estensione, sbloccalo e scegli «Salva» da lì.`
        : `Vuoi salvare la password per ${who} in «I miei secrets»?`;
    box.append(el('div', 'msg', text));
    const row = el('div', 'row');
    const btn = (label, act, cls = 'b') => {
      const b = el('button', cls, label);
      b.addEventListener('click', async e => {
        if (!e.isTrusted) return;
        b.disabled = true;
        const r = await send({ t: 'answer', act });
        closeBar();
        if (act === 'save') toast(r.ok ? (r.done === 'updated' ? 'Password aggiornata in ZNoteKeeper.' : r.done === 'saved' ? 'Salvata in «I miei secrets».' : 'Era già salvata.') : (r.error || 'Salvataggio non riuscito.'));
        if (act === 'open' && r.noPopup) toast('Clicca l\'icona di ZNoteKeeper in alto a destra.');
      });
      return b;
    };
    row.append(btn('Mai per questo sito', 'never'), btn('Non ora', 'later'));
    row.append(a.type === 'locked' ? btn('Sblocca', 'open', 'b p') : btn(a.type === 'update' ? 'Aggiorna' : 'Salva', 'save', 'b p'));
    box.append(row);
    ui().append(box);
    bar = box;
  }

  // ---------- stato dal service worker ----------
  let st = null;
  let stAt = 0;
  async function state(force) {
    if (!force && st && Date.now() - stAt < 15000) return st;
    const r = await send({ t: 'state' });
    if (!r.ok) return null;
    st = r; stAt = Date.now();
    if (r.ask) ask(r.ask);
    return st;
  }

  document.addEventListener('focusin', async e => {
    const t = e.composedPath ? e.composedPath()[0] : e.target;
    if (!(t instanceof HTMLInputElement) || !loginField(t)) return;
    const s = await state(false);
    if (!s || !s.paired || s.app || document.activeElement !== t && !(t.getRootNode() instanceof ShadowRoot)) return;
    if (s.unlocked && !s.matches.length) return;
    if (!s.unlocked && !isPw(t)) return;
    if (menuFor !== t) showMenu(t, s);
  }, true);
  document.addEventListener('focusout', () => { setTimeout(() => { if (menuFor && document.activeElement !== menuFor) closeMenu(); }, 150); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); }, true);
  addEventListener('scroll', () => { if (menu && menuFor) place(menu, menuFor); }, true);
  addEventListener('resize', () => { if (menu && menuFor) place(menu, menuFor); });

  // ---------- cattura al momento dell'invio ----------
  function pickPassword(list) {
    const vals = list.map(x => x.value).filter(Boolean);
    if (!vals.length) return null;
    if (vals.length === 1) return { el: list.find(x => x.value), pw: vals[0] };
    if (vals.length >= 3) return { el: list.filter(x => x.value)[1], pw: vals[1] }; // vecchia, nuova, conferma
    if (vals[0] === vals[1]) return { el: list.find(x => x.value), pw: vals[0] }; // nuova + conferma
    return { el: list.filter(x => x.value)[1], pw: vals[1] }; // vecchia, nuova
  }
  let lastCap = '';
  const STRICT_USER = el => /username|email/.test(el.autocomplete || '') || el.type === 'email' || /user|login|mail|account|utente/i.test((el.name || '') + ' ' + (el.id || ''));
  function capture(root) {
    let list = pwFields(root);
    if (!list.length && root !== document) list = pwFields();
    const p = pickPassword(list);
    if (!p) {
      // Accesso in due passi: prima solo il nome utente.
      const u = [...root.querySelectorAll('input')].find(x => usable(x) && isText(x) && STRICT_USER(x) && x.value);
      if (u) send({ t: 'user', user: u.value.trim() });
      return;
    }
    const u = userFieldFor(list[0]);
    const key = (u ? u.value : '') + '\n' + p.pw;
    if (key === lastCap) return;
    lastCap = key;
    send({ t: 'capture', user: u ? u.value.trim() : '', pw: p.pw }).then(() => {
      // Pagine che non cambiano indirizzo dopo l'accesso: chiediamo comunque.
      setTimeout(() => state(true), 1500);
    });
  }
  const SUBMITISH = /accedi|accesso|entra|login|log in|sign in|signin|continua|avanti|next|submit|invia|conferma|registr|sign up|crea|salva|ok\b|go\b/i;
  document.addEventListener('submit', e => { if (e.target instanceof HTMLFormElement) capture(e.target); }, true);
  document.addEventListener('keydown', e => {
    const t = e.target;
    if (e.key === 'Enter' && t instanceof HTMLInputElement && (isPw(t) || isUserField(t))) capture(t.form || document);
  }, true);
  document.addEventListener('click', e => {
    const b = e.target instanceof Element ? e.target.closest('button,input[type=submit],input[type=button],[role=button]') : null;
    if (!b || (host && host.contains(b))) return;
    const label = (b.textContent || '') + ' ' + (b.value || '') + ' ' + (b.getAttribute('aria-label') || '') + ' ' + (b.id || '') + ' ' + (b.name || '');
    if (b.type !== 'submit' && !SUBMITISH.test(label)) return;
    capture(b.form || b.closest('form') || document);
  }, true);

  // ---------- compilazione dalla finestrella dell'estensione ----------
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !msg || msg.t !== 'doFill') return false;
    const a = document.activeElement;
    fill(a instanceof HTMLInputElement && loginField(a) ? a : (pwFields()[0] || null), msg.user, msg.pw);
    reply({ ok: true });
    return false;
  });

  // All'apertura: c'è una password appena inviata da salvare?
  if (TOP) state(true);
})();
