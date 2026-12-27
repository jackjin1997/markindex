# Eval preregistration: PageIndex against MarkIndex, FinanceBench, 84 filings

Written 2026-12-26 after a 3-question pilot and before any priced call of this run. This is the text as written,
except that two mentions of the account were reworded for publication.

Question: on the 150 open FinanceBench questions, with a library of the 84 filings the questions use, how does
PageIndex's own agent compare with the MarkIndex agent when model, judge, runtime and day are the same?

Common to both arms: Claude Code 2.1.358 with a Claude subscription login, model `claude-sonnet-5-5` given by its full id
(the alias `sonnet` resolves to `claude-sonnet-5-6` on this version), one fresh session per question, at most 30
turns, 600 s per question, 3 questions at a time, the agent is not told which filing to use, both run on 2026-12-26.
Judge: Mafin2.5's `check_answer_equivalence` prompt run by `claude-sonnet-5-5` (run.ts / rejudge.ts).

## Bars

- accuracy, PageIndex against MarkIndex, paired exact McNemar test two-sided, p < 0.05 counts as a difference (higher is better): a difference either way is reported as it is; no difference is reported as no difference.
- right filing cited and evidence page cited, share of questions (higher is better): reported for both arms; PageIndex cites pages, MarkIndex cites line ranges mapped to pages.
- cost per question at list prices (lower is better): reported for both arms, index cost of PageIndex reported apart.
- questions that end in an error after one retry, at most 5 of 150 per arm (lower is better): above it the arm's harness is fixed and the arm is run again before anything is reported.

## Arms

- pageindex: PageIndex 0.8.13 from PyPI, local mode. Index: `claude-code/claude-haiku-5-5`, flash trees, summaries and tree optimization at SDK defaults, 16 workflow lanes, 3 filings at a time. Chat: `client.chat` with `claude-code/claude-sonnet-5-5`, `citations="markdown"`, `max_turns=30`, no `doc_id`, the question text alone as the message, other settings at SDK defaults. Input: the 84 PDFs. Cost: token usage reported by PageIndex at list prices (Haiku 5.5 $0.10 / $0.50 per MTok, Sonnet 5.5 $2 / $10, cache write 1.25x, cache read 0.1x). Pilot: $0.00036 per page, $0.081 per question (asked with the alias, so by Sonnet 5.6).
- markindex: MarkIndex at main 3ff7489 (worktree d94375f, same tree), five tools, `run.ts` unchanged, a fresh index of the 84 Markdown filings. Cost: Claude Code's own estimate, as in earlier runs; $8.03 for the run of 2026-11-09.

## Decoys

- none. The judge prompt is the one used for every earlier run of this project and for Mafin2.5; this run adds no new scorer.

## Stop rules

- spend cap $40 at list prices over index, both arms and judging.
- PageIndex chat: if the mean over the first 30 questions is above $0.20 per question, stop and report.
- the subscription usage limit (HTTP 429) stops the run; what is finished is kept and the rest resumes only on the author's word.
- a question that errors is retried once; a second error counts as a wrong answer and is listed.
- settings are not changed after the first priced call; a change is a new run with a new preregistration.

## Held-out exposure

| set | prior exposure | reservation |
|---|---|---|
| none | the 150 questions have no held-out split and were used in all earlier runs; PageIndex settings were not tuned on them (3 pilot questions were asked once, at defaults) | all 150 questions, 84 filings |
