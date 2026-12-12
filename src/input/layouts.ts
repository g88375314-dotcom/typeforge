/** Physical-keyboard model: which finger owns which key, key geometry, and character mapping. */
export type Finger = 'L5' | 'L4' | 'L3' | 'L2' | 'R2' | 'R3' | 'R4' | 'R5' | 'TH';
export type Hand = 'L' | 'R' | 'T';

export interface KeyDef {
  code: string;
  base: string;
  shift: string;
  finger: Finger;
  row: number;
  x: number;   // staggered horizontal position, in key widths
}

export type Script = 'latin' | 'arabic' | 'devanagari' | 'numpad';
export interface Layout {
  id: string;
  name: string;
  script: Script;
  keys: KeyDef[];
  byCode: Map<string, KeyDef>;
  byChar: Map<string, { key: KeyDef; shift: boolean }>;
  neighbors: Map<string, Set<string>>;
}

export const handOf = (f: Finger): Hand => (f === 'TH' ? 'T' : (f[0] as Hand));

type Spec = [code: string, base: string, shift: string, finger: Finger];

const ROW_OFFSET = [0, 0.5, 0.75, 1.25];

export interface LayoutOpts { offsets?: number[]; space?: boolean; script?: Script }

export function makeLayout(id: string, name: string, rows: Spec[][], opts: LayoutOpts = {}): Layout {
  const offsets = opts.offsets ?? ROW_OFFSET;
  const keys: KeyDef[] = [];
  rows.forEach((row, r) =>
    row.forEach(([code, base, shift, finger], c) =>
      keys.push({ code, base, shift, finger, row: r, x: c + (offsets[r] ?? 0) })),
  );
  if (opts.space !== false) keys.push({ code: 'Space', base: ' ', shift: ' ', finger: 'TH', row: 4, x: 5 });

  const byCode = new Map(keys.map((k) => [k.code, k]));
  const byChar = new Map<string, { key: KeyDef; shift: boolean }>();
  for (const k of keys) {
    if (!byChar.has(k.base)) byChar.set(k.base, { key: k, shift: false });
    if (k.shift !== k.base && !byChar.has(k.shift)) byChar.set(k.shift, { key: k, shift: true });
  }
  const neighbors = new Map<string, Set<string>>();
  for (const a of keys) {
    const set = new Set<string>();
    if (a.code !== 'Space') {
      for (const b of keys) {
        if (b === a || b.code === 'Space') continue;
        if (Math.hypot(a.x - b.x, a.row - b.row) < 1.3) set.add(b.code);
      }
    }
    neighbors.set(a.code, set);
  }
  return { id, name, script: opts.script ?? 'latin', keys, byCode, byChar, neighbors };
}

const digits = (): Spec[] => [
  ['Backquote', '`', '~', 'L5'], ['Digit1', '1', '!', 'L5'], ['Digit2', '2', '@', 'L4'],
  ['Digit3', '3', '#', 'L3'], ['Digit4', '4', '$', 'L2'], ['Digit5', '5', '%', 'L2'],
  ['Digit6', '6', '^', 'R2'], ['Digit7', '7', '&', 'R2'], ['Digit8', '8', '*', 'R3'],
  ['Digit9', '9', '(', 'R4'], ['Digit0', '0', ')', 'R5'], ['Minus', '-', '_', 'R5'], ['Equal', '=', '+', 'R5'],
];

export const QWERTY: Layout = makeLayout('qwerty', 'QWERTY (US)', [
  digits(),
  [['KeyQ', 'q', 'Q', 'L5'], ['KeyW', 'w', 'W', 'L4'], ['KeyE', 'e', 'E', 'L3'], ['KeyR', 'r', 'R', 'L2'],
   ['KeyT', 't', 'T', 'L2'], ['KeyY', 'y', 'Y', 'R2'], ['KeyU', 'u', 'U', 'R2'], ['KeyI', 'i', 'I', 'R3'],
   ['KeyO', 'o', 'O', 'R4'], ['KeyP', 'p', 'P', 'R5'], ['BracketLeft', '[', '{', 'R5'],
   ['BracketRight', ']', '}', 'R5'], ['Backslash', '\\', '|', 'R5']],
  [['KeyA', 'a', 'A', 'L5'], ['KeyS', 's', 'S', 'L4'], ['KeyD', 'd', 'D', 'L3'], ['KeyF', 'f', 'F', 'L2'],
   ['KeyG', 'g', 'G', 'L2'], ['KeyH', 'h', 'H', 'R2'], ['KeyJ', 'j', 'J', 'R2'], ['KeyK', 'k', 'K', 'R3'],
   ['KeyL', 'l', 'L', 'R4'], ['Semicolon', ';', ':', 'R5'], ['Quote', "'", '"', 'R5']],
  [['KeyZ', 'z', 'Z', 'L5'], ['KeyX', 'x', 'X', 'L4'], ['KeyC', 'c', 'C', 'L3'], ['KeyV', 'v', 'V', 'L2'],
   ['KeyB', 'b', 'B', 'L2'], ['KeyN', 'n', 'N', 'R2'], ['KeyM', 'm', 'M', 'R2'], ['Comma', ',', '<', 'R3'],
   ['Period', '.', '>', 'R4'], ['Slash', '/', '?', 'R5']],
]);

