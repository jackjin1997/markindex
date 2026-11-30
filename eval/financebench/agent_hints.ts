/**
 * Does the better page order of page_rerank_joint.ts help the agent? (No decision model is called here.)
 *
 *   npx tsx eval/financebench/agent_hints.ts make   --db runs/lib368.db --pool runs/baseline/retrieval-dense-top100.json \
 *     --cache runs/jev-page-cache.jsonl --joint runs/rerank-joint.json --dir runs
 *   npx tsx eval/financebench/run.ts --root md --db runs/lib368.db --model haiku --all [--hints runs/hints-<arm>.json] --out runs/agent-hints-<arm>-r1.json
 *   npx tsx eval/financebench/agent_hints.ts report --joint runs/rerank-joint.json --dir runs
 *
 * Arms, same agent (Haiku 5.5), five MarkIndex tools, prompt and judge (`run.ts`):
 *   none    no suggestion
 *   stage1  the prompt ends with the first 5 pages of stage 1 (every page judged alone)
 *   joint   the same with the first 10 of stage 1 reordered by one joint request, then cut to 5
 * The ranking was computed for the question as asked, over a dense pool the product does not have: this is the best
 * a search with such a ranking could do for the agent's first step, not what a search tool would do.
 *
 * Fixed before the first session:
 *   Part A  150 questions, 3 arms, once (r1).
 *   Part B  the questions whose first page is an evidence page under exactly one of the two orders (32 in
 *           rerank-joint.json, chosen by retrieval alone), arms stage1 and joint, two more times (r2, r3).
 *   ORDER   (primary) part B questions, mean over r1-r3 of the tokens of the agent's session: the order with an
 *           evidence page first must need at least 10% fewer than the other one, sign-flip p < 0.05.
 *   VALUE   part A: joint must need at least 10% fewer tokens than none, sign-flip p < 0.05.
 *   SAFE    part A: joint may answer at most 4 questions fewer than none, and not significantly fewer (exact McNemar
 *           p < 0.05). Two earlier locators lost 7 questions.
 *   Joint reranking is worth a prototype for the agent only if ORDER, VALUE and SAFE all hold. If ORDER fails, the
 *   order of the pages does not matter to it and the item is closed. No arm, question or repeat is added afterwards.
 * Turns, cost and accuracy of the other pairs are reported but decide nothing. A failed session is run again by
 * resuming run.ts once; questions that still fail in an arm count as wrong and are left out of the token pairs.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { openStore } from '../../src/store/db.js'
import { bestWindow, orderByScore, queryTerms } from '../../src/rerank/passages.js'
import { signFlipTest, type HintPage } from '../lib/hints.js'
import { jevClient } from '../lib/jev.js'
import { mcnemarExact, reorderTop, scoreJointly } from '../lib/joint.js'
import type { Result } from './run.js'
import { loadDocs } from './toc_route.js'

const HERE = import.meta.dirname
const log = (s: string) => process.stdout.write(`${s}\n`)
const M = 10
const HINTS = 5
const ARMS = ['none', 'stage1', 'joint'] as const
type Arm = (typeof ARMS)[number]

interface Question { financebench_id: string; question: string; evidence: { doc_name: string; evidence_page_num: number }[] }
interface Page extends HintPage { page: number }
interface JointRow { id: string; stage1: { gold_rank: number }; joint: Record<string, { gold_rank: number }> }

const readJson = <T>(f: string) => JSON.parse(readFileSync(f, 'utf8')) as T
const jointRows = (f: string) => readJson<{ results: JointRow[] }>(resolve(f)).results
/** Questions whose first page is an evidence page under exactly one order. */
const flips = (rows: JointRow[]) => rows.filter((r) => (r.stage1.gold_rank === 1) !== (r.joint[M]!.gold_rank === 1))

