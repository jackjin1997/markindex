# FinanceBench

MarkIndex on the 150 open-source questions of [FinanceBench](https://github.com/patronus-ai/financebench)
([paper](https://arxiv.org/abs/2311.11944)): questions about US public-company filings (10-K, 10-Q, 8-K, earnings
releases) whose answers sit on one or a few pages of a filing, often with a calculation on top.

The setup follows the one VectifyAI used for [Mafin2.5 / PageIndex](https://github.com/VectifyAI/Mafin2.5-FinanceBench):
every filing sits in **one** library, the agent is not told which filing a question is about, and answers are judged
with Mafin2.5's own judge prompt.

## Results

Agent: Claude Code in headless mode with `claude-sonnet-5-5`, one fresh session per question, whose **only** tools are
the five MarkIndex MCP tools (no file reading, no shell, no web). Runs of 2026-11-09.

| Library | Judge: Mafin2.5 prompt, Sonnet | Same prompt, Opus | Strict prompt, Opus | 3-judge majority | Adjudicated | Right filing cited | Evidence page cited | Mean turns | Cost |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **all 367 filings** | 88.0% | 90.0% | 87.3% | 88.7% | **92.0%** | 88.7% | 68.0% | 5.4 | $8.45 |
| the 84 filings the questions use | 88.0% | 90.0% | 85.3% | 87.3% | **92.0%** | 96.7% | 74.0% | 5.2 | $8.03 |

All 150 questions in both runs. Adjudicated accuracy by question type, full library: domain-relevant 96%,
metrics-generated 96%, novel-generated 84% (84 filings: 92%, 98%, 86%). Cost is Claude Code's own estimate for the
agent and the first judge, about $0.05 per question. Per-question results:
[`results/lib367-sonnet.json`](results/lib367-sonnet.json), [`results/lib84-sonnet.json`](results/lib84-sonnet.json)
(answers, cited line ranges, judge votes; join on `id` with the dataset for the question text).

What the columns mean:

- **Judges.** The first is Mafin2.5's `check_answer_equivalence` prompt, verbatim, run by `claude-sonnet-5-5`
  (Mafin2.5 ran it with `gpt-4o-2024-11-20`; no OpenAI key was used here). The second is the same prompt run by
  `claude-opus-5-5`. The third is a stricter prompt run by `claude-opus-5-5` that only accepts the golden figure or
  conclusion ([`rejudge.ts`](rejudge.ts)). The two Opus judges agree with the first on 98% of the full-library
  answers (95–96% on the 84-filing run).
- **3-judge majority.** Correct when at least two of the three judges say so.
- **Adjudicated.** The majority, except for questions Mafin2.5's human reviewers labeled as a benchmark error (BE),
  multiple valid approaches (MVA) or same evidence, different conclusion (SEDC). Mafin2.5 counts those as correct for
  itself. Such a question counts as correct here only when our answer reaches the same conclusion as Mafin2.5's
  reviewed answer. That applied to 5 questions in the full-library run and 7 in the 84-filing run. Each case is
  listed with its reason in [`review-lib367.json`](review-lib367.json) and [`review-lib84.json`](review-lib84.json),
  including the flagged questions that stayed wrong. No other question was re-graded.
- **Right filing / evidence page cited.** Whether any cited line range is in a filing, or on a page, that FinanceBench
  lists as evidence. With all 367 filings in the library the agent more often answered from another filing of the
  same company, such as an earnings release instead of the 10-K. 14 of the 17 such answers were still correct.

The two runs land on the same adjudicated score, but they are not identical: two questions flip in each direction
between them (listed under "Where it fails"). Read differences of a few points between runs or setups as noise.

### Controlled baselines: same model, same judge

What does the same library give other retrieval setups? All rows below use the 150 questions, all 367 filings in one
library, `claude-sonnet-5-5` unless noted, and one judge (Mafin2.5's prompt run by `claude-sonnet-5-5`). Runs of
2026-11-12, one per row except the last one (three runs of 2026-11-24, means; accuracy 84.0 to 89.3%).

| Setup | Model | Accuracy | Right filing cited | Evidence page cited | Mean turns | Cost |
|---|---|---:|---:|---:|---:|---:|
| Single shot, BM25, top-10 pages in one prompt | Sonnet 5.5 | 24.0% | 24.7% | 13.3% | 1 | $11.77 |
| Single shot, dense (bge-base-en-v1.5), top-10 pages | Sonnet 5.5 | 53.3% | 58.0% | 31.3% | 1 | $11.88 |
| Single shot, dense, top-20 pages | Sonnet 5.5 | 67.3% | 74.0% | 44.7% | 1 | $21.35 |
| Agent over flat page chunks (BM25 search + read page) | Sonnet 5.5 | 89.3% | 90.7% | 71.3% | 3.9 | $7.07 |
| Agent, MarkIndex with `search_documents` + `get_node_content` only | Sonnet 5.5 | 88.0% | 88.0% | 70.0% | 4.2 | $8.50 |
| **Agent, MarkIndex, five tools** (the run above) | Sonnet 5.5 | 88.0% | 88.7% | 68.0% | 5.4 | $8.45 |
| Agent over flat page chunks | Haiku 5.5 | 88.0% | 88.0% | 74.0% | 5.4 | $1.61 |
| Agent, MarkIndex, five tools | Haiku 5.5 | 90.7% | 91.3% | 78.7% | 6.4 | $1.69 |
| The same, repeated three times | Haiku 5.5 | **86.2%** | 89.3% | 75.8% | 6.2 | $1.73 |

**One run is not enough to compare agents.** Three runs of the Haiku row on one day, with identical settings,
answered 128, 126 and 134 questions (4 to 7% of the verdicts differ between two runs). Two of the three pairs differ
by an exact McNemar p < 0.05 (0 against 6, p = 0.03; 1 against 9, p = 0.02), so on this benchmark a single-run
p-value below 0.05 between two agents is little evidence of a difference; gaps below about eight questions are
within what the same setup does. The run of 2026-11-12 (136) is above all three. The judge is not the reason (it
accepts 136 of those answers again when they are re-judged on 2026-11-24, three verdicts changing each way; of the
first repeat's answers it changed two), nor is the search code (600 `search_documents` calls returned the same
results with the code of 2026-11-12 and of 2026-11-24). Whether luck, the Claude Code version or the model behind the alias made the first
run higher is not known. The Sonnet rows were run once each and their variation has not been measured. Files:
`results/agent-markindex-haiku-repeat{1,2,3}.json`.

### Controls of 2026-11-30: dense search in the loop, more repeats, and the date of the run

Three questions the tables above leave open, each answered with runs of one day.

**Does the retriever inside the loop matter?** [`flat_server.ts --dense`](flat_server.ts) (`run.ts --flat-dense`)
gives the flat-chunk agent a search tool that ranks the same chunks with the dense retriever of the single-shot
baseline ([`dense_sidecar.py`](dense_sidecar.py) holds the embeddings; its first hit agrees with the stored dense
ranking on 40 of 40 questions checked). Nothing else differs from the BM25 flat agent.

| System, Sonnet 5.5, all run on 2026-11-30 | Accuracy | Right filing | Evidence page | Turns | Cost |
|---|---:|---:|---:|---:|---:|
| Single shot, dense, top-10 pages | 54.7% (82) | 55.3% | 31.3% | 1 | $11.91 |
| Single shot, dense, top-20 pages | 66.7% (100) | 72.0% | 45.3% | 1 | $21.56 |
| Agent over flat page chunks, BM25 search | 95.3% (143) | 93.3% | 82.0% | 3.95 | $9.47 |
| Agent over flat page chunks, dense search | 96.7% (145) | 94.0% | 82.0% | 3.86 | $8.78 |
| Agent, MarkIndex, five tools | 94.0% (141) | 94.0% | 82.7% | 4.95 | $11.21 |

The agent rows are the first of three runs (see below). Against single-shot dense top-20 of the same day the MarkIndex
agent is right on 42 questions the baseline misses and wrong on 1 (p = 1e-11), at 52% of its cost.

No pair differs: MarkIndex against dense search 0 against 4 discordant questions (exact McNemar p = 0.125), BM25
against dense 0 against 2, MarkIndex against flat BM25 0 against 2 (p = 0.5 each). The dense retriever that finds an
evidence page in its top 10 for only 34% of the questions as a single shot is no better than keyword search once
the model drives the search, and its index took five hours of GPU time to build.

**How much do runs vary?** All settings identical within a row; runs of one day are grouped:

| Agent | Model | Correct of 150, per run |
|---|---|---|
| MarkIndex, five tools | Sonnet 5.5 | 132 (2026-11-12); 141, 143, 141 (2026-11-30) |
| Flat page chunks, BM25 search | Sonnet 5.5 | 134 (2026-11-12); 143, 142, 143 (2026-11-30) |
| MarkIndex, five tools | Haiku 5.5 | 136 (2026-11-12); 128, 126, 134 (2026-11-24) |
| Flat page chunks, BM25 search | Haiku 5.5 | 132 (2026-11-12); 130, 135, 129 (2026-11-30) |
| Flat page chunks, dense search | Haiku 5.5 | 133, 132 (2026-11-30) |

Sonnet varies by two questions at most within a day; Haiku by up to eight, with two of three same-day pairs
different at p < 0.05. The systems overlap for both models, and over the nine pairs of same-day Sonnet runs of
MarkIndex and the flat agent neither side has more than two questions the other misses.

**Does the date matter?** For the agents, yes. The same commands as on 2026-11-12, with the same model identifier
(`claude-sonnet-5-5`), prompt, index and tools:

| System, Sonnet 5.5 | 2026-11-12 | 2026-11-30 | Only the later run right | Only the earlier | p |
|---|---:|---:|---:|---:|---:|
| Agent, MarkIndex, five tools | 132 | 141 | 9 | 0 | 0.004 |
| Agent over flat page chunks, BM25 search | 134 | 143 | 9 | 0 | 0.004 |
| Single shot, dense, top-20 pages | 101 | 100 | 3 | 4 | 1.0 |
| Single shot, dense, top-10 pages | 80 | 82 | 4 | 2 | 0.69 |

The agents also cite an evidence page on 22 and 16 more questions and cost a third more per run. For Sonnet this is
not run-to-run variation (two questions at most on one day) and not the model's answering as such (the single-shot
rows did not move). Between the two dates the agent runtime was updated twice (Claude Code 2.1.319 on 2026-11-12,
2.1.325 for the Haiku repeats of 2026-11-24, 2.1.332 on 2026-11-30); which change matters was not isolated, and a
change on the model's side that shows only in tool use cannot be excluded. Haiku did not gain: its MarkIndex agent
answered 136 questions on 2026-11-12 and 128, 126, 134 on 2026-11-24, a move no larger than its spread on one day.
Either way a comparison across dates would be decided by the date, so **agents are compared within one day only**. Before the keyword agents
were rerun, the dense-search agent looked 13 questions better than MarkIndex.

**Is this specific to one model family?** No. `run.ts --agent codex` runs the same prompt, tools and judge through
OpenAI's Codex CLI (0.153.4, `gpt-5.6-terra`, reasoning effort medium, on 2026-11-30), with the CLI's shell and
other built-in tools switched off, so the agent reaches the documents only through the server under test:

| System, GPT-5.6-terra in the Codex CLI | Accuracy | Right filing | Evidence page | Tool calls |
|---|---:|---:|---:|---:|
| Agent over flat page chunks, BM25 search | 88.0% (132) | 87.3% | 70.0% | 3.45 |
| Agent, MarkIndex, five tools | 86.7% (130) | 91.3% | 74.0% | 7.03 |

The two do not differ (1 against 3 discordant questions, p = 0.63). No session called a tool other than the
server's. The user's global `AGENTS.md` was moved away for the runs; the CLI's list of installed skills (names and
descriptions) could not be removed from the context and was the same for both systems. The CLI does not report
cost with a ChatGPT login.

Files: `results/agent-{markindex,flat,flat-dense}-sonnet-20261130.json` and, for runs 2 and 3,
`results/agent-{markindex,flat}-sonnet-20261130-run{2,3}.json`; `results/single-dense-top{10,20}-sonnet-20261130.json`;
`results/agent-{markindex,flat}-gpt-20261130.json`; `results/agent-flat-haiku-repeat{1,2,3}.json`,
`results/agent-flat-dense-haiku-run{1,2}.json`. Some questions of these runs failed on a dropped connection or an
answer the harness could not parse; the same command was run again until every question had a verdict, as for the
earlier runs.

What this shows, with exact McNemar tests on paired outcomes ([`compare.py`](compare.py)):

- **The agent loop is what beats single-shot retrieval.** The MarkIndex agent is 20.7 points above the strongest
  single-shot setup (34 questions only the agent gets right, 3 the other way, p = 1.2e-7) at 40% of its cost.
  With the question as the query, BM25 has an evidence page in its top 10 for 14% of the questions and the dense
  retriever for 34% ([`results/retrieval-recall.json`](results/retrieval-recall.json)); an agent that writes its own
  queries and reads on gets to 88-89% over the same kind of keyword index.
- **The tree-navigation tools do not add accuracy here.** Without `browse_documents`, `get_document` and
  `get_document_structure` the agent scores the same 88.0% (3 questions each way) in 1.2 fewer turns.
- **The section tree does not beat flat chunks here.** An agent with a plain BM25 search over page chunks and a
  read-page tool ([`flat_server.ts`](flat_server.ts)) reaches 89.3% with Sonnet (4 against 6 discordant questions,
  p = 0.75). With Haiku the first MarkIndex run is ahead, 90.7% against 88.0% (5 against 1 discordant questions,
  p = 0.22), and its three repeats average 86.2%: no difference either way.
- **A small model is enough.** Haiku 5.5 with MarkIndex costs about $1.70 for the 150 questions including the judge
  and answers 84.0 to 90.7% over four runs.
- **Indexing cost.** MarkIndex indexes the 367 filings from scratch in 233 s on one CPU process (Apple M4) with no
  model call. Embedding the 205,542 chunks of the dense baseline took about five hours on the same machine's GPU.
  The flat BM25 baseline is as cheap to index as MarkIndex.

So on this benchmark MarkIndex's accuracy comes from giving an agent a cheap lexical index with line-addressed
reading, not from the tree. [`../qasper`](../qasper/README.md) repeats the comparison on research papers, where
single-shot retrieval already finds the evidence and all setups perform alike.

Caveats: the baselines have one judge (no Opus re-judges, majority or adjudication), so compare them with the 88.0%
column, not with 92.0%. The dense retriever is an open model of moderate size without a reranker. In the tool
ablation the server instructions still mention the removed tools. Per-question files:
`results/single-*.json`, `results/agent-*.json`.

**How the baselines are built.** [`baseline_retrieve.py`](baseline_retrieve.py) cuts every page into chunks of at
most 1,200 characters with a "company | document type | period" header, ranks them with SQLite FTS5 BM25, with
`BAAI/bge-base-en-v1.5` embeddings or with both (reciprocal rank fusion), and turns chunk ranks into page ranks.
[`baseline.ts`](baseline.ts) puts the top-k pages into one prompt with no tools. [`flat_server.ts`](flat_server.ts)
is an MCP server over the same chunks with two tools, `search_chunks` and `get_page_content`; it uses MarkIndex's
snippet length and response budget, and `run.ts --flat-chunks` runs the same agent loop, prompt and judge over it.
`run.ts --only-tools` removes MarkIndex tools from the model's context.

### Navigating by section titles with a decision model

Can the section tree find the evidence without any text search? In [`toc_eval.ts`](toc_eval.ts) a decision model
([Jev](https://docs.typesafe.ai/api) by TypeSafe, `jev-1.14.0`: it returns a typed answer with probabilities and
generates no text) sees only the question and names. It picks the company folder and the filing, then answers one
yes/no question for every section title of that filing; pages are taken in the order of the ranked sections.
Runs of 2026-11-22, all 150 questions, 367 filings.

| Retrieval, question as the only input | Right filing first | Evidence page in the first 1 / 3 / 5 / 10 / 20 pages |
|---|---:|---:|
| BM25 over page chunks | 13.3% | 6.0 / 8.0 / 10.0 / 14.0 / 18.0% |
| Dense (bge-base-en-v1.5) over page chunks | 28.0% | 10.0 / 18.7 / 26.0 / 34.0 / 47.3% |
| **Titles only, decision model** | **82.0%** | **28.0 / 51.3 / 60.7 / 66.7 / 72.0%** |
| Titles only, right filing given | | 34.0 / 62.7 / 74.0 / 84.0 / 89.3% |

About 340 model calls, 8 seconds and under one cent per question. Choosing level by level instead (a choice among
the children of each node, three kept) reaches only 23.3% at ten pages: the model's choice probabilities are close
to one-hot, and a wrong turn near the root cannot be undone.

What this retrieval is worth for answering, with the same answer model and judge as above:

| Setup | Model | Accuracy | Cost |
|---|---|---:|---:|
| Single shot, dense, top-10 pages | Sonnet 5.5 | 53.3% | $11.88 |
| Single shot, dense, top-20 pages | Sonnet 5.5 | 67.3% | $21.35 |
| **Single shot, titles + decision model, top-10 pages** | Sonnet 5.5 | **72.0%** | $10.93 |
| Agent, MarkIndex, five tools | Sonnet 5.5 | 88.0% | $8.45 |
| Agent, MarkIndex, five tools (one run; three repeats average 86.2%) | Haiku 5.5 | 90.7% | $1.69 |
| Agent, MarkIndex, five tools + `locate_sections` | Haiku 5.5 | 86.7% | $1.62 + $1.21 |
| Agent, MarkIndex, five tools + `locate_sections`, joint title scoring | Haiku 5.5 | 86.0% | $1.57 + $0.37 |

- **As a retriever it beats dense retrieval at the same page budget** (43 questions against 15, exact McNemar
  p = 0.0003) and matches twice the pages (26 against 19, p = 0.37). When an evidence page is among the ten pages
  the answer is right 88% of the time, as often as the agent's; when it is not, 40%.
- **It does not reach the agent** (3 questions against 27), and one prompt of ten whole pages costs more than an
  agent that reads selectively.
- **Given to the agent as a tool it does not help.** [`toc_server.ts`](toc_server.ts) adds `locate_sections(question)`
  to the five tools. Every question used it, the mean number of turns fell from 6.4 to 5.6, and accuracy shows no
  change: 130 questions, against 128, 126 and 134 in the three repeats without the tool. The agent already finds the
  pages (it cites an evidence page on 74 to 79% of the questions without the tool, 77.3% with it); what is left are
  reading and calculation errors.
- **A faster and better tool does not change that.** With joint title scoring (see the controls below;
  `run.ts --toc --toc-sections joint`) a call takes 2.5 seconds instead of 11 and the right page comes first far
  more often, and the agent answers 129 questions, again within the spread of the runs without it. It cites an
  evidence page on 80.0% and takes about one turn fewer. An earlier version of this section compared both tools with
  the single run of 2026-11-12 (136 questions) and read 0 against 7 and 1 against 7 questions as a loss; that run is
  the highest of four, and against each repeat no difference is significant.

10-K filings are a best case for this: they share one outline, and the questions name the company and the year.
The model's scores vary by 0.01-0.03 between identical calls, which moves the recall figures by one to two points.
Per-question files: [`results/toc-routing-jev.json`](results/toc-routing-jev.json),
`results/single-toc-jev-top10-sonnet.json`, `results/agent-markindex-toc-haiku.json`,
`results/agent-markindex-toc-joint-haiku.json`.

**Two controls.** Navigating a document tree with this model is the method of DecisionRAG
([arXiv 2610.35868](https://arxiv.org/abs/2610.35868)), which scores the candidates of a level in one shared
context and also compares navigation with the same model used as a plain reranker. Both were missing above.
Runs of 2026-11-22, all 150 questions.

| Retrieval | Evidence page in the first 1 / 3 / 5 / 10 / 20 pages | Model requests per question | Model cost, 150 questions |
|---|---:|---:|---:|
| Titles only, one request per section (as above) | 28.0 / 51.3 / 60.7 / 66.7 / 72.0% | about 340 | $0.94 |
| **Titles only, all titles of the filing in one request** | **49.3 / 66.0 / 69.3 / 71.3 / 75.3%** | under 10 | $0.20 plus routing |
| ... right filing given | 58.7 / 80.0 / 84.0 / 88.0 / 92.7% | 1 | |
| Dense top-100 pages, reranked on their full text | 32.0 / 59.3 / 67.3 / 73.3 / 76.7% | 100 | $0.86 |
| BM25 top-50 pages, reranked on their full text | 16.0 / 22.0 / 22.7 / 24.0 / 24.0% | 50 | $0.33 |

- **Scoring the titles together is better and far cheaper** ([`toc_eval.ts --sections joint`](toc_eval.ts)). With
  every title path of the filing in one state, the right page comes first on 49.3% of the questions instead of
  28.0% (35 questions against 3, exact McNemar p < 0.0001) and is among the first five on 69.3% instead of 60.7%
  (15 against 2, p = 0.002). At ten pages the difference is not significant (9 against 2, p = 0.07). A filing
  takes one or two requests and half a second instead of about 340 requests and 5.5 seconds. The wording was
  not tuned: this is the first one tried. DecisionRAG reports that the gain levels off near 50 candidates per
  request; a filing here has 368 sections on average and was not split.
- **Reranking dense retrieval with the same model finds the evidence as often as the titles do**
  ([`page_rerank.ts`](page_rerank.ts)). The pool holds an evidence page for 78.0% of the questions, and after
  reranking it is among the first ten for 73.3%, against 71.3% for joint title scoring (30 questions against 27,
  p = 0.79) and 66.7% for isolated title scoring (34 against 24, p = 0.24). The gain over dense retrieval
  therefore comes from the model as a judge, not from the tree. What the tree changes is the price and the first
  rank: no embedding index, titles instead of 136,000 tokens of page text per question, and the right page first
  more often (52 questions against 26, p = 0.004).
- **The two find different questions.** Five pages from each (ten at most) contain an evidence page for 89.3% of
  the questions, against 71.3% and 73.3% for ten pages from either one (27 questions against 0, and 27 against 3).
  Title navigation loses most when it picks the wrong filing (18% of the questions); the dense pool always holds
  the right filing. No answering run has used the combined list yet.
- **BM25 stays limited by its pool.** Reranking lifts it to the pool's ceiling (24.0% at depth 50; 29.3% of the
  questions have an evidence page in the top 100) and no further.

Per-question files: [`results/toc-routing-jev-joint.json`](results/toc-routing-jev-joint.json),
[`results/page-rerank-dense-top100-jev.json`](results/page-rerank-dense-top100-jev.json),
[`results/page-rerank-bm25-top50-jev.json`](results/page-rerank-bm25-top50-jev.json).

**A second stage over the first ten pages, judged together** ([`page_rerank_joint.ts`](page_rerank_joint.ts), run of
2026-11-24). The dense top-100 pages are reranked one by one as above; the first ten then go into one request, sent
in filing and page order. The criteria were fixed before the run and met, for retrieval:

| First stage, then | Evidence page first | in the first 3 | in the first 5 |
|---|---:|---:|---:|
| nothing | 32.0% | 59.3% | 67.3% |
| the same pages again, one request each, cut to the same length | 32.0% | 60.0% | 67.3% |
| **the ten pages in one request** | **44.0%** | **66.0%** | **70.0%** |

- At the first place the joint order wins 25 questions against 7 from both others (exact McNemar p = 0.002; 8 of the
  25, and none of the 7, are questions where the first stage had tied its two best pages). Beyond the first place it
  is not significant (p = 0.06 at three, 0.39 at five, against the isolated control). 20 pages give 46.0% at the first
  place. The joint request also carries page numbers and a slightly different wording, so not all of the difference is
  the shared context. All 150 questions were scored and no request failed.
- **It does not help the agent** ([`agent_hints.ts`](agent_hints.ts), criteria fixed before the run). The
  first five pages of each order were put at the end of the Haiku agent's prompt (no decision model is called; the
  ranking uses the question as asked and a dense pool the product does not have). On the 32 questions where
  exactly one order has an evidence page first, three runs each, the better order needed 1.9% fewer tokens
  (95% interval -13% to +10%, sign-flip p = 0.76; the criterion was 10%). Over all questions the joint list needed as
  many tokens as no list (-0.3%, p = 0.96) at 0.5 fewer turns and 17% more session cost. Accuracy did not fall
  (131 against 128 questions without a list). By the fixed rule the item is closed.
- An observation, not a tested claim: the agent cited an evidence page on 123 questions with the joint list, 115 with
  the first-stage list and 111 without one.

Per-question files: [`results/page-rerank-joint-jev.json`](results/page-rerank-joint-jev.json),
[`results/agent-hints-report.json`](results/agent-hints-report.json), `results/agent-hints-{stage1,joint}-haiku-r{1,2,3}.json`
(`r2` and `r3` hold the 32 questions only) and `results/agent-markindex-haiku-repeat1.json` (the arm without a list).

**Widening the pool at query time** ([`sag2_expand.ts`](sag2_expand.ts), [`../lib/sag2.ts`](../lib/sag2.ts); runs of
2026-12-17, all 150 questions, `jev-1.14.0`). A reranker cannot return a page its pool lacks. SAG2
([arXiv 2610.22588](https://arxiv.org/abs/2610.22588)) widens a keyword pool with the same decision model: it judges
the first 100 passages, takes up to 20 terms from the ten best, runs one keyword search per term, and judges the new
passages with the earlier ones as context, for at most two rounds. This is a port of its reference code to filing
pages with its wording and its parameters; none was tuned here, and the differences are listed at the top of
`lib/sag2.ts`. The four runs differ only in the first pool.

| First pool | Pool holds an evidence page | Evidence page in the first 1 / 3 / 5 / 10 / 20 pages, pool judged once | after two rounds of expansion | Judgments per question | Model cost, 150 questions |
|---|---:|---:|---:|---:|---:|
| BM25, 100 pages | 30.0% | 18.7 / 26.7 / 28.0 / 28.7 / 29.3% | 24.0 / 39.3 / 42.0 / 44.7 / 46.0% | 336 | $4.09 |
| Dense, 100 pages | 78.0% | 39.3 / 64.7 / 71.3 / 74.7 / 77.3% | 50.7 / 71.3 / 76.0 / 80.0 / 81.3% | 336 | $4.15 |
| **Titles, joint scoring, 20 pages** | 75.3% | 52.0 / 72.7 / 73.3 / 74.7 / 75.3% | **58.7 / 84.0 / 87.3 / 90.0 / 90.7%** | 251 | $3.28 plus the titles |
| Titles, then BM25 up to 100 pages | 88.7% | 56.0 / 82.7 / 84.7 / 86.0 / 88.0% | 58.0 / 85.3 / 88.7 / 91.3 / 92.0% | 333 | $3.95 plus the titles |

- **On a BM25 pool the expansion finds no more than depth does.** It lifts ten-page recall from 28.7% to 44.7%
  (24 questions against 0), but after 336 judgments it has judged an evidence page for 47.3% of the questions, and
  the first 336 BM25 pages hold one for 50.0% (12 questions against 16, p = 0.57; `sag2_expand.ts --ceilings`, no
  model; reranking at that depth was not run). It stays far below title navigation (27 against 67) and reranked
  dense retrieval (10 against 53). SAG2 reports its gains on multi-hop questions over Wikipedia passages, where a
  passage names the entity of the next one; a filing page of figures gives few terms that single out another page.
- **Judging with the earlier pages in view helps where the pool is good.** On the dense pool one round equals
  reranking one page per request at ten pages (74.7% against 73.3%; 4 questions against 2), with another criterion
  and several pages per request. After two rounds it is ahead at ten pages (80.0%; 12 against 2, p = 0.013) and
  puts the right page first on 50.7% of the questions instead of 32.0% (30 against 2).
- **Started from the pages that title navigation picks, it reaches 90.0% at ten pages with no embedding index**:
  29 questions against 1 over title navigation alone (p < 0.0001), 34 against 9 over reranked dense retrieval
  (p = 0.0002) and 22 against 7 over the dense pool with the same expansion (p = 0.008). The first round gives
  nearly all of it (88.0%; the second adds 4 against 1). Twenty of the 29 questions are ones where title routing
  picked the wrong filing, which title navigation never recovers (0 of 27 such questions, against 20 of 27 here):
  the terms of a statement page in another year's filing retrieve the same page in the right filing. Fifteen
  questions are still missed at ten pages; for four of them the page was judged and ranked lower.
- **Most of that needs no expansion.** With BM25 pages added to the titles' pages up to 100, one judgment per page
  gives 86.0% at ten pages (22 questions against 0 over title navigation; 4 against 10 against the expansion from
  the titles alone, p = 0.18) for 100 judgments instead of 251. Two rounds on top add 9 questions against 1.

What the pages are worth for answering, with the answer model, prompt and judge of the single-shot rows above
([`baseline.ts`](baseline.ts), ten pages from the third row, run of 2026-12-17, Claude Code 2.1.337):

| Setup | Model | Accuracy | Cost |
|---|---|---:|---:|
| Single shot, dense, top-20 pages (2026-11-30) | Sonnet 5.5 | 66.7% (100) | $21.56 |
| Single shot, titles + decision model, top-10 pages (2026-11-22) | Sonnet 5.5 | 72.0% (108) | $10.93 |
| **Single shot, titles + expansion, top-10 pages** | Sonnet 5.5 | **86.7% (130)** | $11.78 + $3.28 |
| Agent, MarkIndex, five tools (three runs of 2026-11-30) | Sonnet 5.5 | 94.0 to 95.3% (141, 143, 141) | $11.21 |

- **Better pages give better answers**: 23 questions against 1 over the pages title navigation picks (p < 0.0001)
  and 34 against 4 over twice as many dense pages. When an evidence page is among the ten pages the answer is right
  for 122 of 135 questions (90.4%), otherwise for 8 of 15. By type: domain-relevant 43, metrics-generated 48,
  novel-generated 39 of 50.
- **The agent stays ahead and costs no more**: one question against 12 to 14 in each of its three runs (p = 0.001
  to 0.003). The single-shot runs above trail the agent by 21 to 27 points; this one trails it by 7 to 9.
- **These pairs cross dates.** Single-shot runs did not move between 2026-11-12 and 2026-11-30 while agent runs did
  (see the controls of 2026-11-30); neither the title row nor the agent was rerun on 2026-12-17, so read the agent
  comparison as indicative.

Limits of these runs: one run each on one dataset; 10-K filings are a best case, since a company's filings of several
years share one outline and a page found in the wrong year leads to its counterpart; the two title-pool rows were
designed after the BM25 and dense rows had been read, with no parameter changed; and in three runs the requests of
one question kept failing (2, 48 and 35 judgments in rows one, two and four), which count as a score of zero.
Per-question files: `results/sag2-expand-{bm25,dense,toc,tocfill}.json`,
[`results/bm25-page-ceilings.json`](results/bm25-page-ceilings.json),
[`results/single-toc-sag2-top10-sonnet.json`](results/single-toc-sag2-top10-sonnet.json).

### PageIndex on the same questions, model and day

The table below this section quotes Mafin2.5's own 98.7%, which was graded another way. For a number that can be
compared, [`pageindex_run.py`](pageindex_run.py) runs PageIndex itself (0.8.13 from PyPI, local mode, its own chat
agent) on the 150 questions, over a library of the 84 filings the questions use. Both systems ran on 2026-12-26
through Claude Code 2.1.358 with `claude-sonnet-5-5`: one fresh session per question, at most 30 turns, no filing
named, and one judge (Mafin2.5's prompt run by `claude-sonnet-5-5`). Settings, bars and stop rules were written
down before the run ([`results/pageindex-lib84-prereg.md`](results/pageindex-lib84-prereg.md)). One run per system.

| System, 84 filings, Sonnet 5.5 | Accuracy | Right filing cited | Evidence page cited | Tokens per question | Cost of the 150 answers | Building the index |
|---|---:|---:|---:|---:|---:|---|
| PageIndex 0.8.13, its own agent, reads the PDFs | 90.0% (135) | 96.0% | 81.3% | 130k | $19.40 | $5.28 of Haiku 5.5 (37.9M input tokens); 118 min of work, in three processes |
| MarkIndex, five tools, reads the Markdown | 87.3% (131) | 97.3% | 76.7% | 52k | $7.20 | 74 s on one CPU process, no model |

- **The run shows no difference in accuracy.** PageIndex is right on 6 questions that MarkIndex misses and wrong on
  2 that it gets (p = 0.29); both miss 13. By question type: domain-relevant 44 and 41 of 50, metrics-generated 49
  and 49, novel-generated 42 and 41. Eight disagreements in 150 questions cannot show a gap of a few questions, so
  this is not evidence that the two are equal, and PageIndex has the higher count.
- **Citations are level too.** An evidence page is cited on 19 questions by PageIndex only and on 12 by MarkIndex
  only (p = 0.28); the right filing on 1 and 3 (p = 0.63). PageIndex cites pages. MarkIndex cites line ranges, which
  are mapped to pages.
- **PageIndex reads 2.5 times the tokens and its answers cost 2.7 times as much** ($0.129 against $0.048 per
  question). Tokens are all input, cached input included, plus output. Its index is written with a model and
  MarkIndex's is not.
- **The two costs are counted differently.** PageIndex's is the token usage it reports, at list prices (Sonnet 5.5
  $2 and $10 per million tokens, Haiku 5.5 $0.10 and $0.50, cache writes at 1.25 times and cache reads at 0.1 times
  the input price). MarkIndex's is Claude Code's own estimate for the agent sessions; with the judge its run cost
  $8.30. The judge calls for PageIndex's answers were not costed.

Limits of this comparison:

- **One run each, one judge.** On 2026-11-30 three runs of the MarkIndex agent with identical settings spanned two
  questions. The answers were not re-judged or adjudicated, and Mafin2.5's review labels were not applied.
- **The input differs.** PageIndex reads the PDFs; MarkIndex reads Markdown converted from them.
- **PageIndex ran at its defaults, not tuned.** Two settings differ from the defaults: 30 turns in place of 10, to
  match `run.ts`, and citations written as `[file, p. N]`. Its index went through its `claude-code/` route with 16
  parallel calls. Another reasoning level or chat model may give another result.
- **The library is the small one.** The headline run of this page has all 367 filings in one library; PageIndex was
  not run on that.
- **The date.** MarkIndex's 131 is at its level of 2026-11-09 on this library (132,
  [`results/lib84-sonnet.json`](results/lib84-sonnet.json)). This library was not run on 2026-11-30, so this run
  does not say whether the gain the agents showed that day is still there.
- **The model identifier.** On Claude Code 2.1.358 the alias `sonnet` resolves to `claude-sonnet-5-6`, so both
  systems were given the full identifier. The session logs of the MarkIndex run name `claude-sonnet-5-5` on every
  model turn. PageIndex's route keeps no session log; the same identifier was checked on this CLI before the run.
  The logs kept from the earlier runs of this page name no other Sonnet model.

Per-question files: [`results/pageindex-lib84-sonnet-20261226.json`](results/pageindex-lib84-sonnet-20261226.json),
[`results/agent-markindex-sonnet-lib84-20261226.json`](results/agent-markindex-sonnet-lib84-20261226.json); index
cost per filing: [`results/pageindex-lib84-index.json`](results/pageindex-lib84-index.json).

### Context: other results on the same 150 questions

| System | Accuracy | Graded by | Source |
|---|---:|---|---|
| GPT-4-Turbo, one vector store for all filings | 19% | humans | FinanceBench paper, Table 2 |
| GPT-4-Turbo, one vector store per filing | 50% | humans | FinanceBench paper, Table 2 |
| GPT-4-Turbo, the whole filing in the prompt | 79% | humans | FinanceBench paper, Table 2 |
| GPT-4-Turbo, given the evidence pages (oracle) | 85% | humans | FinanceBench paper, Table 2 |
| Mafin2.5 (PageIndex), all filings in one database | 98.7% | LLM judge, then human review of all 150 answers | Mafin2.5-FinanceBench |
| **MarkIndex + Claude Sonnet 5.5, all 367 filings in one library** | **92.0%** adjudicated, 88.7% majority | 3 LLM judges + Mafin2.5's review labels | this folder |

Read this table with care:

- **It is not a controlled comparison of retrieval methods.** The paper's numbers come from GPT-4-Turbo in 2023.
  The model matters at least as much as the retrieval layer. For same-model baselines see the section above.
- **Grading differs.** Mafin2.5's 98.7% is 148 of 150 answers labeled AL / BE / MVA / SEDC by its reviewers, after
  human review of every answer. Ours is graded by LLM judges. Mafin2.5's labels are borrowed only for the questions
  they flagged, and only where our answer agrees with theirs.
- **Input format differs.** PageIndex reads the PDFs. MarkIndex reads Markdown converted from them (below), so
  conversion quality is part of what this measures.
- **For PageIndex under this page's model and judge, see the section above**: 90.0% on the 84-filing library, where
  MarkIndex scored 87.3% on the same day.

### Where it fails

The 12 questions that are wrong after adjudication in the full-library run:

- **Finding the passage (4).** One question names no company. The agent assumed Amcor without searching the library
  for the right one (Ulta Beauty, `00601`). In Pfizer `00283` it answered from the 2019 10-K instead of the Q2 2023
  10-Q, a mistake the 84-filing run, which has no 2019 Pfizer filing, did not make. In Boeing `00494` it read the
  777X-9 program note ("paused during 2022 and 2023") instead of the risk-factor sentence on the evidence page
  ("expected to resume in 2023"). In AMD `00757` it found the receivables concentration (18%) but not the customer
  that made up 16% of revenue.
- **Calculation or definition (5).** In AES `10420` (ROA) the agent used consolidated net loss instead of the loss
  attributable to AES (−1.42% vs −1.53%). In MGM `01911` it left rent out of Adjusted EBIT. In JPMorgan `02119` it
  gave book value per common share ($82.31) where the gold answer is $66.56. In Corning `02981` it left the
  amortization of purchased intangibles out of operating income (11.3% vs 10.3%), which the 84-filing run got right.
  In 3M `00807` it computed a quick ratio of 0.85 from cash, securities and receivables, while the gold answer uses
  current assets less inventory (0.96).
- **Interpretation (3).** In J&J `00651` it used reported rather than operational EPS guidance (4.0% vs 3.5% growth
  at the midpoint). In PepsiCo `01328` it answered 0 because the income statement has no restructuring line, while
  the gold answer takes $411M from the notes. In Pfizer `02416` it listed the pending Arena acquisition, the same
  mistake Mafin2.5 made.

The 84-filing run got Pfizer `00283` and Corning `02981` right but missed two Verizon questions: an addition error
on total debt (`00566`) and a hedged conclusion on a correct quick ratio (`00216`).

## Method

**Documents.** [`fetch.py`](fetch.py) downloads the questions, the document list and all 368 PDFs of the FinanceBench
repository. The questions use 84 of them. The document list covers 360 filings (one is listed twice). For the 8
PDFs it misses, [`convert.py`](convert.py) infers company, type and period from the file name. One PDF in the
repository (`ACTIVISIONBLIZZARD_2016_10K`, 15 KB) has no readable pages, so the full library has 367 filings:
53,870 pages, 1.79 million lines and a 1.3 GB index.

`convert.py` converts each PDF with pymupdf4llm 2.1 in layout mode, falling back to its classic mode when layout
analysis fails. It writes `md/<company>/<filing>.md` and records each page's line range in `md-pages/<filing>.json`.
Each filing starts with front matter (company, document type, period, sector), and each page starts with an
`<!-- page N -->` line. Headings are cleaned up without adding or removing lines: "PART I" becomes h1, "Item 7."
becomes h2 and every other heading h3, so a 10-K's outline is PART › Item › section. Converting all filings took
several hours with 4 workers on a 10-core Apple Silicon Mac, about 150 s for a typical 10-K. The 84 question filings
went through an earlier per-page heading pass and then `convert.py --refix`. Files converted now in one pass can
differ from them only in running page headers.

**Gold locations.** FinanceBench gives each answer's evidence as a 0-based PDF page. That page's line range in the
converted file is the gold location used for "evidence page cited".

**Agent.** [`run.ts`](run.ts) starts one `claude -p` session per question with the MarkIndex MCP server
(`markindex mcp`) as its only tool source, `--tools ""` to remove the built-in tools and `--setting-sources ""` to
ignore local settings. It allows up to 30 turns and 600 s per question and runs 3 questions at a time. The prompt
describes the library layout (one folder per company, front matter, page markers) and asks for a JSON reply with the
answer and at most 5 cited line ranges. The report is rewritten after every question, and a re-run resumes it.
Claude Code also lists a deferred `advisor` tool with an Opus model in each request of these sessions; no session
log kept from the runs on this page shows a call to it.

**Judging.** `run.ts` judges with Mafin2.5's prompt. [`rejudge.ts`](rejudge.ts) re-judges the same answers with
another model or the strict prompt. [`adjudicate.ts`](adjudicate.ts) computes the majority and the adjudicated score
and writes the shareable report without the dataset's question and answer text (FinanceBench is CC BY-NC 4.0). A
review entry records a hash of the answer it reviewed, and `adjudicate.ts` refuses it if the run's answer differs.

## Reproduce

Converting all 368 PDFs takes a few hours. Add `--only-questions` to convert just the 84 that the questions use.
A run spends Claude usage: about $8 for the agent and the first judge, plus the two re-judges.

```bash
cd eval/financebench
python3 -I fetch.py
uv venv -p 3.12 .venv && uv pip install -p .venv/bin/python pymupdf4llm
.venv/bin/python -I convert.py --workers 4
cd ../.. && npm run build
node dist/cli.js index eval/financebench/md --db eval/financebench/runs/lib.db
npx tsx eval/financebench/run.ts --root eval/financebench/md --db eval/financebench/runs/lib.db --all --out eval/financebench/runs/full150.json
npx tsx eval/financebench/rejudge.ts --in eval/financebench/runs/full150.json --judge-model opus --prompt mafin --out eval/financebench/runs/full150.opus-mafin.json
npx tsx eval/financebench/rejudge.ts --in eval/financebench/runs/full150.json --judge-model opus --prompt strict --out eval/financebench/runs/full150.opus-strict.json
npx tsx eval/financebench/adjudicate.ts --run eval/financebench/runs/full150.json --judges eval/financebench/runs/full150.opus-mafin.json,eval/financebench/runs/full150.opus-strict.json --review eval/financebench/review-full150.json --out eval/financebench/results/full150.json
```

`adjudicate.ts` stops with the list of flagged questions to review (with their answer hashes) until the review file
covers them. `run.ts --sample 10` runs every 15th question, which is enough to check a setup before a full run.

The controlled baselines (the dense index needs a GPU or patience; each answer run spends $7-21 of Claude usage):

```bash
cd eval/financebench
uv pip install -p .venv/bin/python numpy sentence-transformers
.venv/bin/python -I baseline_retrieve.py chunk                      # runs/baseline/chunks.db
.venv/bin/python -I baseline_retrieve.py embed                      # resumable; about 5 h on an Apple M4 GPU
.venv/bin/python -I baseline_retrieve.py search --method dense      # also bm25, hybrid; prints recall
cd ../..
npx tsx eval/financebench/baseline.ts --retrieval eval/financebench/runs/baseline/retrieval-dense.json --top-k 20 --all --out eval/financebench/runs/single-dense-top20.json
npx tsx eval/financebench/run.ts --root eval/financebench/md --flat-chunks eval/financebench/runs/baseline/chunks.db --all --out eval/financebench/runs/agent-flat.json
npx tsx eval/financebench/run.ts --root eval/financebench/md --db eval/financebench/runs/lib.db --only-tools search_documents,get_node_content --all --out eval/financebench/runs/agent-search-read.json
python3 eval/financebench/compare.py eval/financebench/runs/full150.json eval/financebench/runs/single-dense-top20.json eval/financebench/runs/agent-flat.json
python3 eval/financebench/publish.py eval/financebench/runs/agent-flat.json eval/financebench/results/agent-flat-sonnet.json   # shareable copy
```

With another agent runtime (`--agent codex`; needs the Codex CLI and a login, `--model` is required):

```bash
npx tsx eval/financebench/run.ts --root eval/financebench/md --db eval/financebench/runs/lib.db --agent codex \
  --model gpt-5.6-terra --effort medium --all --out eval/financebench/runs/agent-markindex-gpt.json
```

The agent with dense search needs the embeddings of the dense baseline and one extra process:

```bash
.venv/bin/python -I baseline_retrieve.py embed                      # once; runs/baseline/emb-bge-base-en-v1.5.npy
.venv/bin/python -I dense_sidecar.py --port 8911 &                  # from eval/financebench; any free port
npx tsx eval/financebench/run.ts --root eval/financebench/md --flat-chunks eval/financebench/runs/baseline/chunks.db \
  --flat-dense http://127.0.0.1:8911 --all --out eval/financebench/runs/agent-flat-dense.json
```

`baseline.ts --dry-run` builds every prompt and prints their sizes without calling a model. Add `--model haiku` to
`run.ts` for the Haiku rows.

The title-navigation runs need a Jev key in the environment (`TYPESAFE_API_KEY`, or `OPENROUTER_API_KEY`); answers
are cached in the file given with `--cache`, so a re-run is free:

```bash
npx tsx eval/financebench/toc_eval.ts --db eval/financebench/runs/lib.db --cache eval/financebench/runs/jev-cache.jsonl \
  --out eval/financebench/runs/toc-jev.json --retrieval-out eval/financebench/runs/baseline/retrieval-toc-jev.json
npx tsx eval/financebench/baseline.ts --retrieval eval/financebench/runs/baseline/retrieval-toc-jev.json --top-k 10 --all --out eval/financebench/runs/single-toc-jev-top10.json
npx tsx eval/financebench/run.ts --root eval/financebench/md --db eval/financebench/runs/lib.db --toc --toc-cache eval/financebench/runs/jev-cache.jsonl --model haiku --all --out eval/financebench/runs/haiku-toc.json
```

The two controls (joint title scoring, and the model as a reranker of retrieved pages):

```bash
npx tsx eval/financebench/toc_eval.ts --db eval/financebench/runs/lib.db --mode flat --sections joint --cache eval/financebench/runs/jev-cache.jsonl \
  --out eval/financebench/runs/toc-jev-joint.json
.venv/bin/python -I baseline_retrieve.py search --method dense --top-k 100   # runs/baseline/retrieval-dense-top100.json
npx tsx eval/financebench/page_rerank.ts --db eval/financebench/runs/lib.db --pool eval/financebench/runs/baseline/retrieval-dense-top100.json \
  --cache eval/financebench/runs/jev-page-cache.jsonl --out eval/financebench/runs/rerank-dense-top100.json
```

The second stage and its agent control (`agent_hints.ts` needs no key: it reads the cache). `report` expects
`agent-hints-{none,stage1,joint}-r1.json` and, for the two orders, `-r2` and `-r3` on the ids in `hints-flips.txt`:

```bash
npx tsx eval/financebench/page_rerank_joint.ts --db eval/financebench/runs/lib.db --pool eval/financebench/runs/baseline/retrieval-dense-top100.json \
  --cache eval/financebench/runs/jev-page-cache.jsonl --out eval/financebench/runs/rerank-joint.json
npx tsx eval/financebench/agent_hints.ts make --db eval/financebench/runs/lib.db --pool eval/financebench/runs/baseline/retrieval-dense-top100.json \
  --cache eval/financebench/runs/jev-page-cache.jsonl --joint eval/financebench/runs/rerank-joint.json --dir eval/financebench/runs
npx tsx eval/financebench/run.ts --root eval/financebench/md --db eval/financebench/runs/lib.db --model haiku --all \
  --hints eval/financebench/runs/hints-joint.json --out eval/financebench/runs/agent-hints-joint-r1.json
npx tsx eval/financebench/agent_hints.ts report --joint eval/financebench/runs/rerank-joint.json --dir eval/financebench/runs
```

Widening the pool at query time (the first command needs no key; each run keeps its own cache):

```bash
npx tsx eval/financebench/sag2_expand.ts --ceilings 50,100,200,336,1000 --out eval/financebench/runs/bm25-page-ceilings.json
npx tsx eval/financebench/sag2_expand.ts --cache eval/financebench/runs/jev-sag2-cache.jsonl --out eval/financebench/runs/sag2-expand.json
npx tsx eval/financebench/sag2_expand.ts --pool eval/financebench/runs/baseline/retrieval-dense-top100.json \
  --cache eval/financebench/runs/jev-sag2-dense-cache.jsonl --out eval/financebench/runs/sag2-expand-dense.json
npx tsx eval/financebench/toc_eval.ts --db eval/financebench/runs/lib.db --mode flat --sections joint --cache eval/financebench/runs/jev-cache.jsonl \
  --out eval/financebench/runs/toc-jev-joint.json --retrieval-out eval/financebench/runs/baseline/retrieval-toc-jev-joint.json
npx tsx eval/financebench/sag2_expand.ts --pool eval/financebench/runs/baseline/retrieval-toc-jev-joint.json \
  --cache eval/financebench/runs/jev-sag2-toc-cache.jsonl --out eval/financebench/runs/sag2-expand-toc.json \
  --retrieval-out eval/financebench/runs/baseline/retrieval-toc-jev-joint-sag2.json
npx tsx eval/financebench/sag2_expand.ts --pool eval/financebench/runs/baseline/retrieval-toc-jev-joint.json --pool-fill \
  --cache eval/financebench/runs/jev-sag2-tocfill-cache.jsonl --out eval/financebench/runs/sag2-expand-tocfill.json
npx tsx eval/financebench/baseline.ts --retrieval eval/financebench/runs/baseline/retrieval-toc-jev-joint-sag2.json --top-k 10 --all \
  --out eval/financebench/runs/single-toc-joint-sag2-top10.json
```

PageIndex on the 84 filings the questions use, and MarkIndex on the same library on the same day (the PageIndex run
spends about $25 of Claude usage through its `claude-code/` route, the MarkIndex run about $8):

```bash
cd eval/financebench
uv venv -p 3.12 .venv-pageindex && uv pip install -p .venv-pageindex/bin/python "pageindex[claude]==0.8.13" pycryptodome
P=.venv-pageindex/bin/python; O=runs/pageindex-lib84
PAGEINDEX_CLAUDE_CODE_WORKFLOW=16 $P -I pageindex_run.py index . $O 0 1          # resumable; "0 3", "1 3", "2 3" run as three shards
$P -I pageindex_run.py ask . $O 3                                                 # resumable
$P -I pageindex_run.py export . $O runs/pageindex-lib84.json
cd ../..
npx tsx eval/financebench/rejudge.ts --in eval/financebench/runs/pageindex-lib84.json --judge-model claude-sonnet-5-5 --prompt mafin --out eval/financebench/runs/pageindex-lib84.judge.json
python3 -I eval/financebench/pageindex_run.py score eval/financebench/runs/pageindex-lib84.json eval/financebench/runs/pageindex-lib84.judge.json eval/financebench/runs/pageindex-lib84
# MarkIndex on the same 84 filings: copy their Markdown to runs/md84/<company>/, then
node dist/cli.js index eval/financebench/runs/md84 --db eval/financebench/runs/lib84.db
npx tsx eval/financebench/run.ts --root eval/financebench/runs/md84 --db eval/financebench/runs/lib84.db --model claude-sonnet-5-5 --judge-model claude-sonnet-5-5 --all --out eval/financebench/runs/markindex-lib84.json
python3 eval/financebench/compare.py eval/financebench/runs/pageindex-lib84.json eval/financebench/runs/markindex-lib84.json
```