export const LAYOUTS: Record<string, Layout> = { qwerty: QWERTY };

export const keyForChar = (l: Layout, ch: string) => l.byChar.get(ch);
export const keyForCode = (l: Layout, code: string) => l.byCode.get(code);

/* ---------------- other Latin layouts (same physical keys and fingers, different characters) ---------------- */

type Over = Record<string, [string, string]>;

function derive(id: string, name: string, over: Over, script: Script = 'latin'): Layout {
  const rows: Spec[][] = [[], [], [], []];
  for (const k of QWERTY.keys) {
    if (k.code === 'Space') continue;
    const o = over[k.code];
    rows[k.row]!.push([k.code, o ? o[0] : k.base, o ? o[1] : k.shift, k.finger]);
  }
  return makeLayout(id, name, rows, { script });
}

const up = (c: string): [string, string] => [c, c.toUpperCase()];

export const DVORAK = derive('dvorak', 'Dvorak (US)', {
  KeyQ: ["'", '"'], KeyW: [',', '<'], KeyE: ['.', '>'], KeyR: up('p'), KeyT: up('y'), KeyY: up('f'), KeyU: up('g'), KeyI: up('c'), KeyO: up('r'), KeyP: up('l'),
  BracketLeft: ['/', '?'], BracketRight: ['=', '+'],
  KeyS: up('o'), KeyD: up('e'), KeyF: up('u'), KeyG: up('i'), KeyH: up('d'), KeyJ: up('h'), KeyK: up('t'), KeyL: up('n'), Semicolon: up('s'), Quote: ['-', '_'],
  KeyZ: [';', ':'], KeyX: up('q'), KeyC: up('j'), KeyV: up('k'), KeyB: up('x'), KeyN: up('b'), Comma: up('w'), Period: up('v'), Slash: up('z'),
  Minus: ['[', '{'], Equal: [']', '}'],
});

export const COLEMAK = derive('colemak', 'Colemak', {
  KeyE: up('f'), KeyR: up('p'), KeyT: up('g'), KeyY: up('j'), KeyU: up('l'), KeyI: up('u'), KeyO: up('y'), KeyP: [';', ':'],
  KeyS: up('r'), KeyD: up('s'), KeyF: up('t'), KeyG: up('d'), KeyJ: up('n'), KeyK: up('e'), KeyL: up('i'), Semicolon: up('o'), KeyN: up('k'),
});

export const AZERTY = derive('azerty', 'AZERTY (French)', {
  KeyQ: up('a'), KeyW: up('z'), KeyA: up('q'), KeyZ: up('w'), Semicolon: up('m'), KeyM: [',', '?'], Comma: [';', '.'], Period: [':', '/'], Slash: ['!', '§'],
  Quote: ['ù', '%'], BracketLeft: ['^', '¨'], BracketRight: ['$', '£'], Backslash: ['*', 'µ'], Backquote: ['²', '²'],
  Digit1: ['&', '1'], Digit2: ['é', '2'], Digit3: ['"', '3'], Digit4: ["'", '4'], Digit5: ['(', '5'], Digit6: ['-', '6'], Digit7: ['è', '7'], Digit8: ['_', '8'], Digit9: ['ç', '9'], Digit0: ['à', '0'],
  Minus: [')', '°'], Equal: ['=', '+'],
});

export const QWERTZ = derive('qwertz', 'QWERTZ (German)', {
  KeyY: up('z'), KeyZ: up('y'), Minus: ['ß', '?'], Equal: ['´', '`'], BracketLeft: ['ü', 'Ü'], BracketRight: ['+', '*'], Semicolon: ['ö', 'Ö'], Quote: ['ä', 'Ä'],
  Backslash: ['#', "'"], Slash: ['-', '_'], Backquote: ['^', '°'],
  Digit2: ['2', '"'], Digit3: ['3', '§'], Digit4: ['4', '$'], Digit6: ['6', '&'], Digit7: ['7', '/'], Digit8: ['8', '('], Digit9: ['9', ')'], Digit0: ['0', '='],
});