async function make(o: { db: string; pool: string; cache: string; joint: string; dir: string }) {
  const questions = readFileSync(join(HERE, 'data', 'open.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Question)
  const pool = readJson<{ results: Record<string, Page[]> }>(resolve(o.pool)).results
  const rows = new Map(jointRows(o.joint).map((r) => [r.id, r]))
  const store = openStore(resolve(o.db), { readonly: true })
  const { docs } = loadDocs(store)
  const labelOf = new Map(docs.map((d) => [d.path, d.label]))
  const pathOf = new Map(docs.map((d) => [d.path.split('/').pop()!.replace(/\.md$/, ''), d.path]))
  // Answers come from the cache alone: every request is refused before it leaves the process.
  const jev = jevClient({ cacheFile: resolve(o.cache), config: { url: 'http://offline.invalid', key: '', model: 'jev-1.14.0', via: 'custom' }, fetchFn: async () => new Response('', { status: 400 }) })
  const out: Record<'stage1' | 'joint', Record<string, HintPage[]>> = { stage1: {}, joint: {} }
  for (const q of questions) {
    const pages = (pool[q.financebench_id] ?? []).slice(0, 100)
    const textOf = (p: Page) => store.getLines(p.doc_path, p.start_line, p.end_line).join('\n')
    const first = await Promise.all(
      pages.map(async (p) => (await jev.ask({ question: q.question, filing: labelOf.get(p.doc_path) ?? p.doc_path, page: textOf(p) }, { type: 'noul', instructions: 'Does `page`, a page of `filing`, contain the information needed to answer `question`?' }))?.noul ?? null),
    )
    const ranked = orderByScore(pages, first)
    const terms = queryTerms(q.question)
    const head = ranked.slice(0, M).map((p) => ({ filing: labelOf.get(p.doc_path) ?? p.doc_path, page: p.page, text: bestWindow(textOf(p), terms, 6000) }))
    const scores = await scoreJointly(jev, q.question, head)
    if (first.some((s) => s === null) || scores.some((s) => s === null)) throw new Error(`${q.financebench_id}: an answer is missing in --cache`)
    const joint = reorderTop(ranked, M, scores)
    // the orders must be the ones page_rerank_joint.ts reported
    const gold = new Set(q.evidence.map((e) => `${pathOf.get(e.doc_name)}#${Number(e.evidence_page_num)}`))
    const rank = (l: Page[]) => l.findIndex((p) => gold.has(`${p.doc_path}#${p.page}`)) + 1
    const row = rows.get(q.financebench_id)!
    if (rank(ranked) !== row.stage1.gold_rank || rank(joint) !== row.joint[M]!.gold_rank) throw new Error(`${q.financebench_id}: order differs from --joint`)
    const cut = (l: Page[]) => l.slice(0, HINTS).map(({ doc_path, start_line, end_line }) => ({ doc_path, start_line, end_line }))
    out.stage1[q.financebench_id] = cut(ranked)
    out.joint[q.financebench_id] = cut(joint)
  }
  store.close()
  for (const arm of ['stage1', 'joint'] as const) writeFileSync(join(resolve(o.dir), `hints-${arm}.json`), `${JSON.stringify({ arm, pages: out[arm] }, null, 1)}\n`)
  const ids = flips([...rows.values()]).map((r) => r.id)
  writeFileSync(join(resolve(o.dir), 'hints-flips.txt'), ids.join(','))
  const same = questions.filter((q) => JSON.stringify(out.stage1[q.financebench_id]) === JSON.stringify(out.joint[q.financebench_id])).length
  log(`${questions.length} questions, ${ids.length} flips, identical lists for ${same}`)
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
const round = (x: number, d = 2) => Number(x.toFixed(d))

function report(o: { joint: string; dir: string }) {
  const load = (arm: Arm, rep: number) => {
    const f = join(resolve(o.dir), `agent-hints-${arm}-r${rep}.json`)
    if (!existsSync(f)) throw new Error(`${f} not found`)
    return new Map(readJson<{ results: Result[] }>(f).results.map((r) => [r.id, r]))
  }
  const rows = jointRows(o.joint)
  const A = Object.fromEntries(ARMS.map((a) => [a, load(a, 1)])) as Record<Arm, Map<string, Result>>
  const ids = rows.map((r) => r.id)
  const ok = (r: Result | undefined): r is Result => r !== undefined && !r.error
  const pair = (a: Arm, b: Arm) => {
    const both = ids.filter((i) => ok(A[a].get(i)) && ok(A[b].get(i)))
    const cmp = (f: (r: Result) => number) => {
      const x = both.map((i) => f(A[a].get(i)!))
      const y = both.map((i) => f(A[b].get(i)!))
      return { [a]: round(mean(x), 4), [b]: round(mean(y), 4), change_pct: round(100 * (mean(x) / mean(y) - 1)), p: round(signFlipTest(x.map((v, i) => v - y[i]!)), 4) }
    }
    const right = (m: Map<string, Result>) => ids.map((i) => m.get(i)?.correct === true && ok(m.get(i)))
    return { n: both.length, tokens: cmp((r) => r.agent_tokens ?? 0), turns: cmp((r) => r.turns), agent_cost: cmp((r) => r.agent_cost_usd ?? 0), correct: mcnemarExact(right(A[a]), right(A[b])) }
  }
  const part_a = Object.fromEntries(
    ARMS.map((a) => {
      const rs = [...A[a].values()]
      return [a, { n: rs.length, errors: rs.filter((r) => r.error).length, correct: rs.filter((r) => ok(r) && r.correct).length, page_hit: rs.filter((r) => ok(r) && r.page_hit).length, cost_usd: round(rs.reduce((s, r) => s + r.cost_usd, 0)) }]
    }),
  )
  const pairs = { joint_vs_none: pair('joint', 'none'), joint_vs_stage1: pair('joint', 'stage1'), stage1_vs_none: pair('stage1', 'none') }

  const reps = { stage1: [A.stage1, load('stage1', 2), load('stage1', 3)], joint: [A.joint, load('joint', 2), load('joint', 3)] }
  const order = (f: (r: Result) => number) => {
    const per: { better: number; other: number }[] = []
    for (const row of flips(rows)) {
      const vals = (arm: 'stage1' | 'joint') => reps[arm].map((m) => m.get(row.id)).filter(ok).map(f)
      const [s, j] = [vals('stage1'), vals('joint')]
      if (s.length === 0 || j.length === 0) continue
      const jointBetter = row.joint[M]!.gold_rank === 1
      per.push({ better: mean(jointBetter ? j : s), other: mean(jointBetter ? s : j) })
    }
    return { questions: per.length, better_order: round(mean(per.map((x) => x.better)), 4), other_order: round(mean(per.map((x) => x.other)), 4), change_pct: round(100 * (mean(per.map((x) => x.better)) / mean(per.map((x) => x.other)) - 1)), p: round(signFlipTest(per.map((x) => x.better - x.other)), 4) }
  }
  const part_b = { tokens: order((r) => r.agent_tokens ?? 0), turns: order((r) => r.turns), correct: order((r) => (r.correct ? 1 : 0)), page_hit: order((r) => (r.page_hit ? 1 : 0)) }
  const jn = pairs.joint_vs_none
  const verdict = {
    ORDER: part_b.tokens.change_pct <= -10 && part_b.tokens.p < 0.05,
    VALUE: jn.tokens.change_pct <= -10 && jn.tokens.p < 0.05,
    SAFE: jn.correct.onlyB - jn.correct.onlyA <= 4 && !(jn.correct.onlyB > jn.correct.onlyA && jn.correct.p < 0.05),
  }
  const result = { part_a, pairs, part_b, verdict, worth_a_prototype: verdict.ORDER && verdict.VALUE && verdict.SAFE }
  writeFileSync(join(resolve(o.dir), 'agent-hints-report.json'), `${JSON.stringify(result, null, 1)}\n`)
  log(JSON.stringify(result, null, 1))
}

const { values: v, positionals } = parseArgs({
  args: process.argv.slice(2),
  allowPositionals: true,
  options: { db: { type: 'string' }, pool: { type: 'string' }, cache: { type: 'string' }, joint: { type: 'string' }, dir: { type: 'string' } },
})
if (!v.joint || !v.dir) throw new Error('--joint and --dir are required')
if (positionals[0] === 'make') {
  if (!v.db || !v.pool || !v.cache) throw new Error('make: --db, --pool and --cache are required')
  await make({ db: v.db, pool: v.pool, cache: v.cache, joint: v.joint, dir: v.dir })
} else if (positionals[0] === 'report') report({ joint: v.joint, dir: v.dir })
else throw new Error('usage: agent_hints.ts make|report')
