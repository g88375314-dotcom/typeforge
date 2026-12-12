export type ErrorKind =
  | 'adjacent-slip'     // hit a neighbouring key
  | 'same-finger'       // different key, same finger (e.g. e/d, u/m)
  | 'wrong-hand'        // other hand's key
  | 'double-letter'     // repeated the previous character instead of the expected one
  | 'shift-case'        // right key, wrong Shift state (a/A, ;/:)
  | 'punct-number'      // punctuation or number-row slip
  | 'layout-confusion'  // physical key matches expected char on assumed layout, but produced another
  | 'substitution';     // any other wrong character

export type KeystrokeKind = 'char' | 'backspace' | 'ime';

export interface Modifiers { shift: boolean; ctrl: boolean; alt: boolean; meta: boolean }

/** One recorded keystroke. All times are ms on the performance.now() timeline. */
export interface Keystroke {
  i: number;                 // index in the session log
  t: number;                 // keydown time
  key: string;               // KeyboardEvent.key
  code: string;              // KeyboardEvent.code (physical key)
  char: string | null;       // produced character (null for backspace)
  mods: Modifiers;
  kind: KeystrokeKind;
  pos: number;               // cursor position the keystroke acted on
  expected: string | null;   // character expected at that moment
  correct: boolean;          // char === expected (always false for backspace)
  errorKind?: ErrorKind;
  finger?: string;           // finger that physically owns the pressed key
  latency: number | null;    // keydown -> previous keydown (inter-key latency)
  flight: number | null;     // keydown -> previous keyup (negative = key rollover)
  dwell: number | null;      // keydown -> own keyup (hold time)
  corrected?: boolean;       // an erroneous keystroke that was later fixed
  correctionMs?: number;     // time from the error to the fix
}

export interface Metrics {
  durationMs: number;
  keystrokes: number;        // character keystrokes (excludes backspace)
  errors: number;            // erroneous character keystrokes (incl. later corrected)
  uncorrectedErrors: number;
  grossWpm: number;
  netWpm: number;
  effectiveWpm: number;
  rawAccuracy: number;       // 0..1 over every keystroke
  netAccuracy: number;       // 0..1 over the final text
  consistencyCv: number;     // coefficient of variation of inter-key times
  consistency: number;       // 0..100, higher is steadier
  rhythm: number;            // 0..100, robust (median/MAD based)
  burstWpm: number;          // best 10-key all-correct window
  errorsPer100: number;
  correctionMs: number | null;
  fatigueDriftPct: number | null; // + speeding up, - slowing down (2nd half vs 1st half)
  medianLatencyMs: number | null;
}
