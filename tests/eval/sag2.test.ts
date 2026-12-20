import { describe, expect, it } from 'vitest'
import type { JevAnswer, JevClient, JevQuestion } from '../../eval/lib/jev.js'
import { expansionTerms, interleave, questionExpression, retrieveExpansion, scoreRound, searchWithExpansion, tokenize, type Sag2Index } from '../../eval/lib/sag2.js'

type Asked = { state: { original_question: string; previously_retrieved_evidence: { title: string; passage: string; previous_jev_score?: number }[]; evidence_score_note?: string }; names: string[]; titles: string[] }

/** A decision model that scores a candidate by its title, and records every request. */
const stub = (score: (title: string, state: Asked['state']) => number | null, fail: (names: string[]) => boolean = () => false) => {
  const asked: Asked[] = []
  const jev: JevClient = {
    model: 'stub',
    ask: async () => null,
    askMany: async (state, questions) => {
      const s = JSON.parse(state as string) as Asked['state']
      const names = Object.keys(questions)
      const title = (q: JevQuestion) => (q.instructions as unknown as { candidate_title: string }).candidate_title
      asked.push({ state: s, names, titles: names.map((n) => title(questions[n]!)) })
      if (fail(names)) return null
      const out: Record<string, JevAnswer> = {}
      for (const n of names) {
        const p = score(title(questions[n]!), s)
        if (p !== null) out[n] = { type: 'noul', noul: p }
      }
      return out
    },
    stats: () => ({ calls: 0, cached: 0, failed: 0, inputTokens: 0, callMs: 0 }),
  }
  return { jev, asked }
}

/** An index over a few passages: a term's list is the passages that hold it, in key order. */
const fakeIndex = (docs: Record<string, string>) => {
  const keys = Object.keys(docs).sort()
  const words = new Map(keys.map((k) => [k, ` ${tokenize(docs[k]!).join(' ')} `]))
  const holds = (k: string, term: string) => words.get(k)!.includes(` ${term} `)
  const searches: string[] = []
  const index: Sag2Index = {
    frequency: (term) => keys.filter((k) => holds(k, term)).length,
    idf: (term) => {
      const f = keys.filter((k) => holds(k, term)).length
      return Math.log(1 + (keys.length - f + 0.5) / (f + 0.5))
    },
    search: (expression, skip, limit) => {
      searches.push(expression)
      const lead = /^"([^"]+)" AND \(/.exec(expression)
      const any = [...expression.matchAll(/"([^"]+)"/g)].map((m) => m[1]!)
      return keys.filter((k) => !skip.has(k) && (lead ? holds(k, lead[1]!) : any.some((t) => holds(k, t)))).slice(0, limit)
    },
    text: (k) => docs[k]!,
    title: (k) => k,
  }
  return { index, searches }
}

describe('tokenize and questionExpression', () => {
  it('lowercases, keeps letters and digits, and drops stopwords', () => {
    expect(tokenize("What is 3M's FY2018 capital-expenditure?")).toEqual(['3m', 's', 'fy2018', 'capital', 'expenditure'])
  })

  it('ORs the distinct words of the question as quoted strings', () => {
    expect(questionExpression('Net income, and net margin')).toBe('"net" OR "income" OR "margin"')
  })
})

