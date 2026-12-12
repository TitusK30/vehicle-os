// Best-effort text extraction from simple, text-based PDFs (no OCR) so the
// offline extractor can read typical shop-generated invoices.
import zlib from 'node:zlib';

export function pdfToText(buf) {
  const src = buf.toString('latin1');
  const chunks = [];
  const re = /<<([\s\S]*?)>>\s*stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m;
  while ((m = re.exec(src))) {
    let body = Buffer.from(m[2], 'latin1');
    if (/FlateDecode/.test(m[1])) {
      try { body = zlib.inflateSync(body); } catch { continue; }
    }
    chunks.push(body.toString('latin1'));
  }
  const lines = [];
  for (const c of chunks) {
    // New text line at each text block end or positioning operator.
    for (const block of c.split(/\bET\b|\bT[mdD*]\b/)) {
      const parts = [];
      const tj = /\(((?:\\.|[^\\)])*)\)\s*Tj|\[((?:[^\]])*)\]\s*TJ/g;
      let t;
      while ((t = tj.exec(block))) {
        if (t[1] != null) parts.push(unescape(t[1]));
        else parts.push((t[2].match(/\(((?:\\.|[^\\)])*)\)/g) || []).map(s => unescape(s.slice(1, -1))).join(''));
      }
      if (parts.length) lines.push(parts.join(' '));
    }
  }
  return lines.join('\n');
}

function unescape(s) {
  return s.replace(/\\([nrtbf()\\]|\d{1,3})/g, (_, e) =>
    ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' }[e] ?? String.fromCharCode(parseInt(e, 8))));
}
