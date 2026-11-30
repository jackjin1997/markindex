import { describe, expect, it } from 'vitest'
import { bigrams, ndcg, trigrams } from '../../eval/zh/retrieval.js'

describe('eval/zh retrieval baselines', () => {
  it('cuts a Chinese run into overlapping two-character windows and keeps Latin runs whole', () => {
    expect(bigrams('国家法定节假日')).toEqual(['国家', '家法', '法定', '定节', '节假', '假日'])
    expect(bigrams('ISO 27001 标准')).toEqual(['iso', '27001', '标准'])
    expect(bigrams('天')).toEqual(['天'])
  })

  it('normalizes full-width forms before cutting', () => {
    expect(bigrams('ＡＢＣ认证')).toEqual(['ab', 'bc', 'c认', '认证'])
  })

  it('cuts every run into three-character windows and drops shorter runs', () => {
    expect(trigrams('节假日共多少天')).toEqual(['节假日', '假日共', '日共多', '共多少', '多少天'])
    expect(trigrams('天气 ok')).toEqual([])
  })

  it('computes nDCG@10 with binary gains', () => {
    const rel = new Set(['a', 'b'])
    expect(ndcg(['a', 'b', 'x'], rel)).toBeCloseTo(1)
    expect(ndcg(['x', 'y'], rel)).toBe(0)
    // one of two relevant passages, at rank 2: (1 / log2(3)) / (1 + 1 / log2(3))
    expect(ndcg(['x', 'a'], rel)).toBeCloseTo(1 / Math.log2(3) / (1 + 1 / Math.log2(3)))
    expect(ndcg(['a'], new Set())).toBe(0)
  })
})
