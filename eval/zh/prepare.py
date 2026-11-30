"""Lay out DuRetrieval (Chinese passage retrieval, C-MTEB) for the tokenizer comparison in retrieval.ts.

    HF_HUB_DISABLE_XET=1 ../financebench/.venv/bin/python -I prepare.py

Downloads three parquet files from the Hugging Face datasets `C-MTEB/DuRetrieval` (100,001 passages, 2,000 queries)
and `C-MTEB/DuRetrieval-qrels` (9,839 relevance judgements, dev split) into data/raw, then writes

    md/<last two characters of the id>/<id>.md   one passage per file, as plain text
    data/queries.jsonl                           {"id", "text", "relevant": [passage ids]}

The data come from DuReader-retrieval (Qiu et al., 2022). Nothing here is committed: data/ and md/ are git-ignored.
"""
from __future__ import annotations

import json
from pathlib import Path

import pyarrow.parquet as pq
from huggingface_hub import hf_hub_download

HERE = Path(__file__).resolve().parent
RAW = HERE / "data" / "raw"
FILES = {
    "corpus": ("C-MTEB/DuRetrieval", "data/corpus-00000-of-00001-19b9e924cb33e4d5.parquet"),
    "queries": ("C-MTEB/DuRetrieval", "data/queries-00000-of-00001-7c7edb40be6b560c.parquet"),
    "qrels": ("C-MTEB/DuRetrieval-qrels", "data/dev-00000-of-00001-d3c385852a7c0c9d.parquet"),
}


def fetch(name: str) -> Path:
    repo, filename = FILES[name]
    return Path(hf_hub_download(repo, filename, repo_type="dataset", local_dir=RAW / name))


def main() -> None:
    corpus = pq.read_table(fetch("corpus")).to_pylist()
    queries = pq.read_table(fetch("queries")).to_pylist()
    qrels = pq.read_table(fetch("qrels")).to_pylist()

    relevant: dict[str, list[str]] = {}
    for r in qrels:
        if r["score"] > 0:
            relevant.setdefault(r["qid"], []).append(r["pid"])

    ids = {p["id"] for p in corpus}
    md = HERE / "md"
    for p in corpus:
        pid = p["id"]
        if not pid.replace("-", "").replace("_", "").isalnum():
            raise SystemExit(f"unexpected passage id {pid!r}")
        folder = md / pid[-2:]
        folder.mkdir(parents=True, exist_ok=True)
        (folder / f"{pid}.md").write_text(p["text"].strip() + "\n", encoding="utf-8")

    out = HERE / "data" / "queries.jsonl"
    kept = 0
    with out.open("w", encoding="utf-8") as f:
        for q in queries:
            rel = [pid for pid in relevant.get(q["id"], []) if pid in ids]
            if rel:
                f.write(json.dumps({"id": q["id"], "text": q["text"], "relevant": rel}, ensure_ascii=False) + "\n")
                kept += 1
    print(f"{len(corpus)} passages -> {md}; {kept} of {len(queries)} queries with relevant passages -> {out}")


if __name__ == "__main__":
    main()
