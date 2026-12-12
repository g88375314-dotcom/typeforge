import type { Keystroke, Metrics } from '../core/types.ts';
/** The part of a stored session the ranking code needs. */
export interface SessionRecordLike { t: number; scenario: string; expected: string; typed: string; metrics: Metrics; keystrokes: Keystroke[] }
