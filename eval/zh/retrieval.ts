/**
 * Chinese keyword retrieval: MarkIndex's index against what SQLite FTS5 gives without a word segmenter.
 *
 *   node dist/cli.js index eval/zh/md --db eval/zh/runs/lib.db
 *   npx tsx eval/zh/retrieval.ts --root eval/zh/md --db eval/zh/runs/lib.db --out eval/zh/runs/retrieval.json
 *
 * No model is called. Every system gets the question as the query and returns ten passages; a passage is one
 * Markdown file (prepare.py). The systems:
 *
 *   markindex   searchNodes(): BM25 over the words of the Unicode text segmenter, substring (trigram) fallback
 *   unicode61   FTS5 with its default tokenizer, OR of the letter/digit runs of the question. A run of Chinese
 *               characters is one token to this tokenizer, so a question matches only where it appears verbatim.
 *   trigram     FTS5 `trigram` tokenizer, OR of every three-character window of the question
 *   bigram      FTS5 over overlapping two-character windows of each Chinese run (the usual CJK fallback of search
 *               engines), OR of the question's windows
 *
 * The three baselines are built here from the same files, in <out dir>/baseline.db. Metrics are those of MTEB for
 * this dataset: nDCG@10 with binary gains and recall@10 (share of the relevant passages found), plus the share of
 * questions with at least one relevant passage in the ten.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import Database from 'better-sqlite3'
import { openStore } from '../../src/store/db.js'
import { searchNodes } from '../../src/store/search.js'

const K = 10
const RUN = /[\p{L}\p{N}]+/gu
const HAN = /\p{Script=Han}/u

interface Query { id: string; text: string; relevant: string[] }

const quote = (t: string) => `"${t.replaceAll('"', '""')}"`
const runs = (text: string) => text.normalize('NFKC').toLowerCase().match(RUN) ?? []

/** A Latin or digit run stays whole; a run with Chinese characters becomes its overlapping two-character windows. */
export function bigrams(text: string): string[] {
  const out: string[] = []
  for (const run of runs(text)) {
    const chars = [...run]
    if (!chars.some((c) => HAN.test(c)) || chars.length < 2) out.push(run)
    else for (let i = 0; i + 1 < chars.length; i++) out.push(chars[i]! + chars[i + 1]!)
  }
  return out
}

export function trigrams(text: string): string[] {
  const out: string[] = []
  for (const run of runs(text)) {
    const chars = [...run]
    for (let i = 0; i + 2 < chars.length; i++) out.push(chars.slice(i, i + 3).join(''))
  }
  return out
}

const orQuery = (terms: string[]) => [...new Set(terms)].map(quote).join(' OR ')

export function ndcg(ranked: string[], relevant: Set<string>): number {
  let dcg = 0
  ranked.slice(0, K).forEach((id, i) => {
    if (relevant.has(id)) dcg += 1 / Math.log2(i + 2)
  })
  let ideal = 0
  for (let i = 0; i < Math.min(K, relevant.size); i++) ideal += 1 / Math.log2(i + 2)
  return ideal ? dcg / ideal : 0
}

function listFiles(root: string): string[] {
  const out: string[] = []
  for (const d of readdirSync(root, { withFileTypes: true })) {
    if (d.isDirectory()) for (const f of readdirSync(join(root, d.name))) if (f.endsWith('.md')) out.push(join(root, d.name, f))
  }
  return out
}

function buildBaselines(file: string, root: string): void {
  const db = new Database(file)
  db.exec(`
    create table p (id text);
    create virtual table fts_u using fts5(text, tokenize = 'unicode61');
    create virtual table fts_t using fts5(text, tokenize = 'trigram');
    create virtual table fts_b using fts5(text, tokenize = 'unicode61');
  `)
  const insP = db.prepare('insert into p (rowid, id) values (?, ?)')
  const insU = db.prepare('insert into fts_u (rowid, text) values (?, ?)')
  const insT = db.prepare('insert into fts_t (rowid, text) values (?, ?)')
  const insB = db.prepare('insert into fts_b (rowid, text) values (?, ?)')
  const files = listFiles(root)
  db.transaction(() => {
    files.forEach((f, i) => {
      const text = readFileSync(f, 'utf8')
      insP.run(i + 1, basename(f, '.md'))
      insU.run(i + 1, text)
      insT.run(i + 1, text)
      insB.run(i + 1, bigrams(text).join(' '))
    })
  })()
  db.close()
}

