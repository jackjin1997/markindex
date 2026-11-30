"""Dense search service for the agent baseline over flat chunks (flat_server.ts --dense <url>).

    .venv/bin/python -I dense_sidecar.py --port 8765        # loads runs/baseline/emb-<model>.npy and the encoder

It answers GET /search?q=<text>&k=<n>[&doc_path=<path>][&folder=<name>] with the ids of the k chunks whose
embeddings are closest to the query, best first: {"ids": [...], "scores": [...]}. The embeddings, the encoder and the
query prompt are those of baseline_retrieve.py, so an agent that searches through this service uses the same dense
retriever as the single-shot baseline. GET /health returns {"chunks": n} once everything is loaded.

One process serves every question of a run: flat_server.ts is started once per question and only forwards queries.
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import numpy as np

HERE = Path(__file__).resolve().parent
OUT = HERE / "runs" / "baseline"
DEFAULT_MODEL = "BAAI/bge-base-en-v1.5"
QUERY_PROMPT = "Represent this sentence for searching relevant passages: "


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--model", default=DEFAULT_MODEL)
    p.add_argument("--model-dir", default=str(OUT / "models" / DEFAULT_MODEL.split("/")[-1]))
    p.add_argument("--db", default=str(OUT / "chunks.db"))
    p.add_argument("--emb", default=None)
    a = p.parse_args()

    from sentence_transformers import SentenceTransformer

    emb = np.load(a.emb or OUT / f"emb-{a.model.split('/')[-1]}.npy").astype(np.float32)
    db = sqlite3.connect(f"file:{a.db}?mode=ro", uri=True)
    meta = db.execute("select id, doc_path from chunks order by id").fetchall()
    db.close()
    if len(meta) != emb.shape[0]:
        raise SystemExit(f"{len(meta)} chunks but {emb.shape[0]} embeddings: rebuild with baseline_retrieve.py embed")
    ids = np.array([m[0] for m in meta], dtype=np.int64)
    paths = np.array([m[1] for m in meta])
    folders = np.array([m[1].split("/", 1)[0] for m in meta])
    # A single short query is fast on the CPU, and the GPU may be busy with something else.
    model = SentenceTransformer(a.model_dir if Path(a.model_dir).exists() else a.model, device="cpu")
    lock = threading.Lock()

    def search(q: str, k: int, doc_path: str | None, folder: str | None) -> dict:
        with lock:
            qv = model.encode([QUERY_PROMPT + q], normalize_embeddings=True, show_progress_bar=False)[0]
        scores = emb @ qv
        if doc_path:
            mask = paths == doc_path
        elif folder:
            mask = folders == folder.strip("/")
        else:
            mask = None
        if mask is not None:
            if not mask.any():
                return {"ids": [], "scores": []}
            scores = np.where(mask, scores, -np.inf)
            k = min(k, int(mask.sum()))
        top = np.argpartition(-scores, min(k, len(scores) - 1))[:k]
        top = top[np.argsort(-scores[top])]
        return {"ids": [int(ids[i]) for i in top], "scores": [round(float(scores[i]), 4) for i in top]}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: object) -> None:  # quiet
            pass

        def do_GET(self) -> None:  # noqa: N802
            u = urlparse(self.path)
            qs = parse_qs(u.query)
            if u.path == "/health":
                body, code = {"chunks": int(emb.shape[0])}, 200
            elif u.path == "/search" and qs.get("q", [""])[0].strip():
                k = max(1, min(50, int(qs.get("k", ["10"])[0])))
                body, code = search(qs["q"][0], k, qs.get("doc_path", [None])[0], qs.get("folder", [None])[0]), 200
            else:
                body, code = {"error": "use /search?q=...&k=... or /health"}, 400
            data = json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    server = ThreadingHTTPServer(("127.0.0.1", a.port), Handler)
    print(f"dense sidecar ready on http://127.0.0.1:{a.port} ({emb.shape[0]} chunks, {a.model})", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
