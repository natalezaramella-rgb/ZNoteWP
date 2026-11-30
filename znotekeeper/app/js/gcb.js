// Ritorno dal consenso di Google: passa codice e stato all'app (finestra o scheda) e si chiude.
(function () {
  var p = new URLSearchParams(location.search);
  var msg = { type: 'znk-gcb', code: p.get('code'), state: p.get('state'), error: p.get('error') };
  history.replaceState(null, '', location.pathname);
  var el = document.getElementById('msg');
  var go = document.getElementById('go');
  if (!msg.state) { el.textContent = 'Nessuna richiesta di collegamento in corso.'; go.hidden = false; return; }
  try { localStorage.setItem('znk-gcb', JSON.stringify(msg)); } catch (e) { /* */ }
  try { new BroadcastChannel('znk-gtasks').postMessage(msg); } catch (e) { /* */ }
  el.textContent = msg.error ? 'Collegamento annullato. Puoi chiudere questa finestra.' : 'Fatto: torna a ZNoteKeeper, il collegamento si completa lì (se l\'app è bloccata, sbloccala).';
  go.hidden = false;
  if (window.opener || window.name === 'znk-google') setTimeout(function () { window.close(); }, 800);
})();
