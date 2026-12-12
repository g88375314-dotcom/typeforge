import type { GenMode } from '../generator/generate.ts';

export type LessonType =
  | 'warmup' | 'finger-position' | 'accuracy' | 'speed' | 'rhythm' | 'burst' | 'bigram' | 'trigram' | 'wordlist'
  | 'sentences' | 'paragraph' | 'error-correction' | 'numbers' | 'symbols' | 'code' | 'blind' | 'zen';

export interface LessonDef {
  type: LessonType; name: string; blurb: string;
  mode: GenMode; length: number; difficultyBias: number;
  errorMode: 'continue' | 'stop'; backspace: 'allow' | 'block';
  scenario: string;
  speedLocked?: boolean;       // accuracy drills: speed does not count, a "slow down" cue appears if you rush
  accuracyRelaxed?: boolean;   // speed drills: push the pace, small mistakes are forgiven
  metronome?: boolean;         // rhythm drills
  blind?: boolean;             // text is hidden once you start
  noTimer?: boolean;           // zen
}

export const LESSONS: Record<LessonType, LessonDef> = {
  warmup: { type: 'warmup', name: 'Warm-up', blurb: 'Easy keys you already do well, to get your fingers moving.', mode: 'words', length: 90, difficultyBias: -0.25, errorMode: 'continue', backspace: 'allow', scenario: 'drill' },
  'finger-position': { type: 'finger-position', name: 'Finger-position drill', blurb: 'Short repeating key patterns that train exactly which finger owns which key.', mode: 'keys', length: 60, difficultyBias: 0, errorMode: 'stop', backspace: 'allow', scenario: 'drill' },
  accuracy: { type: 'accuracy', name: 'Accuracy drill', blurb: 'Speed is locked: go slowly and aim for zero mistakes. The cursor waits for the right key.', mode: 'words', length: 110, difficultyBias: 0, errorMode: 'stop', backspace: 'allow', scenario: 'words', speedLocked: true },
  speed: { type: 'speed', name: 'Speed drill', blurb: 'Push the pace. Small slips are forgiven; keep moving.', mode: 'words', length: 130, difficultyBias: -0.1, errorMode: 'continue', backspace: 'block', scenario: 'words', accuracyRelaxed: true },
  rhythm: { type: 'rhythm', name: 'Rhythm drill', blurb: 'Type in time with the beat. An even rhythm is the fastest route to higher speed.', mode: 'words', length: 110, difficultyBias: -0.1, errorMode: 'continue', backspace: 'allow', scenario: 'words', metronome: true },
  burst: { type: 'burst', name: 'Burst drill', blurb: 'Short, fast, clean runs.', mode: 'words', length: 28, difficultyBias: -0.2, errorMode: 'continue', backspace: 'allow', scenario: 'drill' },
  bigram: { type: 'bigram', name: 'Letter-pair drill', blurb: 'Words and fragments packed with the letter pairs you find hardest.', mode: 'pseudo', length: 110, difficultyBias: 0, errorMode: 'continue', backspace: 'allow', scenario: 'drill' },
  trigram: { type: 'trigram', name: 'Letter-triple drill', blurb: 'Common three-letter combinations, over and over.', mode: 'pseudo', length: 110, difficultyBias: 0, errorMode: 'continue', backspace: 'allow', scenario: 'drill' },
  wordlist: { type: 'wordlist', name: 'Word practice', blurb: 'Real words, chosen to hit your weak spots.', mode: 'words', length: 120, difficultyBias: 0, errorMode: 'continue', backspace: 'allow', scenario: 'words' },
  sentences: { type: 'sentences', name: 'Sentences', blurb: 'Natural sentences that quietly contain your weak spots.', mode: 'sentences', length: 110, difficultyBias: 0, errorMode: 'continue', backspace: 'allow', scenario: 'prose' },
  paragraph: { type: 'paragraph', name: 'Paragraph', blurb: 'A longer passage for stamina and flow.', mode: 'paragraph', length: 260, difficultyBias: 0, errorMode: 'continue', backspace: 'allow', scenario: 'prose' },
  'error-correction': { type: 'error-correction', name: 'Error-correction drill', blurb: 'Built from your own recurring slips. If you slip, fix it right away and keep your rhythm.', mode: 'words', length: 110, difficultyBias: 0, errorMode: 'continue', backspace: 'allow', scenario: 'drill' },
  numbers: { type: 'numbers', name: 'Numbers', blurb: 'Digits on the top row: dates, prices, times and sums.', mode: 'numbers', length: 80, difficultyBias: 0, errorMode: 'continue', backspace: 'allow', scenario: 'numbers' },
  symbols: { type: 'symbols', name: 'Capitals and symbols', blurb: 'Shift, punctuation and symbols in small realistic chunks.', mode: 'symbols', length: 90, difficultyBias: 0, errorMode: 'continue', backspace: 'allow', scenario: 'punct' },
  code: { type: 'code', name: 'Code', blurb: 'Brackets, operators and identifiers.', mode: 'code', length: 56, difficultyBias: 0, errorMode: 'continue', backspace: 'allow', scenario: 'code' },
  blind: { type: 'blind', name: 'Blind typing', blurb: 'Read the line, then type it from memory: the text hides as soon as you start.', mode: 'words', length: 70, difficultyBias: -0.1, errorMode: 'continue', backspace: 'allow', scenario: 'drill', blind: true },
  zen: { type: 'zen', name: 'Cool-down', blurb: 'Relaxed typing with no pressure. Let your hands settle.', mode: 'sentences', length: 120, difficultyBias: -0.3, errorMode: 'continue', backspace: 'allow', scenario: 'prose', noTimer: true },
};

/** Which lesson type fits a skill item best. */
export function lessonForItem(id: string, errorDominant: boolean): LessonType {
  const cat = id.slice(0, id.indexOf(':'));
  switch (cat) {
    case 'key': return errorDominant ? 'accuracy' : 'finger-position';
    case 'bigram': return 'bigram';
    case 'trigram': return 'trigram';
    case 'word': return errorDominant ? 'accuracy' : 'wordlist';
    case 'number': return 'numbers';
    case 'shift': case 'punct': return 'symbols';
    case 'double': return 'wordlist';
    default: return 'wordlist';
  }
}
