# Chinese keyword retrieval (DuRetrieval)

MarkIndex says it indexes Chinese, English and mixed text. This folder measures the Chinese part against what
SQLite FTS5 gives without a word segmenter. No model is called and nothing here costs money.

**Data.** DuRetrieval as packaged for C-MTEB (`C-MTEB/DuRetrieval` and `C-MTEB/DuRetrieval-qrels` on Hugging Face):
100,001 web passages and 2,000 search questions with 9,839 relevance judgements, from DuReader-retrieval
(Qiu et al., 2022, arXiv 2203.10232). The dataset cards state no licence; we download the files for the run and
do not redistribute questions, passages or judgements. The result file holds query ids and scores only.

**Setup.** Every passage becomes one Markdown file. The question is the query, each system returns ten passages,
and the metrics are those of MTEB for this dataset: nDCG@10 with binary gains and recall@10 (share of the relevant
passages found), plus the share of questions with at least one relevant passage among the ten.

| System | nDCG@10 | Recall@10 | At least one relevant | Questions with no result |
|---|---:|---:|---:|---:|
| FTS5, default tokenizer (`unicode61`) | 2.3 | 2.0 | 5.6% | 1,829 |
| FTS5 `trigram` tokenizer, OR of three-character windows | 42.9 | 42.7 | 74.4% | 30 |
| FTS5 over two-character windows (the usual CJK fallback) | 57.2 | 58.3 | 86.4% | 0 |
| **MarkIndex** (`searchNodes`: segmenter words, BM25, trigram fallback) | **62.1** | **63.2** | **89.4%** | 0 |

- **The default tokenizer does not search Chinese.** To `unicode61` a run of Chinese characters is one token, so a
  question matches a passage only where it appears in it verbatim: 1,829 of 2,000 questions return nothing.
- **Word segmentation beats character windows.** Against two-character windows MarkIndex gains 4.8 points of
  nDCG@10 (better on 892 questions, worse on 565; paired sign-flip test over the 2,000 questions, 10,000 samples,
  p < 0.001) and finds a relevant passage for 96 questions the windows miss, against 35 the other way.
- **Speed.** Indexing the 100,001 files takes 124 s; a search takes 17 ms on average.
- **What this does not show.** These are keyword systems, and web questions often use other words than the
  passage that answers them; no dense retriever is in this table (`dense_reference.py` runs one locally for
  reference). The passages are short, so the section tree plays no part here: the comparison is about the
  tokenizer.

```bash
HF_HUB_DISABLE_XET=1 ../financebench/.venv/bin/python -I prepare.py     # eval/zh/data, eval/zh/md (git-ignored)
node dist/cli.js index eval/zh/md --db eval/zh/runs/lib.db
npx tsx eval/zh/retrieval.ts --root eval/zh/md --db eval/zh/runs/lib.db --out eval/zh/runs/retrieval.json
```

Result file: [`results/retrieval.json`](results/retrieval.json).