function main() {
  const { values: v } = parseArgs({
    args: process.argv.slice(2),
    options: {
      root: { type: 'string' },
      db: { type: 'string' },
      queries: { type: 'string' },
      out: { type: 'string' },
      sample: { type: 'string' },
    },
  })
  if (!v.root || !v.db || !v.out) throw new Error('--root, --db and --out are required')
  const root = resolve(v.root)
  const out = resolve(v.out)
  let queries = readFileSync(resolve(v.queries ?? join(root, '..', 'data', 'queries.jsonl')), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Query)
  if (v.sample) {
    const step = Math.max(1, Math.floor(queries.length / Number(v.sample)))
    queries = queries.filter((_, i) => i % step === 0).slice(0, Number(v.sample))
  }

  const baseFile = join(dirname(out), 'baseline.db')
  let buildMs = 0
  if (!existsSync(baseFile)) {
    const t = Date.now()
    buildBaselines(baseFile, root)
    buildMs = Date.now() - t
  }
  const base = new Database(baseFile, { readonly: true })
  const store = openStore(resolve(v.db), { readonly: true })
  const docs = (base.prepare('select count(*) as n from p').get() as { n: number }).n

  const fts = (table: string, match: string): string[] => {
    if (!match) return []
    try {
      return (
        base.prepare(`select p.id as id from ${table} f join p on p.rowid = f.rowid where ${table} match ? order by bm25(${table}) limit ?`).all(match, K) as {
          id: string
        }[]
      ).map((r) => r.id)
    } catch {
      return []
    }
  }
  const systems: Record<string, (q: string) => string[]> = {
    markindex: (q) => {
      const seen: string[] = []
      for (const h of searchNodes(store, q, { limit: K * 3 })) {
        const id = basename(h.docPath, '.md')
        if (!seen.includes(id)) seen.push(id)
        if (seen.length === K) break
      }
      return seen
    },
    unicode61: (q) => fts('fts_u', orQuery(runs(q))),
    trigram: (q) => fts('fts_t', orQuery(trigrams(q))),
    bigram: (q) => fts('fts_b', orQuery(bigrams(q))),
  }

  const summary: Record<string, object> = {}
  const perQuery: Record<string, Record<string, { ndcg: number; hit: boolean }>> = {}
  for (const [name, search] of Object.entries(systems)) {
    let sumNdcg = 0
    let sumRecall = 0
    let hits = 0
    let empty = 0
    const t = Date.now()
    for (const q of queries) {
      const ranked = search(q.text)
      const rel = new Set(q.relevant)
      const found = ranked.filter((id) => rel.has(id)).length
      const n = ndcg(ranked, rel)
      sumNdcg += n
      sumRecall += found / rel.size
      if (found) hits++
      if (!ranked.length) empty++
      ;(perQuery[q.id] ??= {})[name] = { ndcg: Math.round(n * 1e4) / 1e4, hit: found > 0 }
    }
    const pct = (x: number) => Math.round((x / queries.length) * 1000) / 10
    summary[name] = {
      ndcg_at_10: pct(sumNdcg),
      recall_at_10: pct(sumRecall),
      hit_at_10: pct(hits),
      no_result: empty,
      ms_per_query: Math.round((Date.now() - t) / queries.length),
    }
    console.error(name, JSON.stringify(summary[name]))
  }

  writeFileSync(
    out,
    JSON.stringify(
      {
        benchmark: 'DuRetrieval (C-MTEB), dev queries with at least one relevant passage',
        passages: docs,
        queries: queries.length,
        k: K,
        note: 'The question is the query. Query ids only: the questions and judgements are not redistributed.',
        ...(buildMs ? { baseline_build_ms: buildMs } : {}),
        summary,
        per_query: perQuery,
      },
      null,
      1,
    ),
  )
  console.log(JSON.stringify(summary, null, 2))
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main()
