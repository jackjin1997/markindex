"""PageIndex on the FinanceBench questions: the published system as a same-day comparison for run.ts.

PageIndex (github.com/VectifyAI/PageIndex) runs in local mode with its own chat agent; models go through its
`claude-code/` route, so the runtime is the Claude Code CLI that run.ts uses. Settings, bars and stop rules of the
run of 2026-12-26 were written down before it started: results/pageindex-lib84-prereg.md.

    uv venv -p 3.12 .venv-pageindex
    uv pip install -p .venv-pageindex/bin/python "pageindex[claude]==0.8.13" pycryptodome
    P=.venv-pageindex/bin/python; O=runs/pageindex-lib84
    PAGEINDEX_CLAUDE_CODE_WORKFLOW=16 $P -I pageindex_run.py index . $O 0 1   # shard 0 of 1; resumable
    $P -I pageindex_run.py ask . $O 3                                          # 3 questions at a time; resumable
    $P -I pageindex_run.py export . $O runs/pageindex-lib84.json
    npx tsx rejudge.ts --in runs/pageindex-lib84.json --judge-model claude-sonnet-5-5 --prompt mafin \
      --out runs/pageindex-lib84.judge.json
    $P -I pageindex_run.py score runs/pageindex-lib84.json runs/pageindex-lib84.judge.json $O
    $P -I pageindex_run.py index-report $O results/pageindex-lib84-index.json

`index` builds the library of the 84 filings the questions use (<out dir>/library) from the PDFs; `ask` sends each
question alone, with no document named, and records the answer, its citations and the token usage. One JSON record
per call goes to <out dir>/records/. Records and run files hold FinanceBench text (CC BY-NC 4.0): keep them local
and publish with publish.py. Cost is the token usage PageIndex reports, at the list prices in PRICE.
"""
import json
import os
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor

INDEX_MODEL = "claude-code/claude-haiku-5-5"
CHAT_MODEL = "claude-code/claude-sonnet-5-5"
MAX_TURNS = 30
TIMEOUT_SEC = 600
# USD per token: (input, cache write 5m, cache read, output); list prices read 2026-12-26
PRICE = {
    "haiku": (0.10e-6, 0.125e-6, 0.01e-6, 0.50e-6),
    "sonnet": (2e-6, 2.5e-6, 0.10e-6, 10e-6),
}
CITE = re.compile(r"\[([^\[\],]+?),\s*pp?\.\s*(\d+)(?:\s*[-\u2013]\s*(\d+))?[^\[\]]*\]")


def usd(usage, model):
    """List-price cost of an OpenAI-shaped usage dict (prompt_tokens includes cached and cache-write tokens)."""
    p_in, p_write, p_read, p_out = PRICE[model]
    details = usage.get("prompt_tokens_details") or {}
    cached = details.get("cached_tokens") or 0
    written = details.get("cache_write_tokens") or 0
    fresh = (usage.get("prompt_tokens") or 0) - cached - written
    return fresh * p_in + written * p_write + cached * p_read + (usage.get("completion_tokens") or 0) * p_out


def questions(fb):
    return [json.loads(line) for line in open(os.path.join(fb, "data", "open.jsonl"))]


def client(out, chat=False):
    from pageindex import PageIndexClient
    kw = {"index": {"model": INDEX_MODEL, "storage_path": os.path.join(out, "library")}}
    if chat:
        kw["chat"] = CHAT_MODEL
    return PageIndexClient(**kw)


def record_path(out, name):
    os.makedirs(os.path.join(out, "records"), exist_ok=True)
    return os.path.join(out, "records", name + ".json")


def load(path):
    return json.load(open(path)) if os.path.exists(path) else None


def save(path, record):
    tmp = path + ".tmp"
    json.dump(record, open(tmp, "w"), indent=1, ensure_ascii=False, default=str)
    os.replace(tmp, path)


def index(fb, out, shard, shards):
    docs = sorted({q["doc_name"] for q in questions(fb)})
    c = client(out)
    for i, doc in enumerate(docs):
        if i % shards != shard:
            continue
        path = record_path(out, "index-" + doc)
        old = load(path)
        if old and "error" not in old:
            continue
        t = time.time()
        record = {"kind": "index", "doc": doc, "model": INDEX_MODEL,
                  "lanes": os.environ.get("PAGEINDEX_CLAUDE_CODE_WORKFLOW")}
        try:
            res = c.submit_document(os.path.join(fb, "pdfs", doc + ".pdf"))
            record.update(doc_id=res["doc_id"], usage=res["usage"], usd=usd(res["usage"], "haiku"))
        except Exception as e:  # noqa: BLE001
            record["error"] = f"{type(e).__name__}: {e}"[:2000]
            record["usage"] = getattr(e, "usage", None)
        record["seconds"] = round(time.time() - t, 1)
        save(path, record)
        print(i + 1, len(docs), doc, record.get("usd"), record["seconds"], record.get("error", "")[:200], flush=True)
        if "429" in record.get("error", "") or "usage limit" in record.get("error", ""):
            print("STOP: usage limit", flush=True)
            return