export const ES = derive('es', 'Spanish (ES)', {
  Backquote: ['º', 'ª'], Digit2: ['2', '"'], Digit3: ['3', '·'], Digit4: ['4', '$'], Digit6: ['6', '&'], Digit7: ['7', '/'], Digit8: ['8', '('], Digit9: ['9', ')'], Digit0: ['0', '='],
  Minus: ["'", '?'], Equal: ['¡', '¿'], BracketLeft: ['`', '^'], BracketRight: ['+', '*'], Semicolon: ['ñ', 'Ñ'], Quote: ['´', '¨'], Backslash: ['ç', 'Ç'],
  Comma: [',', ';'], Period: ['.', ':'], Slash: ['-', '_'],
});

/** Arabic (101). Shift gives the hamza forms and the Arabic question mark; other Shift-layer diacritics are not modelled. */
const ar = (c: string): [string, string] => [c, c];
export const ARABIC = derive('arabic', 'Arabic (101)', {
  Backquote: ar('ذ'), KeyQ: ar('ض'), KeyW: ar('ص'), KeyE: ar('ث'), KeyR: ar('ق'), KeyT: ar('ف'), KeyY: ['غ', 'إ'], KeyU: ar('ع'), KeyI: ar('ه'), KeyO: ar('خ'), KeyP: ar('ح'),
  BracketLeft: ar('ج'), BracketRight: ar('د'), KeyA: ar('ش'), KeyS: ar('س'), KeyD: ar('ي'), KeyF: ar('ب'), KeyG: ar('ل'), KeyH: ['ا', 'أ'], KeyJ: ar('ت'), KeyK: ar('ن'), KeyL: ar('م'),
  Semicolon: ar('ك'), Quote: ar('ط'), KeyZ: ar('ئ'), KeyX: ar('ء'), KeyC: ar('ؤ'), KeyV: ar('ر'), KeyB: ar('لا'), KeyN: ['ى', 'آ'], KeyM: ar('ة'), Comma: ar('و'), Period: ar('ز'), Slash: ['ظ', '؟'],
}, 'arabic');

/** Numeric keypad (right hand). Only keyboards that have one can use it. */
export const NUMPAD = makeLayout('numpad', 'Numeric keypad', [
  [['NumpadDivide', '/', '/', 'R3'], ['NumpadMultiply', '*', '*', 'R4'], ['NumpadSubtract', '-', '-', 'R5']],
  [['Numpad7', '7', '7', 'R2'], ['Numpad8', '8', '8', 'R3'], ['Numpad9', '9', '9', 'R4'], ['NumpadAdd', '+', '+', 'R5']],
  [['Numpad4', '4', '4', 'R2'], ['Numpad5', '5', '5', 'R3'], ['Numpad6', '6', '6', 'R4']],
  [['Numpad1', '1', '1', 'R2'], ['Numpad2', '2', '2', 'R3'], ['Numpad3', '3', '3', 'R4'], ['NumpadEnter', '\n', '\n', 'R5']],
  [['Numpad0', '0', '0', 'TH'], ['NumpadDecimal', '.', '.', 'R4']],
], { offsets: [0, 0, 0, 0, 0], space: false, script: 'numpad' });

LAYOUTS['es'] = ES;
LAYOUTS['arabic'] = ARABIC;
LAYOUTS['numpad'] = NUMPAD;
LAYOUTS['dvorak'] = DVORAK;
LAYOUTS['colemak'] = COLEMAK;
LAYOUTS['azerty'] = AZERTY;
LAYOUTS['qwertz'] = QWERTZ;
export const layoutById = (id: string | null | undefined): Layout => (id ? LAYOUTS[id] : undefined) ?? QWERTY;
/** Layouts offered for typing the main keyboard (the keypad is chosen separately). */
export const layoutOptions = () => Object.values(LAYOUTS).filter((l) => l.script !== 'numpad').map((l) => ({ id: l.id, name: l.name }));
export const LAYOUT_OPTIONS = layoutOptions();

/**
 * Build a layout from what the browser reports for the user's CURRENT keyboard (navigator.keyboard.getLayoutMap()).
 * This is accurate for any language the user has switched their OS keyboard to, including Urdu and Hindi, without
 * us having to hard-code every table. Only the base layer is known; Shift is assumed to upper-case Latin letters.
 */
export function layoutFromMap(map: ReadonlyMap<string, string>, id = 'detected', name = 'My keyboard (detected)'): Layout {
  const rows: Spec[][] = [[], [], [], []];
  let script: Script = 'latin';
  for (const k of QWERTY.keys) {
    if (k.code === 'Space') continue;
    const m = map.get(k.code);
    const base = m && m.length >= 1 ? m : k.base;
    if (/[\u0600-\u06FF]/.test(base)) script = 'arabic'; else if (/[\u0900-\u097F]/.test(base)) script = 'devanagari';
    const shift = base.length === 1 && base.toUpperCase() !== base ? base.toUpperCase() : base;
    rows[k.row]!.push([k.code, base, shift, k.finger]);
  }
  return makeLayout(id, name, rows, { script });
}
export function registerLayout(l: Layout): void { LAYOUTS[l.id] = l; }
