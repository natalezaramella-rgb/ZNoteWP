// Lettura di fogli di calcolo nel browser, senza librerie: Excel (.xlsx), CSV (virgola o punto e virgola) e vCard (.vcf).
// Il file non lascia il dispositivo.

/** CSV RFC 4180 con separatore indovinato (; , o tabulazione). */
export function parseCSV(text) {
  text = String(text).replace(/^﻿/, '');
  const first = text.split(/\r?\n/).find(l => l.trim()) || '';
  const cnt = ch => first.split(ch).length - 1;
  const sep = [';', ',', '\t'].sort((a, b) => cnt(b) - cnt(a))[0];
  const rows = [];
  let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
    } else if (c === '"' && f === '') q = true;
    else if (c === sep) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some(x => x.trim() !== '')) rows.push(row); row = []; }
    else f += c;
  }
  row.push(f);
  if (row.some(x => x.trim() !== '')) rows.push(row);
  return rows;
}

// ---------- ZIP (solo lettura) ----------
async function inflate(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const out = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(out);
}
/** Voci di un file ZIP: { nome: () => Promise<Uint8Array> }. */
export function unzip(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Il file non è un .xlsx valido.');
  const n = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = {};
  const dec = new TextDecoder();
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nl));
    const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
    const data = u8.subarray(start, start + csize);
    out[name] = () => method === 0 ? Promise.resolve(data) : method === 8 ? inflate(data) : Promise.reject(new Error('Compressione non supportata.'));
    p += 46 + nl + xl + cl;
  }
  return out;
}

// ---------- XLSX ----------
const xml = s => new DOMParser().parseFromString(s, 'application/xml');
const txt = async (z, n) => z[n] ? new TextDecoder().decode(await z[n]()) : '';
const colIdx = ref => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
const byTag = (node, t) => [...node.getElementsByTagNameNS('*', t)];
function excelDate(v) {
  const d = new Date(Math.round((v - 25569) * 864e5));
  return isNaN(d) ? String(v) : d.toISOString().slice(0, 10);
}
/** Fogli di un .xlsx: [{ name, rows: [[...]] }]. */
export async function readXlsx(buf) {
  const z = unzip(buf);
  const shared = [];
  const ss = await txt(z, 'xl/sharedStrings.xml');
  if (ss) for (const si of byTag(xml(ss), 'si')) shared.push(byTag(si, 't').map(t => t.textContent).join(''));
  // stili con formato data, per mostrare le date come date
  const dateStyles = new Set();
  const st = await txt(z, 'xl/styles.xml');
  if (st) {
    const sd = xml(st);
    const custom = new Set(byTag(sd, 'numFmt').filter(f => /[dy]/i.test(f.getAttribute('formatCode') || '') && !/\[h\]/.test(f.getAttribute('formatCode'))).map(f => +f.getAttribute('numFmtId')));
    const xfs = byTag(sd, 'cellXfs')[0];
    if (xfs) byTag(xfs, 'xf').forEach((xf, i) => { const id = +xf.getAttribute('numFmtId'); if ((id >= 14 && id <= 22) || custom.has(id)) dateStyles.add(i); });
  }
  const wb = xml(await txt(z, 'xl/workbook.xml'));
  const rels = xml(await txt(z, 'xl/_rels/workbook.xml.rels'));
  const target = {};
  for (const r of byTag(rels, 'Relationship')) target[r.getAttribute('Id')] = r.getAttribute('Target');
  const sheets = [];
  for (const s of byTag(wb, 'sheet')) {
    const rid = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    let t = target[rid] || '';
    t = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
    const doc = await txt(z, t);
    if (!doc) continue;
    const rows = [];
    for (const r of byTag(xml(doc), 'row')) {
      const row = [];
      for (const c of byTag(r, 'c')) {
        const i = colIdx(c.getAttribute('r') || 'A1');
        const ty = c.getAttribute('t'), v = byTag(c, 'v')[0];
        let val = '';
        if (ty === 's') val = shared[+(v ? v.textContent : 0)] ?? '';
        else if (ty === 'inlineStr') val = byTag(c, 't').map(x => x.textContent).join('');
        else if (v) { val = v.textContent; if (ty !== 'str' && ty !== 'b' && ty !== 'e' && dateStyles.has(+(c.getAttribute('s') || 0)) && isFinite(+val)) val = excelDate(+val); }
        row[i] = String(val);
      }
      for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = '';
      if (row.some(x => String(x).trim())) rows[(+r.getAttribute('r') || rows.length + 1) - 1] = row;
    }
    sheets.push({ name: s.getAttribute('name') || 'Foglio', rows: rows.filter(Boolean) });
  }
  return sheets;
}

// ---------- vCard ----------
/** Contatti da un file .vcf (anche esportato da Google Contatti o dal telefono): righe con intestazione. */
export function readVcf(text) {
  const H = ['Nome', 'Azienda', 'Ruolo', 'Email', 'Telefono', 'Cellulare', 'Indirizzo', 'CAP', 'Città', 'Provincia', 'Note'];
  const rows = [H];
  const un = String(text).replace(/\r?\n[ \t]/g, '');
  for (const card of un.split(/BEGIN:VCARD/i).slice(1)) {
    const r = {};
    for (const line of card.split(/\r?\n/)) {
      const m = line.match(/^([^:;]+)((?:;[^:]*)?):(.*)$/); if (!m) continue;
      const key = m[1].toUpperCase().replace(/^ITEM\d+\./, ''), params = m[2].toUpperCase();
      const val = m[3].replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
      if (key === 'FN') r.n = val;
      else if (key === 'N' && !r.n) { const p = m[3].split(';'); r.n = [p[1], p[2], p[0]].filter(Boolean).join(' '); }
      else if (key === 'ORG') r.az = val.split(';')[0];
      else if (key === 'TITLE' || key === 'ROLE') r.role = r.role || val;
      else if (key === 'EMAIL') r.email = r.email || val;
      else if (key === 'TEL') { if (/CELL|MOBILE/.test(params) && !r.mob) r.mob = val; else if (!r.tel) r.tel = val; }
      else if (key === 'ADR' && !r.addr) { const p = m[3].split(';').map(x => x.replace(/\\([,;\\])/g, '$1')); r.addr = [p[1], p[2]].filter(Boolean).join(' '); r.city = p[3] || ''; r.prov = p[4] || ''; r.cap = p[5] || ''; }
      else if (key === 'NOTE') r.note = val;
    }
    if (r.n || r.email || r.az) rows.push([r.n || '', r.az || '', r.role || '', r.email || '', r.tel || '', r.mob || '', r.addr || '', r.cap || '', r.city || '', r.prov || '', r.note || '']);
  }
  return rows;
}

/** Legge un file scelto dall'utente: restituisce [{ name, rows }]. */
export async function readTable(file) {
  const n = file.name.toLowerCase();
  if (n.endsWith('.xlsx') || n.endsWith('.xlsm')) return readXlsx(await file.arrayBuffer());
  if (n.endsWith('.xls')) throw new Error('Il vecchio formato .xls non è supportato: salvalo come .xlsx o .csv da Excel.');
  const buf = await file.arrayBuffer();
  let text = new TextDecoder('utf-8').decode(buf);
  if (text.includes('�')) text = new TextDecoder('windows-1252').decode(buf);
  if (n.endsWith('.vcf') || /^\s*BEGIN:VCARD/i.test(text)) return [{ name: 'Contatti', rows: readVcf(text) }];
  return [{ name: file.name, rows: parseCSV(text) }];
}
