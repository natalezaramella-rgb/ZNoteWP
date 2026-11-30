// Genera tutte le icone di ZNoteKeeper dal segno scelto in marks.js.
// Uso: node tools/icone/make-icons.js a   (serve Playwright con Chromium)
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const MARKS = require('./marks.js');

const BG = '#0A0C10';
const mark = MARKS[process.argv[2] || 'f'];
const small = MARKS[MARKS.small];
if (!mark) throw new Error('variante sconosciuta');
const out = path.join(__dirname, '../../znotekeeper/app/icons');

// Icona «any»: tessera nera arrotondata, angoli trasparenti (Windows, favicon, scheda).
const tileOf = m => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="${BG}"/>${m}</svg>`;
const tile = tileOf(mark), tileSmall = tileOf(small);
// Versione chiara (tema chiaro dell'app): fondo chiaro, foglio nero, Z e chiave gialle.
const LIGHT = '#F4F5F3';
const invert = m => m.replace(/#FFD500/g, '#TMP').replace(/#0A0C10/g, '#FFD500').replace(/#TMP/g, '#0A0C10');
const tileLight = m => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="${LIGHT}"/>${invert(m)}</svg>`;
// favicon.svg segue da sola il tema chiaro/scuro del browser
const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><style>.l{display:none}@media (prefers-color-scheme:light){.d{display:none}.l{display:inline}}</style><g class="d"><rect width="512" height="512" rx="112" fill="${BG}"/>${small}</g><g class="l"><rect width="512" height="512" rx="112" fill="${LIGHT}"/>${invert(small)}</g></svg>`;
// Pieno fino ai bordi: iOS e Android ritagliano da soli la forma (maskable: segno al 80% nella zona sicura).
const full = s => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${BG}"/><g transform="translate(256 256) scale(${s}) translate(-256 -256)">${mark}</g></svg>`;
// Distintivo delle notifiche Android: solo la sagoma, bianca su trasparente.
const badge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="80 80 352 352">${MARKS[MARKS.badge].replace(/fill="#FFD500"/g, 'fill="#fff"').replace(/<[^>]*fill="#0A0C10"[^>]*\/>/g, '')}</svg>`;

const PNG = [
  ['icon-16.png', tileSmall, 16], ['icon-32.png', tileSmall, 32], ['icon-48.png', tile, 48], ['icon-72.png', tile, 72],
  ['icon-96.png', tile, 96], ['icon-144.png', tile, 144], ['icon-192.png', tile, 192], ['icon-256.png', tile, 256],
  ['icon-512.png', tile, 512], ['maskable-192.png', full(0.8), 192], ['maskable-512.png', full(0.8), 512],
  ['apple-touch-icon.png', full(0.92), 180], ['badge-96.png', badge, 96],
];

// .ico con immagini PNG dentro (16, 32, 48): favicon classica e icona di Windows.
function ico(files) {
  const bufs = files.map(f => fs.readFileSync(path.join(out, f)));
  const head = Buffer.alloc(6 + 16 * bufs.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(bufs.length, 4);
  let off = head.length;
  bufs.forEach((b, i) => {
    const sz = b.readUInt32BE(16), e = 6 + 16 * i;
    head.writeUInt8(sz >= 256 ? 0 : sz, e); head.writeUInt8(sz >= 256 ? 0 : sz, e + 1);
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(b.length, e + 8); head.writeUInt32LE(off, e + 12);
    off += b.length;
  });
  return Buffer.concat([head, ...bufs]);
}

(async () => {
  fs.writeFileSync(path.join(out, 'logo.svg'), tile + '\n');
  fs.writeFileSync(path.join(out, 'logo-light.svg'), tileLight(mark) + '\n');
  fs.writeFileSync(path.join(out, 'favicon.svg'), favicon + '\n');
  const b = await chromium.launch();
  const p = await b.newPage();
  for (const [name, svg, size] of PNG) {
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(`<style>html,body{margin:0;background:transparent}img{display:block}</style><img width="${size}" height="${size}" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}">`);
    await p.waitForTimeout(50);
    await p.screenshot({ path: path.join(out, name), omitBackground: true });
  }
  await b.close();
  fs.writeFileSync(path.join(out, 'favicon.ico'), ico(['icon-16.png', 'icon-32.png', 'icon-48.png']));
  console.log('icone scritte in', out);
})();