def cited(answer):
    """(document name without .pdf, page) pairs of citations such as [X.pdf, p. 12] or [X.pdf, p. 12, block b3]."""
    pairs = set()
    for doc, first, last in CITE.findall(answer or ""):
        name = re.sub(r"\.pdf$", "", doc.strip(), flags=re.I)
        a = int(first)
        b = int(last) if last else a
        for p in range(a, min(b, a + 50) + 1):
            pairs.add((name, p))
    return pairs


def ask_one(fb, out, qid):
    q = next(q for q in questions(fb) if q["financebench_id"] == qid)
    path = record_path(out, "ask-" + qid)
    old = load(path) or {}
    record = {"kind": "ask", "id": qid, "question_type": q["question_type"], "doc": q["doc_name"],
              "model": CHAT_MODEL, "question": q["question"], "gold_answer": q["answer"],
              "evidence_pages": [e["evidence_page_num"] + 1 for e in q["evidence"]],
              "attempts": (old.get("attempts") or 0) + 1}
    t = time.time()
    try:
        r = client(out, chat=True).chat(q["question"], citations="markdown", protocol="chat_completions",
                                         max_turns=MAX_TURNS)
        usage = dict(r["usage"])
        answer = r["choices"][0]["message"]["content"]
        pairs = cited(answer)
        pdf = q["doc_name"]
        record.update(answer=answer, usage=usage, usd=usd(usage, "sonnet"),
                      finish_reason=r["choices"][0].get("finish_reason"),
                      doc_hit=any(d == pdf for d, _ in pairs),
                      page_hit=any(d == pdf and p in record["evidence_pages"] for d, p in pairs),
                      citations=len(pairs))
    except Exception as e:  # noqa: BLE001
        record["error"] = f"{type(e).__name__}: {e}"[:2000]
        usage = getattr(e, "usage", None)
        record["usage"] = usage
        record["usd"] = usd(usage, "sonnet") if usage else None
    record["seconds"] = round(time.time() - t, 1)
    record["usd_all_attempts"] = (old.get("usd_all_attempts") or 0) + (record.get("usd") or 0)
    save(path, record)


def ask(fb, out, concurrency):
    qs = questions(fb)
    state = {"stop": False, "n": 0}

    def run(q):
        qid = q["financebench_id"]
        path = record_path(out, "ask-" + qid)
        for _ in range(2):  # first try and one retry
            old = load(path)
            if state["stop"] or (old and ("error" not in old or (old.get("attempts") or 0) >= 2)):
                break
            try:
                subprocess.run([sys.executable, "-I", os.path.abspath(__file__), "ask-one", fb, out, qid],
                               timeout=TIMEOUT_SEC + 60, capture_output=True)
            except subprocess.TimeoutExpired:
                prev = load(path) or {}
                save(path, {"kind": "ask", "id": qid, "question_type": q["question_type"], "doc": q["doc_name"],
                            "question": q["question"], "gold_answer": q["answer"], "error": "timeout",
                            "attempts": (prev.get("attempts") or 0) + 1,
                            "usd_all_attempts": prev.get("usd_all_attempts") or 0})
        r = load(path) or {}
        state["n"] += 1
        err = r.get("error", "")
        print(state["n"], qid, "usd", r.get("usd"), "s", r.get("seconds"), "doc", r.get("doc_hit"),
              "page", r.get("page_hit"), err[:160], flush=True)
        if "429" in err or "usage limit" in err:
            state["stop"] = True
            print("STOP: usage limit", flush=True)
        done = [x for x in (load(record_path(out, "ask-" + y["financebench_id"])) for y in qs) if x and x.get("usd")]
        if len(done) >= 30 and not state.get("checked"):
            state["checked"] = True
            mean = sum(x["usd"] for x in done) / len(done)
            print("mean usd after", len(done), "questions:", round(mean, 4), flush=True)
            if mean > 0.20:
                state["stop"] = True
                print("STOP: mean cost per question above $0.20", flush=True)

    with ThreadPoolExecutor(concurrency) as pool:
        list(pool.map(run, qs))


