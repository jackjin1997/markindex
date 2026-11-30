/**
 * Does judging the best pages together, in one request, put the evidence page first more often than judging each
 * page alone (page_rerank.ts)?
 *
 *   npx tsx eval/financebench/page_rerank_joint.ts --db eval/financebench/runs/lib368.db \
 *     --pool eval/financebench/runs/baseline/retrieval-dense-top100.json --cache eval/financebench/runs/jev-page-cache.jsonl \
 *     --out eval/financebench/runs/rerank-joint.json [--dry-run] [--limit 10]
 *
 * Stage 1 is page_rerank.ts, unchanged: one request per page of the pool, on its full text (read from --cache).
 * Stage 2 reorders its first m pages, m = 10 (primary) and 20:
 *   isolated  one request per page again, on a stretch of the page   (control: what cutting the page does)
 *   joint     one request with all m stretches, one question per page
 * Both see the same stretches, 60,000 characters in all. Joint against isolated is mostly the effect of the shared
 * context; the joint request also carries page numbers and words its question a little differently. Pages after the
 * first m keep their place: recall at k >= m cannot change.
 *
 * A page short enough to be sent whole asks the same question as in stage 1 and is read from the cache.
 *
 * Fixed before the first run: the primary comparison is evidence page first at m = 10. Joint counts as better only
 * if it beats both stage 1 and the isolated control with exact McNemar p < 0.05 and at least 5 points net.
 *
 * `--dry-run` sends nothing (no key needed): it reads stage 1 from the cache, reports what is missing, and prints
 * the size of the requests a real run would send. The output holds ids and numbers only.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { openStore } from '../../src/store/db.js'
import { jevConfigFromEnv } from '../../src/rerank/jev.js'
import { bestWindow, orderByScore, queryTerms } from '../../src/rerank/passages.js'
import { jevClient, type JevClient } from '../lib/jev.js'
import { jointRequest, mcnemarExact, reorderTop, scoreJointly } from '../lib/joint.js'
import { loadDocs } from './toc_route.js'

const HERE = import.meta.dirname
const log = (s: string) => process.stderr.write(`${s}\n`)
const KS = [1, 3, 5, 10, 20] as const
const MS = [10, 20] as const
/** Characters of page text per request (the model allows 32k tokens for the state and one question). */
const STATE_CHARS = 60_000
/** page_rerank.ts's wording, so that stage 1 is found in its cache. */
const INSTRUCTIONS = 'Does `page`, a page of `filing`, contain the information needed to answer `question`?'

interface Question { financebench_id: string; question: string; evidence: { doc_name: string; evidence_page_num: number }[] }
interface Page { doc_path: string; page: number; start_line: number; end_line: number }
interface Stage { hits: Record<string, boolean>; gold_rank: number; unscored: number }
interface Row { id: string; pool_hit: boolean; stage1: Stage; isolated: Record<string, Stage>; joint: Record<string, Stage> }

