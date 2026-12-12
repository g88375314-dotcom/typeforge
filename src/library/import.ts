/** Turn files into plain text for typing practice, entirely in the browser (nothing is uploaded). */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', mdash: '-', ndash: '-', hellip: '...' };
const decodeEntities = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === '#') { const n = e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' '; }
  return ENTITIES[e.toLowerCase()] ?? m;
});

export function htmlToText(html: string): string {
  const t = html.replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote)>/gi, '\n').replace(/<[^>]+>/g, ' ');
  return decodeEntities(t);
}

/** Make text typeable: straighten curly quotes and dashes, drop control and zero-width characters, tidy whitespace. */
export function normalizeForTyping(text: string, keepNewlines = false): string {
  let t = text.replace(/[\u2018\u2019\u201B]/g, "'").replace(/[\u201C\u201D\u201E]/g, '"').replace(/[\u2013\u2014\u2212]/g, '-').replace(/\u2026/g, '...')
    .replace(/[\u200B\uFEFF]/g, '').replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
  if (keepNewlines) return t.replace(/ +/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  t = t.replace(/\s+/g, ' ').trim();
  return t;
}

/** The next passage of about `target` characters, ending on a sentence boundary when one is close. */
export function nextPassage(text: string, pos: number, target = 300): { passage: string; next: number } | null {
  let i = Math.max(0, pos);
  while (i < text.length && /\s/.test(text[i]!)) i++;
  if (i >= text.length) return null;
  const re = /[.!?؟۔]["')\]]*(?=\s|$)/g;
  re.lastIndex = Math.min(text.length, i + Math.floor(target * 0.6));
  const m = re.exec(text);
  let end: number;
  if (m && m.index + m[0].length <= i + target * 1.5) end = m.index + m[0].length;
  else { end = Math.min(text.length, i + target); if (end < text.length) { const sp = text.lastIndexOf(' ', end); if (sp > i + target * 0.4) end = sp; } }
  return { passage: text.slice(i, end).trim(), next: end };
}

/* ------------------------------ ZIP / EPUB ------------------------------ */
async function inflate(data: Uint8Array, format: 'deflate' | 'deflate-raw'): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream(format));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Minimal ZIP reader (stored and deflated entries), enough for EPUB. */
export function readZip(bytes: Uint8Array): Map<string, () => Promise<Uint8Array>> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This file is not a valid ZIP/EPUB archive.');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = new Map<string, () => Promise<Uint8Array>>();
  for (let n = 0; n < count && p + 46 <= bytes.length; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true), local = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    out.set(name, async () => {
      const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      const raw = bytes.subarray(start, start + csize);
      return method === 0 ? raw : method === 8 ? inflate(raw, 'deflate-raw') : Promise.reject(new Error('Unsupported ZIP compression.'));
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const resolvePath = (base: string, href: string) => {
  const parts = (base + decodeURIComponent(href.split('#')[0]!)).split('/'), out: string[] = [];
  for (const s of parts) { if (s === '..') out.pop(); else if (s !== '.' && s !== '') out.push(s); }
  return out.join('/');
};

export async function epubToText(bytes: Uint8Array): Promise<{ title: string; text: string }> {
  const zip = readZip(bytes);
  const read = async (name: string) => { const f = zip.get(name); return f ? new TextDecoder().decode(await f()) : null; };
  const opfPath = (await read('META-INF/container.xml'))?.match(/full-path="([^"]+)"/)?.[1];
  if (!opfPath) throw new Error('This EPUB has no content list.');
  const opf = (await read(opfPath)) ?? '';
  const base = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const manifest = new Map<string, string>();
  for (const tag of opf.match(/<item\b[^>]*>/g) ?? []) { const id = tag.match(/\bid="([^"]+)"/)?.[1], href = tag.match(/\bhref="([^"]+)"/)?.[1]; if (id && href) manifest.set(id, href); }
  const parts: string[] = [];
  for (const m of opf.matchAll(/<itemref\b[^>]*\bidref="([^"]+)"/g)) {
    const href = manifest.get(m[1]!);
    const html = href ? await read(resolvePath(base, href)) : null;
    if (html) parts.push(htmlToText(html));
  }
  const text = parts.join('\n\n');
  if (text.replace(/\s/g, '').length < 40) throw new Error('No readable text found in this EPUB.');
  return { title: decodeEntities(opf.match(/<dc:title[^>]*>([^<]+)</)?.[1] ?? 'Book').trim(), text };
}

/* ------------------------------ PDF (best effort) ------------------------------ */
const unescapePdf = (s: string) => s.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_m, c: string) => ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' } as Record<string, string>)[c] ?? String.fromCharCode(parseInt(c, 8)));

