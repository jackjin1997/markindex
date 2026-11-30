import { describe, expect, it } from 'vitest'
import type { JevAnswer, JevClient, JevQuestion } from '../../eval/lib/jev.js'
import { mcnemarExact, reorderTop, scoreJointly } from '../../eval/lib/joint.js'

const stub = (answer: (state: unknown, questions: Record<string, JevQuestion>) => Record<string, JevAnswer> | null) => {
  const seen: { state: unknown; questions: Record<string, JevQuestion> }[] = []
  const jev: JevClient = {
    model: 'stub',
    ask: async () => null,
    askMany: async (state, questions) => {
      seen.push({ state, questions })
      return answer(state, questions)
    },
    stats: () => ({ calls: 0, cached: 0, failed: 0, inputTokens: 0, callMs: 0 }),
  }
  return { jev, seen }
}

describe('scoreJointly', () => {
  const pages = [
    { filing: 'B', page: 2, text: 'b2' },
    { filing: 'A', page: 9, text: 'a9' },
    { filing: 'A', page: 3, text: 'a3' },
  ]

  it('puts all pages in one state in filing and page order and returns scores in input order', async () => {
    const { jev, seen } = stub((_s, qs) => Object.fromEntries(Object.keys(qs).map((k) => [k, { type: 'noul', noul: { p1: 0.1, p2: 0.2, p3: 0.3 }[k] }])))
    // sent order: A 3 (p1), A 9 (p2), B 2 (p3); the input order must not leak the first-stage ranking
    expect(await scoreJointly(jev, 'q?', pages)).toEqual([0.3, 0.2, 0.1])
    expect(seen).toHaveLength(1)
    expect(seen[0]!.state).toEqual({
      question: 'q?',
      pages: { p1: { filing: 'A', page: 3, text: 'a3' }, p2: { filing: 'A', page: 9, text: 'a9' }, p3: { filing: 'B', page: 2, text: 'b2' } },
    })
    expect(Object.keys(seen[0]!.questions)).toEqual(['p1', 'p2', 'p3'])
    expect(seen[0]!.questions.p2!.instructions).toContain('`p2`')
  })

  it('gives null for every page when the request fails and for a page with no probability', async () => {
    expect(await scoreJointly(stub(() => null).jev, 'q?', pages)).toEqual([null, null, null])
    const { jev } = stub((_s, qs) => Object.fromEntries(Object.keys(qs).map((k) => [k, k === 'p1' ? { type: 'noul' } : { type: 'noul', noul: 0.5 }])))
    expect(await scoreJointly(jev, 'q?', pages)).toEqual([0.5, 0.5, null])
  })

  it('sends nothing for an empty list', async () => {
    const { jev, seen } = stub(() => null)
    expect(await scoreJointly(jev, 'q?', [])).toEqual([])
    expect(seen).toHaveLength(0)
  })
})

describe('reorderTop', () => {
  it('reorders the first m by score and leaves the rest alone', () => {
    expect(reorderTop(['a', 'b', 'c', 'd'], 3, [0.1, 0.9, 0.5])).toEqual(['b', 'c', 'a', 'd'])
  })
  it('keeps the order when the stage failed, also partly', () => {
    expect(reorderTop(['a', 'b', 'c'], 2, [null, null])).toEqual(['a', 'b', 'c'])
    expect(reorderTop(['a', 'b', 'c'], 2, [null, 0.2])).toEqual(['a', 'b', 'c'])
  })
  it('accepts m beyond the list', () => {
    expect(reorderTop(['a', 'b'], 5, [0.1, 0.2])).toEqual(['b', 'a'])
  })
})

describe('mcnemarExact', () => {
  it('counts discordant pairs and gives the two-sided exact p', () => {
    const r = (n: number, m: number) => mcnemarExact([...Array(n).fill(true), ...Array(m).fill(false), true], [...Array(n).fill(false), ...Array(m).fill(true), true])
    expect(r(4, 0)).toMatchObject({ onlyA: 4, onlyB: 0, p: 0.125 })
    expect(r(4, 1)).toMatchObject({ onlyA: 4, onlyB: 1, p: 0.375 })
    expect(r(0, 0).p).toBe(1)
    expect(r(3, 3).p).toBe(1)
  })
})
