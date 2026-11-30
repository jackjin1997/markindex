/** Page suggestions for an agent's prompt, and a paired test for per-question means. For evaluation only. */
import { rng } from './rng.js'

export interface HintPage { doc_path: string; start_line: number; end_line: number }

/** The suggested pages, best first. No scores: two lists of the same pages differ in their order only. */
export function hintText(pages: HintPage[]): string {
  return [
    'A search over the pages of all filings suggests these pages for the question, most likely first. They may be the wrong page or the wrong filing: check what you read, and use the tools as usual when they do not hold the answer.',
    ...pages.map((p, i) => `${i + 1}. ${p.doc_path}, lines ${p.start_line}-${p.end_line}`),
  ].join('\n')
}

const EXACT_UP_TO = 16
const SAMPLES = 100_000

/** Two-sided sign-flip permutation test of mean difference 0: exact for few differences, else sampled (fixed seed). */
export function signFlipTest(diffs: number[]): number {
  const d = diffs.filter((x) => x !== 0)
  if (d.length === 0) return 1
  const seen = Math.abs(d.reduce((a, b) => a + b, 0)) - 1e-9
  let extreme = 0
  if (d.length <= EXACT_UP_TO) {
    const total = 2 ** d.length
    for (let mask = 0; mask < total; mask++) {
      if (Math.abs(d.reduce((s, x, i) => s + (mask & (1 << i) ? x : -x), 0)) >= seen) extreme++
    }
    return extreme / total
  }
  const r = rng(1)
  for (let k = 0; k < SAMPLES; k++) {
    let s = 0
    for (const x of d) s += r() < 0.5 ? x : -x
    if (Math.abs(s) >= seen) extreme++
  }
  return (extreme + 1) / (SAMPLES + 1)
}
