/** Bayesian Knowledge Tracing: P(mastered) updated after every success / failure. */
export interface BktParams { pInit: number; pLearn: number; pSlip: number; pGuess: number }
export const BKT_DEFAULT: BktParams = { pInit: 0.25, pLearn: 0.12, pSlip: 0.08, pGuess: 0.2 };
export const MASTERY_THRESHOLD = 0.95;

export function bktUpdate(pL: number, success: boolean, p: BktParams = BKT_DEFAULT): number {
  const posterior = success
    ? (pL * (1 - p.pSlip)) / (pL * (1 - p.pSlip) + (1 - pL) * p.pGuess)
    : (pL * p.pSlip) / (pL * p.pSlip + (1 - pL) * (1 - p.pGuess));
  return posterior + (1 - posterior) * p.pLearn;
}
export const isMastered = (pL: number) => pL >= MASTERY_THRESHOLD;