describe('expansionTerms', () => {
  const index = { frequency: (t: string) => ({ common: 90, rare: 2, 'acme widgets': 3, acme: 40, widgets: 40, '2019': 5, revenue: 50 })[t] ?? 0, idf: (t: string) => ({ common: 0.1, rare: 4, 'acme widgets': 3.5, acme: 1, widgets: 1, '2019': 3, revenue: 0.7 })[t] ?? 0 }

  it('ranks rare terms first and leaves out question words, digits and terms the index lacks', () => {
    const terms = expansionTerms(index, 'What was revenue?', [{ text: 'common rare 2019 unseen revenue', score: 1 }], 10)
    expect(terms.map((t) => t.term)).toEqual(['rare', 'common'])
    expect(terms[0]).toMatchObject({ kind: 'word', df: 2, tf: 1 })
  })

  it('keeps digit terms when asked to', () => {
    expect(expansionTerms(index, 'What was revenue?', [{ text: 'common 2019', score: 1 }], 10, true).map((t) => t.term)).toEqual(['2019', 'common'])
  })

  it('takes a run of capitalized words as one phrase', () => {
    const terms = expansionTerms(index, 'What was revenue?', [{ text: 'sold to Acme Widgets last year', score: 1 }], 10)
    expect(terms[0]).toMatchObject({ term: 'acme widgets', kind: 'name' })
    expect(terms.map((t) => t.term)).not.toContain('acme')
  })

  it('prefers a term that shares a sentence with words of the question', () => {
    const idx = { frequency: () => 5, idf: (t: string) => (t === 'revenue' ? 2 : 1) }
    const terms = expansionTerms(idx, 'What was revenue?', [{ text: 'Segment revenue rose. Headcount fell.', score: 1 }], 10)
    expect(terms.map((t) => t.term)).toEqual(['rose', 'segment', 'fell', 'headcount'])
    expect(terms[0]!.score).toBeCloseTo(3)
    expect(terms[2]!.score).toBeCloseTo(1)
  })

  it('weights a term by the score of its seed and keeps the better of two seeds', () => {
    const idx = { frequency: () => 5, idf: () => 1 }
    const terms = expansionTerms(idx, 'q', [{ text: 'alpha shared', score: 0.2 }, { text: 'beta shared', score: 0.8 }], 10)
    expect(Object.fromEntries(terms.map((t) => [t.term, t.score]))).toEqual({ beta: 1, shared: 1, alpha: 0.625 })
  })

  it('stops at the limit', () => {
    expect(expansionTerms({ frequency: () => 1, idf: () => 1 }, 'q', [{ text: 'aa bb cc dd', score: 1 }], 2)).toHaveLength(2)
  })
})

describe('interleave and retrieveExpansion', () => {
  it('takes rank 1 of every list, then rank 2, without repeats, up to the limit', () => {
    expect(interleave([['a', 'b', 'c'], ['a', 'd'], ['e']], 10)).toEqual(['a', 'e', 'b', 'd', 'c'])
    expect(interleave([['a', 'b'], ['c', 'd']], 3)).toEqual(['a', 'c', 'b'])
    expect(interleave([], 3)).toEqual([])
  })

  it('runs one search per term, requiring the term and ranking by all terms and the question', () => {
    const { index, searches } = fakeIndex({ a: 'alpha', b: 'beta', c: 'alpha beta', d: 'gamma' })
    const term = (t: string) => ({ term: t, score: 1, kind: 'word' as const, df: 1, tf: 1 })
    expect(retrieveExpansion(index, '"q"', [term('alpha'), term('beta')], new Set(['c']), 10)).toEqual(['a', 'b'])
    expect(searches).toEqual(['"alpha" AND ("alpha" OR "beta" OR ("q"))', '"beta" AND ("alpha" OR "beta" OR ("q"))'])
  })
})

describe('scoreRound', () => {
  const cand = (key: string, text = key, score = 0) => ({ key, title: key, text, score })

  it('asks one question per candidate against the question and the evidence', async () => {
    const { jev, asked } = stub((t) => (t === 'a' ? 0.9 : 0.1))
    expect(await scoreRound(jev, 'q?', [cand('a'), cand('b')], [cand('e', 'evidence text', 0.7)], false)).toEqual([0.9, 0.1])
    expect(asked).toHaveLength(1)
    expect(asked[0]!.state).toEqual({ original_question: 'q?', previously_retrieved_evidence: [{ title: 'e', passage: 'evidence text' }] })
    expect(asked[0]!.names).toEqual(['candidate_0', 'candidate_1'])
  })

  it('adds the earlier scores and a note about them when asked to', async () => {
    const { jev, asked } = stub(() => 0.5)
    await scoreRound(jev, 'q?', [cand('a')], [cand('e', 'x', 0.7)], true)
    expect(asked[0]!.state.previously_retrieved_evidence).toEqual([{ title: 'e', passage: 'x', previous_jev_score: 0.7 }])
    expect(asked[0]!.state.evidence_score_note).toContain('tentative')
  })

  it('cuts evidence to 4,000 characters and splits long candidates over several requests', async () => {
    const { jev, asked } = stub(() => 0.5)
    const long = 'x'.repeat(60_000)
    const scores = await scoreRound(jev, 'q?', [cand('a', long), cand('b', long), cand('c', long), cand('d', long), cand('e', long), cand('f', long), cand('g', long)], [cand('e', long)], false)
    expect(scores).toEqual([0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5])
    expect(asked[0]!.state.previously_retrieved_evidence[0]!.passage).toHaveLength(4000)
    // a judged passage is cut to 24,000 characters, about 8,000 tokens: five fit under 48,000 with the state
    expect(asked.map((a) => a.names.length).sort()).toEqual([2, 5])
  })

  it('halves a failed request and gives null only to the candidate that fails alone', async () => {
    const { jev, asked } = stub(() => 0.5, (names) => names.includes('candidate_2'))
    expect(await scoreRound(jev, 'q?', [cand('a'), cand('b'), cand('c'), cand('d')], [], false)).toEqual([0.5, 0.5, null, 0.5])
    expect(asked.map((a) => a.names.length)).toEqual([4, 2, 2, 1, 1])
  })

  it('gives null to a candidate the answer leaves out', async () => {
    expect(await scoreRound(stub((t) => (t === 'a' ? null : 0.3)).jev, 'q?', [cand('a'), cand('b')], [], false)).toEqual([null, 0.3])
  })
})

