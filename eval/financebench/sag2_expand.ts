/**
 * Query-time term expansion with a decision model, after SAG2 (Wu et al., arXiv:2610.22588), over filing pages.
 *
 *   npx tsx eval/financebench/sag2_expand.ts --out eval/financebench/runs/sag2-expand.json \
 *     [--limit 10 | --ids id1,id2] [--hops 2] [--candidates 100] [--seeds 10] [--terms 20] [--keep-numbers]
 *     [--pool <retrieval.json> [--pool-fill]] [--retrieval-out <pages.json>] [--cache <answers.jsonl>]
 *     [--trace <trace.jsonl>] [--parallel 4]
 *   npx tsx eval/financebench/sag2_expand.ts --ceilings 100,200,340,1000   # no model: how deep BM25 has to go
 *
 * page_rerank.ts shows that the decision model orders a pool of pages well and cannot find a page the pool lacks:
 * BM25 puts an evidence page among its first 100 pages for 29% of the questions. SAG2 widens the pool at query
 * time (the steps, and the differences from its reference code, are in ../lib/sag2.ts). This script runs that
 * search over the pages of runs/baseline/chunks.db, the unit of the evidence labels and of page_rerank.ts.
 *
 * The first pool is BM25 on the question, or with --pool the pages of a retrieval file (baseline_retrieve.py,
 * toc_eval.ts --retrieval-out) in their order; --pool-fill adds BM25 pages after them up to --candidates.
 *
 * A question counts at k when one of its evidence pages is among the first k pages, as in baseline_retrieve.py.
 * The evidence labels are read after a question's search has finished and only to compute ranks. The output holds
 * ids and numbers only; question and answer text stay in data/open.jsonl.
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import Database from 'better-sqlite3'
import { jevClient } from '../lib/jev.js'
import { questionExpression, quoteTerm, searchWithExpansion, type Sag2Index } from '../lib/sag2.js'

const HERE = import.meta.dirname
const log = (s: string) => process.stderr.write(`${s}\n`)
const KS = [1, 3, 5, 10, 20] as const

interface Question { financebench_id: string; question: string; evidence: { doc_name: string; evidence_page_num: number }[] }
interface PageRef { key: string; doc_path: string; page: number; chunks: number[]; header: string; start_line: number; end_line: number }

/** Read-only view of chunks.db: BM25 over chunks, merged into pages named `doc_path#page`, and term frequencies. */
class PageIndex implements Sag2Index {
  private db: Database.Database
  private pageOfChunk = new Map<number, PageRef>()
  readonly pages = new Map<string, PageRef>()
  private df = new Map<string, number>()
  private phraseDf = new Map<string, number>()
  readonly total: number
  private textStmt: Database.Statement
  private matchStmt: Database.Statement
  private countStmt: Database.Statement

  constructor(path: string) {
    this.db = new Database(path, { readonly: true })
    for (const r of this.db.prepare('select id, doc_path, page, header, start_line, end_line from chunks order by doc_path, page, start_line').iterate() as Iterable<{ id: number; doc_path: string; page: number; header: string; start_line: number; end_line: number }>) {
      const key = `${r.doc_path}#${r.page}`
      let p = this.pages.get(key)
      if (!p) this.pages.set(key, (p = { key, doc_path: r.doc_path, page: r.page, chunks: [], header: r.header, start_line: r.start_line, end_line: r.end_line }))
      p.start_line = Math.min(p.start_line, r.start_line)
      p.end_line = Math.max(p.end_line, r.end_line)
      p.chunks.push(r.id)
      this.pageOfChunk.set(r.id, p)
    }
    this.total = this.pageOfChunk.size
    this.db.exec("create virtual table temp.vocab using fts5vocab(main, fts, 'row')")
    for (const r of this.db.prepare('select term, doc from temp.vocab').iterate() as Iterable<{ term: string; doc: number }>) this.df.set(r.term, r.doc)
    this.textStmt = this.db.prepare('select body from chunks where id = ?')
    this.matchStmt = this.db.prepare('select rowid from fts where fts match ? order by bm25(fts) limit ?')
    this.countStmt = this.db.prepare('select count(*) as n from fts where fts match ?')
  }

  close() {
    this.db.close()
  }

  text(key: string): string {
    return this.pages.get(key)!.chunks.map((id) => (this.textStmt.get(id) as { body: string }).body).join('\n')
  }

  title(key: string): string {
    const p = this.pages.get(key)!
    return `${p.header} | page ${p.page + 1}`
  }

  /** Chunks that hold the term (a word) or the phrase (several words in a row). */
  frequency(term: string): number {
    if (!term.includes(' ')) return this.df.get(term) ?? 0
    let n = this.phraseDf.get(term)
    if (n === undefined) {
      n = (this.countStmt.get(quoteTerm(term)) as { n: number }).n
      this.phraseDf.set(term, n)
    }
    return n
  }