def export(fb, out, run_file):
    results = []
    for q in questions(fb):
        r = load(record_path(out, "ask-" + q["financebench_id"])) or {}
        results.append({"id": q["financebench_id"], "question_type": q["question_type"], "question": q["question"],
                        "gold_answer": q["answer"], "answer": r.get("answer"), "cost_usd": r.get("usd_all_attempts"),
                        "doc_hit": bool(r.get("doc_hit")), "page_hit": bool(r.get("page_hit")), "correct": None,
                        "seconds": r.get("seconds"), "usage": r.get("usage"), "attempts": r.get("attempts"),
                        **({"error": r["error"]} if "error" in r or not r else {})})
    latest = max((os.path.getmtime(record_path(out, "ask-" + r["id"])) for r in results
                  if os.path.exists(record_path(out, "ask-" + r["id"]))), default=time.time())
    json.dump({"benchmark": "FinanceBench open-source (150)", "system": "PageIndex 0.8.13, local mode, client.chat",
               "index_model": INDEX_MODEL, "model": CHAT_MODEL, "max_turns": MAX_TURNS,
               "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(latest)), "results": results},
              open(run_file, "w"), indent=1, ensure_ascii=False)
    print(len(results), "results,", sum(1 for r in results if r.get("answer")), "with an answer")


def score(run_file, judge_file, out):
    """Merge the verdicts of rejudge.ts into the run file and add the summary run.ts reports use."""
    run = json.load(open(run_file))
    judged = {x["id"]: x for x in json.load(open(judge_file))["results"]}
    for r in run["results"]:
        r["correct"] = judged[r["id"]]["rejudged"]
        r["judge_raw"] = judged[r["id"]]["raw"]

    def summarize(rows):
        n = len(rows)
        return {"n": n, "accuracy": sum(r["correct"] is True for r in rows) / n,
                "correct": sum(r["correct"] is True for r in rows),
                "unjudged": sum(r["correct"] is None for r in rows),
                "doc_hit": sum(bool(r["doc_hit"]) for r in rows) / n,
                "page_hit": sum(bool(r["page_hit"]) for r in rows) / n,
                "errors": sum("error" in r for r in rows),
                "mean_prompt_tokens": sum((r.get("usage") or {}).get("prompt_tokens") or 0 for r in rows) / n,
                "cost_usd": sum(r.get("cost_usd") or 0 for r in rows)}

    rows = run["results"]
    run["judge_model"] = json.load(open(judge_file))["summary"]["judge_model"]
    run["summary"] = {"overall": summarize(rows),
                      **{t: summarize([r for r in rows if r["question_type"] == t])
                         for t in sorted({r["question_type"] for r in rows})}}
    index = [load(os.path.join(out, "records", f)) for f in sorted(os.listdir(os.path.join(out, "records")))
             if f.startswith("index-")]
    run["index"] = {"filings": len(index), "cost_usd": sum(r.get("usd") or 0 for r in index),
                    "seconds": sum(r["seconds"] for r in index), "errors": sum("error" in r for r in index)}
    json.dump(run, open(run_file, "w"), indent=1, ensure_ascii=False)
    print(json.dumps({"overall": run["summary"]["overall"], "index": run["index"]}, indent=1))


def index_report(out, dst):
    """Per-filing index cost: no FinanceBench text, so the file can be published as it is."""
    rows = []
    for f in sorted(os.listdir(os.path.join(out, "records"))):
        if f.startswith("index-"):
            r = load(os.path.join(out, "records", f))
            rows.append({k: r.get(k) for k in ("doc", "model", "lanes", "usage", "usd", "seconds") if k in r})
    report = {"system": "PageIndex 0.8.13, local mode, flash trees with summaries and tree optimization",
              "filings": len(rows), "cost_usd": sum(r.get("usd") or 0 for r in rows),
              "seconds": sum(r["seconds"] for r in rows),
              "prompt_tokens": sum(r["usage"]["prompt_tokens"] for r in rows),
              "completion_tokens": sum(r["usage"]["completion_tokens"] for r in rows), "results": rows}
    json.dump(report, open(dst, "w"), indent=1)
    print({k: v for k, v in report.items() if k != "results"})


def table(out):
    d = os.path.join(out, "records")
    tot = {"index": [0, 0.0, 0], "ask": [0, 0.0, 0]}
    for f in sorted(os.listdir(d)):
        if not f.endswith(".json"):
            continue
        r = json.load(open(os.path.join(d, f)))
        t = tot[r["kind"]]
        t[0] += 1
        t[1] += r.get("usd_all_attempts") or r.get("usd") or 0
        t[2] += 1 if "error" in r else 0
    for k, (n, cost, errors) in tot.items():
        print(f"{k}: {n} records, ${cost:.2f}, {errors} with an error")


if __name__ == "__main__":
    cmd, a = sys.argv[1], sys.argv[2:]
    if cmd == "index":
        index(a[0], a[1], int(a[2]), int(a[3]))
    elif cmd == "ask":
        ask(a[0], a[1], int(a[2]) if len(a) > 2 else 3)
    elif cmd == "ask-one":
        ask_one(a[0], a[1], a[2])
    elif cmd == "export":
        export(a[0], a[1], a[2])
    elif cmd == "score":
        score(a[0], a[1], a[2])
    elif cmd == "index-report":
        index_report(a[0], a[1])
    elif cmd == "table":
        table(a[0])
