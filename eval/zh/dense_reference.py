"""Dense reference for retrieval.ts: the same questions and passages with an open Chinese embedding model.

    HF_HUB_DISABLE_XET=1 ../financebench/.venv/bin/python -I dense_reference.py [--model BAAI/bge-base-zh-v1.5]

Prints nDCG@10, recall@10 and the share of questions with a relevant passage in the first ten, computed as in
retrieval.ts, and writes runs/dense-reference.json. The model runs locally; no service is called.
"""
from __future__ import annotations

import argparse
import json
import math
import time
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
K = 10
# Query instruction of the bge zh v1.5 models (model card); passages are encoded without one.
QUERY_PROMPT = "为这个句子生成表示以用于检索相关文章："


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--model", default="BAAI/bge-base-zh-v1.5")
    p.add_argument("--batch-size", type=int, default=64)
    a = p.parse_args()

    import torch
    from sentence_transformers import SentenceTransformer

    files = sorted((HERE / "md").glob("*/*.md"))
    ids = [f.stem for f in files]
    texts = [f.read_text(encoding="utf-8").strip() for f in files]
    queries = [json.loads(line) for line in (HERE / "data" / "queries.jsonl").read_text(encoding="utf-8").splitlines()]
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    model = SentenceTransformer(a.model, device=device, cache_folder=str(HERE / "runs" / "models"))
    model.max_seq_length = 512

    t = time.time()
    parts = []
    for start in range(0, len(texts), 4000):
        parts.append(model.encode(texts[start : start + 4000], batch_size=a.batch_size, normalize_embeddings=True, show_progress_bar=False))
        print(f"{min(start + 4000, len(texts))}/{len(texts)} passages, {time.time() - t:.0f} s", flush=True)
    emb = np.vstack(parts)
    embed_s = time.time() - t
    qv = model.encode([QUERY_PROMPT + q["text"] for q in queries], batch_size=a.batch_size, normalize_embeddings=True, show_progress_bar=False)

    ndcg = recall = hits = 0.0
    for q, v in zip(queries, qv):
        scores = emb @ v
        top = np.argpartition(-scores, K)[:K]
        top = top[np.argsort(-scores[top])]
        rel = set(q["relevant"])
        found = [ids[i] in rel for i in top]
        dcg = sum(1 / math.log2(i + 2) for i, ok in enumerate(found) if ok)
        ideal = sum(1 / math.log2(i + 2) for i in range(min(K, len(rel))))
        ndcg += dcg / ideal
        recall += sum(found) / len(rel)
        hits += any(found)
    n = len(queries)
    out = {
        "model": a.model,
        "device": device,
        "passages": len(ids),
        "queries": n,
        "ndcg_at_10": round(100 * ndcg / n, 1),
        "recall_at_10": round(100 * recall / n, 1),
        "hit_at_10": round(100 * hits / n, 1),
        "embed_seconds": round(embed_s),
    }
    (HERE / "runs" / "dense-reference.json").write_text(json.dumps(out, indent=1))
    print(json.dumps(out))


if __name__ == "__main__":
    main()