  idf(term: string): number {
    const f = this.frequency(term)
    return Math.log(1 + (this.total - f + 0.5) / (f + 0.5))
  }

  /** Pages in the order of their best chunk, without the pages in `skip`. */
  search(expression: string, skip: Set<string>, limit: number): string[] {
    const out: string[] = []
    const seen = new Set<string>()
    // a page holds about three chunks, and the skipped pages take their share of the list
    const rows = this.matchStmt.all(expression, (limit + skip.size) * 6 + 200) as { rowid: number }[]
    for (const r of rows) {
      const key = this.pageOfChunk.get(r.rowid)!.key
      if (seen.has(key) || skip.has(key)) continue
      seen.add(key)
      out.push(key)
      if (out.length === limit) break
    }
    return out
  }
}

interface Row { id: string; bm25_rank: number; hops: { rank: number; reached: boolean; judged: number }[]; judged: number; failed: number; ms: number }

async function main() {
  const { values: v } = parseArgs({
    args: process.argv.slice(2),
    options: {
      chunks: { type: 'string', default: join(HERE, 'runs', 'baseline', 'chunks.db') },
      questions: { type: 'string', default: join(HERE, 'data', 'open.jsonl') },
      hops: { type: 'string', default: '2' },
      candidates: { type: 'string', default: '100' },
      seeds: { type: 'string', default: '10' },
      terms: { type: 'string', default: '20' },
      'keep-numbers': { type: 'boolean', default: false },
      parallel: { type: 'string', default: '4' },
      ids: { type: 'string' },
      limit: { type: 'string' },
      cache: { type: 'string' },
      pool: { type: 'string' },
      'pool-fill': { type: 'boolean', default: false },
      trace: { type: 'string' },
      'retrieval-out': { type: 'string' },
      ceilings: { type: 'string' },
      out: { type: 'string' },
    },
  })
  if (!v.out && !v.ceilings) throw new Error('--out is required')
  const o = { hops: Number(v.hops), candidates: Number(v.candidates), seeds: Number(v.seeds), terms: Number(v.terms), keepNumbers: v['keep-numbers']! }
  let questions = readFileSync(resolve(v.questions!), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Question)
  if (v.ids) {
    const want = new Set(v.ids.split(','))
    questions = questions.filter((q) => want.has(q.financebench_id))
  } else if (v.limit) {
    const n = Number(v.limit)
    questions = Array.from({ length: Math.min(n, questions.length) }, (_, i) => questions[Math.floor((i * questions.length) / n)]!)
  }
  const t0 = Date.now()
  const index = new PageIndex(resolve(v.chunks!))
  const pathOf = new Map([...index.pages.values()].map((p) => [p.doc_path.split('/').pop()!.replace(/\.md$/, ''), p.doc_path]))
  if (v.ceilings) {
    // The share of questions with an evidence page among the first n BM25 pages: what any reranker of that pool
    // can reach at most, and the control for a search that judges as many pages after expansion.
    const depths = v.ceilings.split(',').map(Number)
    const ranks = questions.map((q) => {
      const gold = new Set(q.evidence.map((e) => `${pathOf.get(e.doc_name)}#${Number(e.evidence_page_num)}`))
      return index.search(questionExpression(q.question), new Set(), Math.max(...depths)).findIndex((k) => gold.has(k)) + 1
    })
    const share = Object.fromEntries(depths.map((d) => [d, Math.round((10000 * ranks.filter((r) => r > 0 && r <= d).length) / ranks.length) / 100]))
    const report = { benchmark: 'FinanceBench open-source (150)', test: 'evidence page among the first n BM25 pages, no model', questions: ranks.length, evidence_page_in_first: share }
    // `rank`: place of the first evidence page in the BM25 list, 0 when it is not among the deepest n
    if (v.out) writeFileSync(resolve(v.out), `${JSON.stringify({ ...report, results: questions.map((q, i) => ({ id: q.financebench_id, rank: ranks[i]! })) }, null, 1)}\n`)
    log(JSON.stringify(report, null, 1))
    index.close()
    return
  }
  const pool = v.pool ? (JSON.parse(readFileSync(resolve(v.pool), 'utf8')) as { summary: { method: string }; results: Record<string, { doc_path: string; page: number }[]> }) : null
  const jev = jevClient({ cacheFile: v.cache ? resolve(v.cache) : undefined })
  log(`${questions.length} questions, ${index.pages.size} pages in ${index.total} chunks (loaded in ${Date.now() - t0} ms), model ${jev.model}, ${JSON.stringify(o)}`)

  const rows: Row[] = new Array(questions.length)
  const retrieved: Record<string, { doc_path: string; page: number; start_line: number; end_line: number }[]> = {}
  let next = 0
  let done = 0
  const worker = async () => {
    while (next < questions.length) {
      const i = next++
      const q = questions[i]!
      const start = Date.now()
      const first = pool ? (pool.results[q.financebench_id] ?? []).slice(0, o.candidates).map((p) => `${p.doc_path}#${p.page}`).filter((k) => index.pages.has(k)) : undefined
      const r = await searchWithExpansion(index, jev, q.question, { ...o, first, fill: v['pool-fill'] })
      // the evidence labels are read here, after the search, and only to compute ranks
      const gold = new Set(q.evidence.map((e) => `${pathOf.get(e.doc_name)}#${Number(e.evidence_page_num)}`))
      const rank = (order: string[]) => order.findIndex((k) => gold.has(k)) + 1 // 0 = not in the list
      const row: Row = {
        id: q.financebench_id,
        bm25_rank: rank(r.first),
        hops: r.hops.map((h) => ({ rank: rank(h.order), reached: h.seen.some((k) => gold.has(k)), judged: h.judged })),
        judged: r.hops.reduce((s, h) => s + h.judged, 0),
        failed: r.failed,
        ms: Date.now() - start,
      }
      rows[i] = row
      retrieved[row.id] = (r.hops.at(-1)?.order ?? []).slice(0, 20).map((k) => index.pages.get(k)!).map((p) => ({ doc_path: p.doc_path, page: p.page, start_line: p.start_line, end_line: p.end_line }))
      if (v.trace) appendFileSync(resolve(v.trace), `${JSON.stringify({ id: row.id, hops: r.hops.map((h) => ({ terms: h.terms, top: h.order.slice(0, 20) })) })}\n`)
      log(`[${++done}/${questions.length}] ${row.id} first ${row.bm25_rank || 'none'} -> ${row.hops.map((h) => h.rank || 'none').join(' -> ')} (${row.judged} judged${row.failed ? `, ${row.failed} failed` : ''}, ${row.ms} ms)`)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Number(v.parallel)) }, worker))
  index.close()

  const n = rows.length
  const pct = (count: number) => Math.round((10000 * count) / n) / 100
  // a question whose search stopped early keeps the list of its last hop
  const at = (r: Row, h: number) => r.hops[Math.min(h, r.hops.length - 1)]
  const recall = (get: (r: Row) => number) => Object.fromEntries(KS.map((k) => [`@${k}`, pct(rows.filter((r) => { const x = get(r); return x > 0 && x <= k }).length)]))
  const summary = {
    benchmark: 'FinanceBench open-source (150)',
    test: 'query-time term expansion with a decision model, after SAG2 (arXiv:2610.22588), over filing pages',
    model: jev.stats().model ?? jev.model,
    settings: { ...o, first_pool: pool ? `${pool.summary.method}${v['pool-fill'] ? ' + bm25 fill' : ''}` : 'bm25' },
    questions: n,
    // rank of the first evidence page in the first pool as given, before any judgment (`bm25_rank` in the rows)
    evidence_page_recall_bm25: recall((r) => r.bm25_rank),
    evidence_page_recall: Object.fromEntries(Array.from({ length: o.hops + 1 }, (_, h) => [`H${h}`, recall((r) => at(r, h)?.rank ?? 0)])),
    evidence_page_judged: Object.fromEntries(Array.from({ length: o.hops + 1 }, (_, h) => [`H${h}`, pct(rows.filter((r) => at(r, h)?.reached).length)])),
    mean_judgments: Math.round(rows.reduce((s, r) => s + r.judged, 0) / n),
    failed_judgments: rows.reduce((s, r) => s + r.failed, 0),
    mean_ms: Math.round(rows.reduce((s, r) => s + r.ms, 0) / n),
    jev: jev.stats(),
    results: rows,
  }
  writeFileSync(resolve(v.out!), `${JSON.stringify(summary, null, 1)}\n`)
  if (v['retrieval-out']) {
    // the ranking after the last hop as pages (20 per question), in the format of runs/baseline/retrieval-*.json
    const last = summary.evidence_page_recall[`H${o.hops}`] ?? {}
    const out = {
      summary: { method: `${summary.settings.first_pool}-sag2-h${o.hops}`, model: summary.model, subset: 'all', questions: n, evidence_page_recall: Object.fromEntries(Object.entries(last).map(([k, x]) => [k, Math.round(x * 100) / 10000])) },
      results: Object.fromEntries(questions.map((q) => [q.financebench_id, retrieved[q.financebench_id] ?? []])),
    }
    writeFileSync(resolve(v['retrieval-out']), `${JSON.stringify(out, null, 1)}\n`)
  }
  const { results: _results, ...head } = summary
  log(JSON.stringify(head, null, 1))
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) await main()
