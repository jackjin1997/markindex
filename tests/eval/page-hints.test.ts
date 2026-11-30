import { describe, expect, it } from 'vitest'
import { AGENT_PROMPT } from '../../eval/financebench/run.js'
import { hintText, signFlipTest } from '../../eval/lib/hints.js'

const pages = [
  { doc_path: 'A/a.md', page: 4, start_line: 10, end_line: 30 },
  { doc_path: 'B/b.md', page: 0, start_line: 1, end_line: 9 },
]

describe('hintText', () => {
  it('lists the pages in the given order, with doc_path and line range and no score', () => {
    expect(hintText(pages).split('\n').slice(-2)).toEqual(['1. A/a.md, lines 10-30', '2. B/b.md, lines 1-9'])
  })

  it('differs between two orders of the same pages only in the order of the lines', () => {
    const a = hintText(pages).split('\n')
    const b = hintText([...pages].reverse()).split('\n')
    expect(b.slice(0, -2)).toEqual(a.slice(0, -2))
    expect(b.slice(-2)).toEqual(['1. B/b.md, lines 1-9', '2. A/a.md, lines 10-30'])
  })
})

describe('AGENT_PROMPT', () => {
  it('is unchanged without hints', () => {
    expect(AGENT_PROMPT('q?')).toBe(AGENT_PROMPT('q?', 'markindex', undefined, undefined))
    expect(AGENT_PROMPT('q?').endsWith('most important first.\n\nQuestion: q?')).toBe(true)
  })

  it('puts the hints after the question', () => {
    expect(AGENT_PROMPT('q?', 'markindex', undefined, hintText(pages))).toBe(`${AGENT_PROMPT('q?')}\n\n${hintText(pages)}`)
  })
})

describe('signFlipTest', () => {
  it('is exact for a few differences', () => {
    // all 2^5 sign patterns, two of them as extreme as the data
    expect(signFlipTest([1, 1, 1, 1, 1])).toBeCloseTo(2 / 32, 10)
    expect(signFlipTest([1, -1])).toBe(1)
  })

  it('ignores zero differences and is 1 when there are no others', () => {
    expect(signFlipTest([0, 1, 1, 1, 1, 1, 0])).toBeCloseTo(2 / 32, 10)
    expect(signFlipTest([0, 0])).toBe(1)
    expect(signFlipTest([])).toBe(1)
  })

  it('samples sign patterns for many differences, reproducibly', () => {
    const clear = Array.from({ length: 40 }, () => 1)
    expect(signFlipTest(clear)).toBeLessThan(0.001)
    const mixed = Array.from({ length: 40 }, (_, i) => (i % 2 ? 1 : -1))
    expect(signFlipTest(mixed)).toBeGreaterThan(0.5)
    expect(signFlipTest(mixed)).toBe(signFlipTest(mixed))
  })
})