export function pdfContentToText(content: string): string {
  const out: string[] = [];
  for (const bt of content.matchAll(/BT([\s\S]*?)ET/g)) {
    for (const m of bt[1]!.matchAll(/\[((?:\\.|[^\]\\])*)\]\s*TJ|\(((?:\\.|[^\\)])*)\)\s*(?:Tj|'|")|(T\*|Td|TD)/g)) {
      if (m[1] !== undefined) for (const part of m[1].matchAll(/\(((?:\\.|[^\\)])*)\)|(-?\d+(?:\.\d+)?)/g)) { if (part[1] !== undefined) out.push(unescapePdf(part[1])); else if (Number(part[2]) < -200) out.push(' '); }
      else if (m[2] !== undefined) out.push(unescapePdf(m[2]));
      else out.push(' ');
    }
    out.push('\n');
  }
  return out.join('');
}

/** Reads simple text PDFs. Scanned pages and fonts with custom encodings cannot be read without a full PDF engine. */
export async function pdfToText(bytes: Uint8Array): Promise<string> {
  const src = new TextDecoder('latin1').decode(bytes);
  const chunks: string[] = [];
  let idx = 0;
  for (;;) {
    const s = src.indexOf('stream', idx);
    if (s < 0) break;
    if (src[s - 1] === 'd') { idx = s + 6; continue; }              // "endstream"
    let start = s + 6;
    if (src[start] === '\r') start++;
    if (src[start] === '\n') start++;
    let end = src.indexOf('endstream', start);
    if (end < 0) break;
    const next = end + 9;
    const dict = src.slice(Math.max(0, src.lastIndexOf('obj', s)), s);
    // Use the declared length when it is a plain number (an end-of-line precedes "endstream"); otherwise trim it.
    const declared = Number(dict.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/)?.[1]);
    if (Number.isFinite(declared) && start + declared <= end) end = start + declared;
    else while (end > start && (src[end - 1] === '\n' || src[end - 1] === '\r')) end--;
    let data: Uint8Array = bytes.subarray(start, end);
    try { if (/FlateDecode/.test(dict)) data = await inflate(data, 'deflate'); } catch { idx = next; continue; }
    const text = new TextDecoder('latin1').decode(data);
    if (text.includes('BT') && text.includes('ET')) chunks.push(pdfContentToText(text));
    idx = next;
  }
  const result = chunks.join('\n');
  if ((result.match(/[A-Za-z]/g)?.length ?? 0) < 40) throw new Error('No readable text found. Scanned PDFs and some fonts cannot be read here; export the document as text and import that instead.');
  return result;
}

/* ------------------------------ entry point ------------------------------ */
export async function extractText(fileName: string, bytes: Uint8Array): Promise<{ title: string; text: string }> {
  const lower = fileName.toLowerCase();
  const title = fileName.replace(/\.[^.]+$/, '');
  let text: string;
  let t = title;
  if (lower.endsWith('.epub')) { const r = await epubToText(bytes); t = r.title || title; text = r.text; }
  else if (lower.endsWith('.pdf')) text = await pdfToText(bytes);
  else if (/\.(html?|xhtml)$/.test(lower)) text = htmlToText(new TextDecoder().decode(bytes));
  else if (/\.(txt|md|markdown|text|csv)$/.test(lower) || !/\.[a-z0-9]+$/.test(lower)) text = new TextDecoder().decode(bytes).replace(/^\uFEFF/, '');
  else throw new Error('Unsupported file type. Use .txt, .md, .html, .epub or .pdf.');
  const clean = normalizeForTyping(text);
  if (clean.length < 40) throw new Error('That file has too little text to practise with.');
  return { title: t.slice(0, 80), text: clean.slice(0, 400_000) };
}
