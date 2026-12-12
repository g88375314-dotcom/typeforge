import { SAMPLES } from '../data/samples.ts';

export type StageId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
export interface StageDef {
  id: StageId; name: string; instruction: string; scenario: string;
  kind: 'adaptive' | 'fixed'; min: number; max: number; optional?: boolean; pool: string[];
}

const homeRow = ['asdf jkl;', 'fjfj dkdk slsl a;a;', 'ghgh fgfg hjhj', 'flask salad', 'glad hall shall', 'alfalfa half', 'dad had ask', 'all fall flag', 'gash lash dash', 'sag hag jag', 'hall; glass', 'fdsa ;lkj', 'gfds hjkl', 'dahl flash', 'half lag glad', 'fall sagas'];
const alphabet = ['qaz qaz zaq aqz', 'wsx wsx xsw sxw', 'edc edc dec cde', 'rfv tgb rfv tgb', 'yhn ujm yhn ujm', 'ik, ik, ki, ,ik', 'ol. ol. lo. .ol', 'p;/ p;/ ;p/ /;p',
  'pack my box with five dozen liquor jugs', 'sphinx of black quartz judge my vow', 'quick zephyrs blow vexing daft jim', 'the five boxing wizards jump quickly',
  'quiz pizza', 'waxes sixty zebras', 'bravo victor yankee', 'jump over crazy dogs', 'lazy pigs quack', 'vex zany kids by jumping'];
const ngrams = ['the then than them there these those', 'and hand band stand land', 'ing ring sing bring thing', 'tion nation station motion', 'her here there where',
  'ent went sent rent', 'over under river after', 'are were more care', 'into inside thin find', 'one once only done', 'that what chat flat', 'best rest test just',
  'out about house mouse', 'eat reach teach each', 'stay still first stop', 'for form more store', 'with this which wish', 'all call fall tall'];
const words = ['the of and to in is that it for was on with', 'as be at by this have from or an they you not', 'are his but had we her she there their what said',
  'which will each about how up out them then so some', 'her would make like him into time has look two more', 'write go see number no way could people my than first',
  'water been call who oil its now find long down day did get come made may part', 'over new sound take only little work know place year live me back give most very after thing'];
const punct = ['The Quick Brown Fox, Again.', 'Hello, World! How are you?', "It's Anna's; she said: \"yes.\"", 'Dr. Smith (Boston) arrived - finally.', 'Why not? Because: time!',
  "What's new, Peter? Nothing; really.", 'Tom, Ann, and Sue went to Paris.', 'Wait... Is that really Mr. Lee?'];
const numbers = ['1234567890', '$45.99 + 12% = 57', '#7 @ 8:30 & 9/10', '2024-03-15 and 1999-12-31', '(555) 123-4567', '5 * 6 = 30 and 8 / 2 = 4', 'user@example.com', '100% 50/50 $20 #1',
  'a+b=c; x-y_z', 'room 204, floor 3, 15 min'];
const sentences = [...SAMPLES, 'the weather was cold, but the walk along the river made everyone feel better.', 'please send the report before noon so that we can review it together.'];
const code = ['for (let i = 0; i < n; i++) {', 'const sum = (a, b) => a + b;', 'if (x === y && z !== w) return;', 'def add(a, b): return a + b', 'SELECT name FROM users WHERE id = 7;',
  '<div class="box"></div>', 'git commit -m "fix bug"', 'arr.map((x) => x * 2).filter(Boolean)'];
const burst = ['the and for with that this from have', 'when you can type fast and clean'];
const slow = ['Take your time and type this sentence slowly, with care.'];

export function buildStages(opts: { includeCode: boolean; customText?: string }): StageDef[] {
  const custom = (opts.customText ?? '').replace(/\s+/g, ' ').trim();
  const chunks: string[] = [];
  for (let i = 0; i < custom.length && chunks.length < 6; i += 55) {
    const c = custom.slice(i, i + 55).trim();
    if (c.length >= 8) chunks.push(c);
  }
  const stages: StageDef[] = [
    { id: 1, name: 'Home row and index fingers', instruction: 'Type each line exactly. Keep your fingers on the home row.', scenario: 'drill', kind: 'adaptive', min: 2, max: 5, pool: homeRow },
    { id: 2, name: 'The whole alphabet, finger by finger', instruction: 'Use the correct finger for every key, even the awkward ones.', scenario: 'drill', kind: 'adaptive', min: 2, max: 6, pool: alphabet },
    { id: 3, name: 'Common letter pairs and triples', instruction: 'These letter combinations appear everywhere in English.', scenario: 'drill', kind: 'adaptive', min: 2, max: 5, pool: ngrams },
    { id: 4, name: 'Real words', instruction: 'The most frequent words in English. Type at a natural pace.', scenario: 'words', kind: 'adaptive', min: 2, max: 4, pool: words },
    { id: 5, name: 'Capitals and punctuation', instruction: 'Pay attention to Shift and punctuation keys.', scenario: 'punct', kind: 'adaptive', min: 2, max: 4, pool: punct },
    { id: 6, name: 'Numbers and symbols', instruction: 'Numbers and symbols, using the top row.', scenario: 'numbers', kind: 'adaptive', min: 2, max: 4, pool: numbers },
    { id: 7, name: 'Real sentences', instruction: 'Natural sentences. Type like you normally would.', scenario: 'prose', kind: 'adaptive', min: 2, max: 4, pool: sentences },
  ];
  if (opts.includeCode || chunks.length) {
    stages.push({ id: 8, name: chunks.length ? 'Your own text' : 'Code', instruction: chunks.length ? 'Text you provided.' : 'Code uses brackets and symbols heavily.', scenario: chunks.length ? 'custom' : 'code', kind: 'adaptive', min: 1, max: 3, optional: true, pool: chunks.length ? chunks : code });
  }
  stages.push(
    { id: 9, name: 'Maximum speed burst', instruction: 'As fast as you can! Accuracy still counts.', scenario: 'burst', kind: 'fixed', min: 2, max: 2, pool: burst },
    { id: 10, name: 'Slow accuracy pass', instruction: 'Type slowly and carefully. Aim for zero mistakes.', scenario: 'slow', kind: 'fixed', min: 1, max: 1, pool: slow },
  );
  return stages;
}