describe('searchWithExpansion', () => {
  // The question finds two pages on revenue; the page that answers it shares no word with the question and is
  // reached only through "zeta", a term of the best first page. Its own term "margin" then finds one more page.
  const docs = {
    p1: 'revenue rose. zeta segment grew',
    p2: 'revenue fell',
    p3: 'zeta margin was nine percent',
    p4: 'unrelated text',
    p5: 'margin notes',
  }
  const score = (title: string) => ({ p1: 0.8, p2: 0.1, p3: 0.95, p4: 0, p5: 0.2 })[title] ?? 0
  const options = { hops: 2, candidates: 10, seeds: 1, terms: 5 }

  it('judges the first pool, then the pages found through terms of the best page', async () => {
    const { index } = fakeIndex(docs)
    const { jev, asked } = stub(score)
    const r = await searchWithExpansion(index, jev, 'What was revenue?', options)
    expect(r.first).toEqual(['p1', 'p2'])
    expect(r.hops[0]).toMatchObject({ order: ['p1', 'p2'], judged: 2, terms: [] })
    expect(r.hops[1]!.terms.map((t) => t.term)).toContain('zeta')
    expect(r.hops[1]!.order[0]).toBe('p3')
    expect(r.hops[1]!.seen.sort()).toEqual(['p1', 'p2', 'p3'])
    expect(r.failed).toBe(0)
    // the expansion round is judged with the seed page as context
    expect(asked[1]!.state.previously_retrieved_evidence.map((e) => e.title)).toContain('p1')
  })

  it('judges earlier pages again in the second round, with their scores as context', async () => {
    const { index } = fakeIndex(docs)
    const { jev, asked } = stub(score)
    const r = await searchWithExpansion(index, jev, 'What was revenue?', options)
    expect(r.hops).toHaveLength(3)
    expect(r.hops[2]!.terms.map((t) => t.term)).toContain('margin')
    expect(r.hops[2]!.seen).toContain('p5')
    const last = asked.at(-1)!
    expect(last.state.evidence_score_note).toBeDefined()
    expect(last.state.previously_retrieved_evidence[0]).toMatchObject({ title: 'p3', previous_jev_score: 0.95 })
    expect(r.hops[2]!.order[0]).toBe('p3')
  })

  it('stops after the first pool with hops: 0', async () => {
    const { index } = fakeIndex(docs)
    const { jev, asked } = stub(score)
    const r = await searchWithExpansion(index, jev, 'What was revenue?', { ...options, hops: 0 })
    expect(r.hops).toHaveLength(1)
    expect(asked).toHaveLength(1)
  })

  it('starts from a given pool, and fills it with the keyword search only when asked to', async () => {
    const { index } = fakeIndex(docs)
    const given = await searchWithExpansion(index, stub(score).jev, 'What was revenue?', { ...options, hops: 0, first: ['p4'] })
    expect(given.first).toEqual(['p4'])
    const filled = await searchWithExpansion(index, stub(score).jev, 'What was revenue?', { ...options, hops: 0, first: ['p4'], fill: true })
    expect(filled.first).toEqual(['p4', 'p1', 'p2'])
    expect(filled.hops[0]!.order).toEqual(['p1', 'p2', 'p4'])
  })

  it('counts failed judgments and scores them zero', async () => {
    const { index } = fakeIndex(docs)
    const r = await searchWithExpansion(index, stub(score, () => true).jev, 'What was revenue?', { ...options, hops: 0 })
    expect(r.failed).toBe(2)
    expect(r.hops[0]!.order).toEqual(['p1', 'p2'])
  })

  it('returns nothing for a question without a searchable word', async () => {
    const { index } = fakeIndex(docs)
    const { jev, asked } = stub(score)
    expect(await searchWithExpansion(index, jev, 'What is it?', options)).toEqual({ hops: [], first: [], failed: 0 })
    expect(asked).toHaveLength(0)
  })
})
