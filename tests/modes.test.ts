import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync, deflateSync } from 'node:zlib';
import { DEFAULT_MODE, MODES, buildMode, layoutForLanguage, type ModeConfig } from '../src/modes/modes.ts';
import { epubToText, extractText, htmlToText, nextPassage, normalizeForTyping, pdfContentToText, pdfToText, readZip } from '../src/library/import.ts';
import { LIB_LIMITS, addDoc, advanceDoc, removeDoc, sanitizeLibrary } from '../src/library/store.ts';
import { ARABIC, NUMPAD, QWERTY } from '../src/input/layouts.ts';
import { languageById } from '../src/data/languages.ts';
import { LearnerModel } from '../src/model/learner.ts';
import { MemoryKV } from '../src/storage/kv.ts';
import { ProfileService } from '../src/storage/profiles.ts';
import { mulberry32 } from '../src/util/rand.ts';

const ctx = (extra: object = {}) => ({ model: new LearnerModel(0), layout: QWERTY, rng: mulberry32(7), ...extra });
const cfg = (o: Partial<ModeConfig>): ModeConfig => ({ ...DEFAULT_MODE, ...o });
const typable = (t: string) => [...t].every((c) => c === '\n' || QWERTY.byChar.has(c));

/* ---------- test fixtures: tiny ZIP/EPUB and PDF builders ---------- */
function zip(files: [string, string, boolean][]): Uint8Array {
  const parts: Buffer[] = [], central: Buffer[] = [];
  let off = 0;
  for (const [name, content, compress] of files) {
    const raw = Buffer.from(content), data = compress ? deflateRawSync(raw) : raw, nm = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(compress ? 8 : 0, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(compress ? 8 : 0, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    parts.push(lh, nm, data); central.push(ch, nm);
    off += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return new Uint8Array(Buffer.concat([...parts, cd, end]));
}
const ch1 = '<html><head><title>x</title><style>p{}</style></head><body><h1>Chapter One</h1><p>It was a bright cold day in April, and the clocks were striking thirteen &amp; more.</p></body></html>';
const ch2 = '<html><body><p>Winston slipped quickly through the glass doors &mdash; but not quickly enough, &#8220;said&#8221; the narrator.</p></body></html>';
const epub = () => zip([
  ['mimetype', 'application/epub+zip', false],
  ['META-INF/container.xml', '<container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>', true],
  ['OEBPS/content.opf', '<package><metadata><dc:title>A Tiny Book</dc:title></metadata><manifest><item id="a" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="b" href="text/ch2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="b"/><itemref idref="a"/></spine></package>', true],
  ['OEBPS/ch1.xhtml', ch1, true], ['OEBPS/text/ch2.xhtml', ch2, false],
]);
const pdf = (content: string, flate: boolean) => {
  const body = flate ? deflateSync(Buffer.from(content, 'latin1')) : Buffer.from(content, 'latin1');
  return new Uint8Array(Buffer.concat([Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${body.length}${flate ? ' /Filter /FlateDecode' : ''} >>\nstream\n`), body, Buffer.from('\nendstream\nendobj\n%%EOF')]));
};
const PDF_TEXT = 'BT /F1 12 Tf 72 700 Td (The quick brown fox jumps over the lazy dog, then rests \\(briefly\\).) Tj 0 -14 Td [(Pack my box with five dozen) -250 (liquor jugs and \\101 bit more text.)] TJ ET';

/* ------------------------------ importers ------------------------------ */
test('HTML becomes clean text; entities and curly punctuation are made typeable', () => {
  const t = normalizeForTyping(htmlToText(ch1 + ch2));
  assert.ok(t.includes('Chapter One It was a bright cold day in April') && t.includes('thirteen & more.'));
  assert.ok(!/[<>{}]/.test(t.replace(/&/g, '')) && !t.includes('p{}'), 'tags and style leaked');
  assert.ok(t.includes('doors - but not quickly enough, "said" the narrator.'), t);
  assert.equal(normalizeForTyping('He said \u201Chi\u201D \u2014 wait\u2026\u00A0ok\u200B  x\ty'), 'He said "hi" - wait... ok x y');
  assert.equal(normalizeForTyping('a  b\n\n\n\nc', true), 'a b\n\nc');
  assert.equal(normalizeForTyping('ur\u200Cdu'), 'ur\u200Cdu', 'the Urdu joiner is preserved');
});
test('ZIP reader handles stored and deflated entries', async () => {
  const z = readZip(epub());
  assert.deepEqual([...z.keys()].sort(), ['META-INF/container.xml', 'OEBPS/ch1.xhtml', 'OEBPS/content.opf', 'OEBPS/text/ch2.xhtml', 'mimetype']);
  assert.equal(new TextDecoder().decode(await z.get('mimetype')!()), 'application/epub+zip');
  assert.ok(new TextDecoder().decode(await z.get('OEBPS/ch1.xhtml')!()).includes('Chapter One'));
  assert.throws(() => readZip(new Uint8Array(100)), /not a valid ZIP/);
});
test('EPUB: reads chapters in spine order with the book title', async () => {
  const r = await epubToText(epub());
  assert.equal(r.title, 'A Tiny Book');
  assert.ok(r.text.indexOf('Winston slipped') < r.text.indexOf('bright cold day'), 'the spine puts chapter 2 first');
  await assert.rejects(epubToText(zip([['x.txt', 'hello', false]])), /content list/);
});
test('PDF: extracts text from compressed and plain streams, honouring escapes and kerning gaps', async () => {
  for (const flate of [true, false]) {
    const t = normalizeForTyping(await pdfToText(pdf(PDF_TEXT, flate)));
    assert.ok(t.includes('The quick brown fox jumps over the lazy dog, then rests (briefly).'), `flate=${flate}: ${t}`);
    assert.ok(t.includes('Pack my box with five dozen liquor jugs and A bit more text.'), t);
  }
  assert.ok(pdfContentToText('BT (Hi) Tj ET').includes('Hi'));
  await assert.rejects(pdfToText(pdf('q 10 0 0 10 0 0 cm /Im0 Do Q', true)), /No readable text/);
});
test('extractText dispatches by file type and refuses what it cannot read', async () => {
  const txt = new TextEncoder().encode('\uFEFFThis is a plain text file with enough words to practise typing on for a while.');
  const r = await extractText('My Notes.txt', txt);
  assert.equal(r.title, 'My Notes'); assert.ok(r.text.startsWith('This is a plain text'));
  assert.ok((await extractText('page.html', new TextEncoder().encode('<p>' + 'word '.repeat(30) + '</p>'))).text.startsWith('word word'));
  assert.equal((await extractText('b.epub', epub())).title, 'A Tiny Book');
  assert.ok((await extractText('d.pdf', pdf(PDF_TEXT, true))).text.includes('quick brown fox'));
  await assert.rejects(extractText('image.png', new Uint8Array(10)), /Unsupported/);
  await assert.rejects(extractText('tiny.txt', new TextEncoder().encode('hi')), /too little/);
});
test('passages end on sentence boundaries and the reader position advances', () => {
  const text = 'First sentence is here. Second sentence follows it closely. Third one adds more words to read. Fourth sentence ends the page now. Fifth and last sentence.';
  let pos = 0; const got: string[] = [];
  for (let i = 0; i < 20; i++) { const p = nextPassage(text, pos, 60); if (!p) break; got.push(p.passage); pos = p.next; }
  assert.ok(got.length >= 3 && got.every((g) => /[.!?]$/.test(g)));
  assert.equal(got.join(' '), text);
  assert.equal(nextPassage(text, text.length), null);
  assert.equal(nextPassage('word '.repeat(200), 0, 100)!.passage.endsWith('word'), true);
});
test('library: limits, sanitising, progress and removal; persists per profile and in exports', async () => {
  let r = addDoc([], 'Book', 'x'.repeat(5000), 1);
  assert.ok(r.id && r.docs.length === 1);
  assert.equal(addDoc(r.docs, 'huge', 'y'.repeat(LIB_LIMITS.docChars * 3), 2).docs[1]!.text.length, LIB_LIMITS.docChars, 'one document is capped');
  let big = r.docs;
  for (let i = 0; i < 3; i++) big = addDoc(big, `b${i}`, 'y'.repeat(LIB_LIMITS.docChars), 2 + i).docs;
  assert.equal(big.length, 4);
  const over = addDoc(big, 'more', 'z'.repeat(LIB_LIMITS.docChars), 9);
  assert.ok(over.error && over.docs.length === 4, 'the total library size is capped');
  const full = Array.from({ length: LIB_LIMITS.docs }, (_, i) => ({ id: `d${i}`, title: 't', text: 'a', pos: 0, addedAt: 0 }));
  assert.ok(addDoc(full, 'one more', 'text', 3).error);
  const moved = advanceDoc(r.docs, r.id!, 999999);
  assert.equal(moved[0]!.pos, 5000);
  assert.equal(removeDoc(r.docs, r.id!).length, 0);
  assert.deepEqual(sanitizeLibrary('junk'), []);
  assert.deepEqual(sanitizeLibrary([{ id: 1 }, { id: 'a', title: 'T', text: 'hello', pos: -5 }]).map((d) => d.pos), [0]);

  const svc = new ProfileService(new MemoryKV());
  const p = await svc.init();
  await svc.saveLibrary(p.id, r.docs);
  assert.equal((await svc.getLibrary(p.id)).length, 1);
  const dump = JSON.parse(JSON.stringify(await svc.exportAll()));
  const other = new ProfileService(new MemoryKV()); await other.init(); await other.importAll(dump);
  assert.equal((await other.getLibrary(p.id)).length, 1);
  await svc.deleteProfile(p.id);
  assert.deepEqual(await svc.getLibrary(p.id), []);
});

/* ------------------------------ practice modes ------------------------------ */
test('every mode produces typeable text with the right shape', () => {
  assert.deepEqual(MODES.map((m) => m.id), ['free', 'timed', 'words', 'quote', 'zen', 'custom', 'code', 'numbers', 'library']);
  const free = buildMode(cfg({ id: 'free' }), ctx());
  assert.ok(free.text.length > 30 && typable(free.text) && free.timeLimitMs === null && free.showTimer);
  const quote = buildMode(cfg({ id: 'quote' }), ctx());
  assert.match(quote.text, /\(.+\)$/);
  const zen = buildMode(cfg({ id: 'zen' }), ctx());
  assert.ok(zen.showTimer === false && zen.text.length > 150 && zen.scroll);
});
test('timed tests carry a clock and enough text for a fast typist', () => {
  for (const [sec, min] of [[15, 150], [30, 300], [60, 700], [180, 2200], [300, 3700]] as const) {
    const m = buildMode(cfg({ id: 'timed', seconds: sec }), ctx());
    assert.equal(m.timeLimitMs, sec * 1000);
    assert.ok(m.text.length >= min, `${sec}s needs ${min} chars, got ${m.text.length}`);
    assert.ok(m.scroll && typable(m.text));
  }
});
test('word-count tests contain exactly that many words', () => {
  for (const n of [10, 25, 50, 100]) assert.equal(buildMode(cfg({ id: 'words', wordCount: n }), ctx()).text.split(' ').length, n);
});
test('code mode gives four lines in the chosen language; numbers mode supports the keypad', () => {
  const c = buildMode(cfg({ id: 'code', codeLang: 'python' }), ctx());
  assert.equal(c.text.split('\n').length, 4);
  assert.ok(/def |for |if |class |= /.test(c.text) && c.label.includes('python'));
  const top = buildMode(cfg({ id: 'numbers' }), ctx());
  assert.ok(/\d/.test(top.text) && top.layout.id === 'qwerty');
  const pad = buildMode(cfg({ id: 'numbers', numpad: true }), ctx());
  assert.equal(pad.layout, NUMPAD);
  assert.ok([...pad.text].every((c) => c === ' ' || NUMPAD.byChar.has(c)), pad.text);
});
test('custom text is normalised; empty custom text and finished documents explain themselves', () => {
  const m = buildMode(cfg({ id: 'custom', customText: 'He said \u201Chello\u201D \u2014 and left.\n\nThen   silence.' }), ctx());
  assert.equal(m.text, 'He said "hello" - and left. Then silence.');
  assert.equal(buildMode(cfg({ id: 'custom', customText: '   ' }), ctx()).error, 'Paste or import some text first.');
  assert.ok(buildMode(cfg({ id: 'library' }), ctx()).error);
  const lib = buildMode(cfg({ id: 'library' }), ctx({ libraryPassage: () => 'A passage from the book.' }));
  assert.equal(lib.text, 'A passage from the book.');
  assert.equal(buildMode(cfg({ id: 'library' }), ctx({ libraryPassage: () => null })).error !== undefined, true);
});
test('languages switch layout and direction: Arabic is right-to-left on the Arabic layout', () => {
  const ar = buildMode(cfg({ id: 'words', lang: 'ar', wordCount: 10 }), ctx());
  assert.equal(ar.layout, ARABIC); assert.equal(ar.rtl, true);
  const set = new Set(languageById('ar').words);
  assert.ok(ar.text.split(' ').every((w) => set.has(w)));
  const rur = buildMode(cfg({ id: 'zen', lang: 'rur' }), ctx());
  assert.equal(rur.layout, QWERTY); assert.equal(rur.rtl, false);
  assert.equal(layoutForLanguage(languageById('es'), QWERTY), QWERTY, 'Latin languages keep the typist\'s own layout');
  assert.equal(layoutForLanguage(languageById('hi'), QWERTY), QWERTY, 'falls back until a browser-detected layout exists');
});
