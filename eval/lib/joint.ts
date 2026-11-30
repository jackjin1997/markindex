/**
 * Second-stage reranking by a decision model that reads its candidates together, for evaluation only.
 *
 * jevReranker() and page_rerank.ts ask about one passage per request, so no candidate is judged with the others in
 * view. scoreJointly() puts all of them in one state and asks one yes/no question per candidate against it, as
 * DecisionRAG (arXiv 2610.35868) does and as scoreSectionsJointly() does for section titles.
 */
import { orderByScore } from '../../src/rerank/passages.js'
import type { JevClient, JevQuestion } from './jev.js'

export interface JointPage { filing: string; page: number; text: string }

/** The request scoreJointly() sends, and for each name in it the index of the page in the input. */
export function jointRequest(question: string, pages: JointPage[]): { state: unknown; questions: Record<string, JevQuestion>; indexOf: Map<string, number> } {
  // Sent in filing and page order: the order of the first stage would tell the model which page it preferred.
  const order = pages.map((_, i) => i).sort((a, b) => {
    const x = pages[a]!
    const y = pages[b]!
    return x.filing < y.filing ? -1 : x.filing > y.filing ? 1 : x.page - y.page || a - b
  })
  const indexOf = new Map(order.map((i, n) => [`p${n + 1}`, i]))
  const state = { question, pages: Object.fromEntries([...indexOf].map(([name, i]) => [name, pages[i]!])) }
  const questions = Object.fromEntries(
    [...indexOf.keys()].map((name): [string, JevQuestion] => [
      name,
      { type: 'noul', instructions: `\`pages\` lists pages of filings. Does page \`${name}\` contain the information needed to answer \`question\`?` },
    ]),
  )
  return { state, questions, indexOf }
}

/** P(yes) per page in input order, from one request; null for every page when the request failed. */
export async function scoreJointly(jev: JevClient, question: string, pages: JointPage[]): Promise<(number | null)[]> {
  const out = new Array<number | null>(pages.length).fill(null)
  if (pages.length === 0) return out
  const { state, questions, indexOf } = jointRequest(question, pages)
  const answers = await jev.askMany(state, questions)
  for (const [name, i] of indexOf) out[i] = answers?.[name]?.noul ?? null
  return out
}

/** The first `m` items by score, the rest as they were. A stage with any unscored item keeps the given order. */
export function reorderTop<T>(items: T[], m: number, scores: (number | null)[]): T[] {
  const head = items.slice(0, m)
  const s = head.map((_, i) => scores[i] ?? null)
  if (s.some((x) => x === null)) return [...items]
  return [...orderByScore(head, s), ...items.slice(m)]
}

/** Paired outcomes: how many only `a` gets, how many only `b` gets, and the two-sided exact McNemar p. */
export function mcnemarExact(a: boolean[], b: boolean[]): { onlyA: number; onlyB: number; p: number } {
  let onlyA = 0
  let onlyB = 0
  a.forEach((x, i) => {
    if (x && !b[i]) onlyA++
    if (!x && b[i]) onlyB++
  })
  const n = onlyA + onlyB
  let term = 0.5 ** n // C(n, 0) / 2^n
  let tail = 0
  for (let k = 0; k <= Math.min(onlyA, onlyB); k++) {
    tail += term
    term = (term * (n - k)) / (k + 1)
  }
  return { onlyA, onlyB, p: Math.min(1, 2 * tail) }
}