async function main() {
  const { values: v } = parseArgs({
    args: process.argv.slice(2),
    options: {
      db: { type: 'string' },
      pool: { type: 'string' },
      questions: { type: 'string', default: join(HERE, 'data', 'open.jsonl') },
      depth: { type: 'string', default: '100' },
      limit: { type: 'string' },
      cache: { type: 'string' },
      model: { type: 'string' },
      out: { type: 'string' },
      'dry-run': { type: 'boolean' },
    },
  })
  const dry = v['dry-run'] === true
  if (!v.db || !v.pool || (!dry && !v.out)) throw new Error('--db, --pool and --out are required')
  let questions = readFileSync(resolve(v.questions!), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Question)
  if (v.limit) {
    const n = Number(v.limit)
    questions = Array.from({ length: Math.min(n, questions.length) }, (_, i) => questions[Math.floor((i * questions.length) / n)]!)
  }
  const pool = JSON.parse(readFileSync(resolve(v.pool), 'utf8')) as { summary: { method: string; model: string | null }; results: Record<string, Page[]> }

  const store = openStore(resolve(v.db), { readonly: true })
  const cacheFile = v.cache ? resolve(v.cache) : undefined
  // The model is part of the cache key: the default is the version stage 1 was scored with, not `jev-latest`.
  const model = v.model ?? process.env.JEV_MODEL?.trim() ?? 'jev-1.14.0'
  // Stage 1 comes from the cache alone: every request is refused before it leaves the process.
  const offline = jevClient({ cacheFile, config: { url: 'http://offline.invalid', key: '', model, via: 'custom' }, fetchFn: async () => new Response('', { status: 400 }) })
  const jev = dry ? offline : jevClient({ cacheFile, config: { ...jevConfigFromEnv(), model } })
  const { docs } = loadDocs(store)
  const labelOf = new Map(docs.map((d) => [d.path, d.label]))
  const pathOf = new Map(docs.map((d) => [d.path.split('/').pop()!.replace(/\.md$/, ''), d.path]))
  log(`${questions.length} questions, pool ${pool.summary.method}, model ${jev.model}${dry ? ', dry run' : ''}`)

  const ask = (client: JevClient, question: string, p: Page, text: string) =>
    client.ask({ question, filing: labelOf.get(p.doc_path) ?? p.doc_path, page: text }, { type: 'noul', instructions: INSTRUCTIONS })
  const textOf = (p: Page) => store.getLines(p.doc_path, p.start_line, p.end_line).join('\n')

  const rows: Row[] = []
  const sizes: Record<number, number[]> = { 10: [], 20: [] }
  const cut: Record<number, number[]> = { 10: [], 20: [] }
  let stage1Missing = 0
  for (const [i, q] of questions.entries()) {
    const gold = new Set(q.evidence.map((e) => `${pathOf.get(e.doc_name)}#${Number(e.evidence_page_num)}`))
    const isGold = (p: Page) => gold.has(`${p.doc_path}#${p.page}`)
    const stage = (list: Page[], unscored: number): Stage => ({
      hits: Object.fromEntries(KS.map((k) => [k, list.slice(0, k).some(isGold)])),
      gold_rank: list.findIndex(isGold) + 1,
      unscored,
    })
    const pages = (pool.results[q.financebench_id] ?? []).slice(0, Number(v.depth))
    const first = (await Promise.all(pages.map((p) => ask(offline, q.question, p, textOf(p))))).map((a) => a?.noul ?? null)
    stage1Missing += first.filter((s) => s === null).length
    if (!dry && stage1Missing > 0) throw new Error(`${q.financebench_id}: ${stage1Missing} stage 1 scores of ${model} are not in --cache; run page_rerank.ts first (nothing was sent)`)
    const ranked = orderByScore(pages, first)
    const row: Row = { id: q.financebench_id, pool_hit: pages.some(isGold), stage1: stage(ranked, first.filter((s) => s === null).length), isolated: {}, joint: {} }
    const terms = queryTerms(q.question)
    for (const m of MS) {
      const head = ranked.slice(0, m)
      const full = head.map(textOf)
      const texts = full.map((t) => bestWindow(t, terms, Math.floor(STATE_CHARS / m)))
      cut[m]!.push(full.filter((t, n) => t.length > texts[n]!.length).length)
      const joint = head.map((p, n) => ({ filing: labelOf.get(p.doc_path) ?? p.doc_path, page: p.page, text: texts[n]! }))
      if (dry) {
        sizes[m]!.push(JSON.stringify(jointRequest(q.question, joint).state).length)
        continue
      }
      const [alone, together] = await Promise.all([
        Promise.all(head.map((p, n) => ask(jev, q.question, p, texts[n]!))).then((as) => as.map((a) => a?.noul ?? null)),
        scoreJointly(jev, q.question, joint),
      ])
      row.isolated[m] = stage(reorderTop(ranked, m, alone), alone.filter((s) => s === null).length)
      row.joint[m] = stage(reorderTop(ranked, m, together), together.filter((s) => s === null).length)
    }
    rows.push(row)
    // A rejected key fails every request: stop, rather than write a result in which every stage kept its old order.
    if (!dry && i === 0 && pages.length > 0 && MS.every((m) => row.joint[m]!.unscored >= Math.min(m, pages.length))) {
      throw new Error(`${q.financebench_id}: no joint request of the first question was scored; check the key (no result written)`)
    }
    if (!dry) log(`[${i + 1}/${questions.length}] ${row.id} gold rank ${row.stage1.gold_rank || 'none'} -> isolated ${row.isolated[10]!.gold_rank || 'none'}, joint ${row.joint[10]!.gold_rank || 'none'}`)
  }
  store.close()

  const n = rows.length
  const rate = (xs: boolean[]) => Math.round((10000 * xs.filter(Boolean).length) / n) / 100
  const recall = (get: (r: Row) => Stage) => Object.fromEntries(KS.map((k) => [`@${k}`, rate(rows.map((r) => get(r).hits[k]!))]))
  const st = jev.stats()
  if (dry) {
    const max = (xs: number[]) => Math.max(...xs)
    const mean = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) / xs.length)
    log(JSON.stringify({
      stage1_recall: recall((r) => r.stage1),
      pool_ceiling: rate(rows.map((r) => r.pool_hit)),
      stage1_missing_from_cache: stage1Missing,
      joint_state_chars: Object.fromEntries(MS.map((m) => [m, { mean: mean(sizes[m]!), max: max(sizes[m]!), over_60k: sizes[m]!.filter((x) => x > STATE_CHARS).length, mean_pages_cut: cut[m]!.reduce((a, b) => a + b, 0) / n }])),
      requests_of_a_real_run: { joint: n * MS.length, isolated: MS.reduce((a, m) => a + cut[m]!.reduce((x, y) => x + y, 0), 0), stage1: stage1Missing },
    }, null, 1))
    return
  }
  const first = (get: (r: Row) => Stage, k: number) => rows.map((r) => get(r).hits[k]!)
  const compare = (m: number, k: number) => ({
    joint_vs_stage1: mcnemarExact(first((r) => r.joint[m]!, k), first((r) => r.stage1, k)),
    joint_vs_isolated: mcnemarExact(first((r) => r.joint[m]!, k), first((r) => r.isolated[m]!, k)),
    isolated_vs_stage1: mcnemarExact(first((r) => r.isolated[m]!, k), first((r) => r.stage1, k)),
  })
  const primary = compare(10, 1)
  const passes = (c: { onlyA: number; onlyB: number; p: number }) => c.p < 0.05 && (100 * (c.onlyA - c.onlyB)) / n >= 5
  const summary = {
    benchmark: 'FinanceBench open-source (150)',
    test: 'second-stage reranking of the first m pages, each page alone or all in one request',
    model: st.model ?? jev.model,
    pool: { method: pool.summary.method, model: pool.summary.model, depth: Number(v.depth) },
    questions: n,
    state_chars: STATE_CHARS,
    pool_ceiling: rate(rows.map((r) => r.pool_hit)),
    evidence_page_recall: {
      stage1: recall((r) => r.stage1),
      ...Object.fromEntries(MS.flatMap((m) => [[`isolated_top${m}`, recall((r) => r.isolated[m]!)], [`joint_top${m}`, recall((r) => r.joint[m]!)]])),
    },
    // Compare the arms only if nothing is unscored: a failed stage keeps the order of stage 1.
    questions_with_unscored: {
      stage1: rows.filter((r) => r.stage1.unscored > 0).length,
      ...Object.fromEntries(MS.flatMap((m) => [[`isolated_top${m}`, rows.filter((r) => r.isolated[m]!.unscored > 0).length], [`joint_top${m}`, rows.filter((r) => r.joint[m]!.unscored > 0).length]])),
    },
    primary: { m: 10, k: 1, ...primary, passes: passes(primary.joint_vs_stage1) && passes(primary.joint_vs_isolated) },
    secondary: Object.fromEntries(MS.flatMap((m) => [1, 3, 5].filter((k) => !(m === 10 && k === 1)).map((k) => [`m${m}@${k}`, compare(m, k)]))),
    jev: st,
    results: rows,
  }
  writeFileSync(resolve(v.out!), `${JSON.stringify(summary, null, 1)}\n`)
  const { results: _results, ...head } = summary
  log(JSON.stringify(head, null, 1))
}

await main()
