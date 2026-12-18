from pathlib import Path
import json
import os
import re
import time
from typing import Optional

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from rank_bm25 import BM25Okapi
from sentence_transformers import CrossEncoder
from langchain_core.documents import Document
from langchain_text_splitters import (
    RecursiveCharacterTextSplitter,
    MarkdownHeaderTextSplitter,
)
from langchain_huggingface import HuggingFaceEmbeddings
from langchain_community.vectorstores import FAISS

from evolve_rag import FallbackLLM

load_dotenv()

BASE_DIR = Path(__file__).parent
DATA_DIR = BASE_DIR / "data"
EVAL_FILE = BASE_DIR / "eval" / "eval_set.json"
FRONTEND_FILE = BASE_DIR / "frontend" / "index.html"

app = FastAPI(title="Hackdays RAG Studio API")
app.mount("/static", StaticFiles(directory=BASE_DIR / "frontend"), name="static")

BENCHMARKS = [
    {"version": "v1", "label": "V1 Naive FAISS", "chunks": 14, "hit_rate": 88.9, "mrr": 0.722, "faithfulness": None, "note": "Dense FAISS only; missed q9"},
    {"version": "v2", "label": "V2 BM25 + RRF", "chunks": 14, "hit_rate": 100.0, "mrr": 0.778, "faithfulness": None, "note": "Hybrid RRF fixed q9 miss"},
    {"version": "v3", "label": "V3 Pre-Filter", "chunks": 14, "hit_rate": 100.0, "mrr": 0.889, "faithfulness": None, "note": "Category/year filter fixed q5 & q6"},
    {"version": "v4", "label": "V4 Structure", "chunks": 9, "hit_rate": 100.0, "mrr": 0.889, "faithfulness": None, "note": "Header splitting fixed q1 (9 clean chunks)"},
    {"version": "v5", "label": "V5 Reranker", "chunks": 9, "hit_rate": 100.0, "mrr": 0.944, "faithfulness": None, "note": "Local CrossEncoder pushed 8/9 to Rank 1"},
    {"version": "v6", "label": "V6 LLM + Judge", "chunks": 9, "hit_rate": 100.0, "mrr": 0.944, "faithfulness": 100.0, "note": "End-to-end LLM + Pydantic Judge (9/9)"},
    {"version": "v7", "label": "V7 Production", "chunks": 9, "hit_rate": 88.9, "mrr": 0.889, "faithfulness": 88.9, "note": "2-layer refusal (-11.0 cutoff + LLM guardrail)"},
]

def tokenize(text: str) -> list[str]:
    return re.findall(r"[a-z0-9-]+", text.lower())

def infer_metadata(filename: str) -> dict:
    name = filename.lower()
    year = 2025 if "2025" in name else 2026
    if "hr" in name:
        category = "hr"
    elif "error" in name:
        category = "tech"
    else:
        category = "billing"
    return {"source": filename, "category": category, "year": year}

def matches_filters(doc: Document, filters: dict) -> bool:
    return all(doc.metadata.get(k) == v for k, v in filters.items())

class EngineState:
    def __init__(self):
        self.ready = False
        self.embeddings = None
        self.reranker = None
        self.naive_chunks: list[Document] = []
        self.naive_faiss = None
        self.naive_bm25 = None
        self.struct_chunks: list[Document] = []
        self.struct_faiss = None
        self.struct_bm25 = None
        self.llm: FallbackLLM | None = None

    def initialize(self):
        if self.ready:
            return
        md_files = sorted(DATA_DIR.rglob("*.md"))
        raw_docs = []
        for f in md_files:
            meta = infer_metadata(f.name)
            raw_docs.append(Document(page_content=f.read_text(encoding="utf-8"), metadata=meta))

        naive_splitter = RecursiveCharacterTextSplitter(chunk_size=250, chunk_overlap=100)
        self.naive_chunks = naive_splitter.split_documents(raw_docs)

        header_splitter = MarkdownHeaderTextSplitter(
            headers_to_split_on=[("#", "doc_title"), ("##", "section")],
            strip_headers=False,
        )
        self.struct_chunks = []
        for f in md_files:
            meta = infer_metadata(f.name)
            sec_chunks = header_splitter.split_text(f.read_text(encoding="utf-8"))
            for c in sec_chunks:
                c.metadata.update(meta)
                self.struct_chunks.append(c)

        self.embeddings = HuggingFaceEmbeddings(
            model_name="sentence-transformers/all-MiniLM-L6-v2",
            model_kwargs={"device": "cpu"},
            encode_kwargs={"normalize_embeddings": True},
        )
        self.naive_faiss = FAISS.from_documents(self.naive_chunks, self.embeddings)
        self.naive_bm25 = BM25Okapi([tokenize(c.page_content) for c in self.naive_chunks], k1=1.5, b=0.75)

        self.struct_faiss = FAISS.from_documents(self.struct_chunks, self.embeddings)
        self.struct_bm25 = BM25Okapi([tokenize(c.page_content) for c in self.struct_chunks], k1=1.5, b=0.75)

        self.reranker = CrossEncoder("cross-encoder/ms-marco-MiniLM-L-6-v2")
        self.llm = FallbackLLM()
        self.ready = True

engine = EngineState()

@app.on_event("startup")
def on_startup():
    engine.initialize()

class QueryRequest(BaseModel):
    question: str
    version: str = "v6"
    category: Optional[str] = "all"
    year: Optional[str] = "all"
    k: int = 2
    use_llm: bool = True

@app.get("/")
def serve_home():
    if FRONTEND_FILE.exists():
        return FileResponse(FRONTEND_FILE)
    return {"status": "ok", "message": "Hackdays RAG Studio API is running. Use /api/benchmark and /api/query endpoints."}

@app.get("/api/benchmark")
def get_benchmark():
    eval_items = json.loads(EVAL_FILE.read_text(encoding="utf-8")) if EVAL_FILE.exists() else []
    return {
        "benchmarks": BENCHMARKS,
        "eval_questions": eval_items,
        "llm_available": bool(engine.llm and engine.llm.available),
        "llm_providers": [name for name, _, _ in engine.llm.providers] if engine.llm else [],
    }

@app.post("/api/query")
def run_query(req: QueryRequest):
    engine.initialize()
    t_total_start = time.perf_counter()
    version = req.version.lower()
    k = max(1, min(req.k, 5))

    filters = {}
    if version in ("v3", "v4", "v5", "v6", "v7"):
        if req.category and req.category != "all":
            filters["category"] = req.category
        if req.year and req.year != "all":
            filters["year"] = int(req.year)

    use_struct = version in ("v4", "v5", "v6", "v7")
    chunks_pool = engine.struct_chunks if use_struct else engine.naive_chunks
    faiss_index = engine.struct_faiss if use_struct else engine.naive_faiss
    bm25_index = engine.struct_bm25 if use_struct else engine.naive_bm25

    pipeline_steps = []

    t0 = time.perf_counter()
    active_filter = version in ("v3", "v4", "v5", "v6", "v7") and bool(filters)
    matched_count = sum(1 for c in chunks_pool if matches_filters(c, filters)) if active_filter else len(chunks_pool)
    pipeline_steps.append({
        "id": "filter",
        "name": "Metadata Pre-Filter",
        "active": version in ("v3", "v4", "v5", "v6", "v7"),
        "detail": f"{matched_count}/{len(chunks_pool)} chunks" + (f" ({filters})" if active_filter else " (unfiltered)"),
        "ms": round((time.perf_counter() - t0) * 1000, 1),
    })

    t0 = time.perf_counter()
    fetch_k = k if version == "v1" else 6
    faiss_docs = faiss_index.similarity_search(
        query=req.question,
        k=fetch_k,
        filter=filters if active_filter else None,
    )
    pipeline_steps.append({
        "id": "faiss",
        "name": "FAISS Vector Search",
        "active": True,
        "detail": f"Top {len(faiss_docs)} semantic hits",
        "ms": round((time.perf_counter() - t0) * 1000, 1),
    })

    t0 = time.perf_counter()
    bm25_docs = []
    if version != "v1":
        bm25_scores = bm25_index.get_scores(tokenize(req.question))
        valid_idx = [
            i for i, c in enumerate(chunks_pool)
            if (not active_filter or matches_filters(c, filters))
            and (bm25_scores[i] > 0 if version != "v2" else True)
        ]
        top_idx = sorted(valid_idx, key=lambda i: bm25_scores[i], reverse=True)[:fetch_k]
        bm25_docs = [chunks_pool[i] for i in top_idx]
    pipeline_steps.append({
        "id": "bm25",
        "name": "BM25 Lexical Search",
        "active": version != "v1",
        "detail": f"Top {len(bm25_docs)} keyword hits" if version != "v1" else "Disabled in V1",
        "ms": round((time.perf_counter() - t0) * 1000, 1),
    })

    t0 = time.perf_counter()
    if version == "v1":
        fused_docs = faiss_docs[:k]
        scores_map = {}
    else:
        rrf_scores = {}
        doc_lookup = {}
        for rank, doc in enumerate(faiss_docs):
            key = (doc.metadata["source"], doc.page_content)
            rrf_scores[key] = rrf_scores.get(key, 0.0) + 1.0 / (60 + rank + 1)
            doc_lookup[key] = doc
        for rank, doc in enumerate(bm25_docs):
            key = (doc.metadata["source"], doc.page_content)
            rrf_scores[key] = rrf_scores.get(key, 0.0) + 1.0 / (60 + rank + 1)
            doc_lookup[key] = doc
        ranked_keys = sorted(rrf_scores.keys(), key=lambda x: rrf_scores[x], reverse=True)
        limit = 6 if version in ("v5", "v6", "v7") else k
        fused_docs = [doc_lookup[key] for key in ranked_keys[:limit]]
        scores_map = {key: round(rrf_scores[key], 4) for key in ranked_keys[:limit]}
    pipeline_steps.append({
        "id": "rrf",
        "name": "RRF Fusion",
        "active": version != "v1",
        "detail": f"Merged {len(fused_docs)} candidates" if version != "v1" else "Skipped in V1",
        "ms": round((time.perf_counter() - t0) * 1000, 1),
    })

    t0 = time.perf_counter()
    final_docs = fused_docs[:k]
    final_scores = []
    if version in ("v5", "v6", "v7") and fused_docs:
        pairs = [(req.question, doc.page_content) for doc in fused_docs]
        ce_scores = engine.reranker.predict(pairs)
        ranked = sorted(zip(ce_scores, fused_docs), key=lambda x: x[0], reverse=True)
        if version == "v7":
            ranked = [(s, d) for s, d in ranked if s >= -11.0]
        ranked = ranked[:k]
        final_docs = [doc for _, doc in ranked]
        final_scores = [round(float(s), 3) for s, _ in ranked]
    else:
        for doc in final_docs:
            key = (doc.metadata["source"], doc.page_content)
            final_scores.append(scores_map.get(key, None))
    pipeline_steps.append({
        "id": "rerank",
        "name": "Cross-Encoder Rerank",
        "active": version in ("v5", "v6", "v7"),
        "detail": (
            f"Reranked {len(fused_docs)} -> Top {len(final_docs)}" + (" (cutoff -11.0)" if version == "v7" else "")
            if version in ("v5", "v6", "v7")
            else "Disabled before V5"
        ),
        "ms": round((time.perf_counter() - t0) * 1000, 1),
    })

    t0 = time.perf_counter()
    answer = None
    grade = None
    llm_provider = None
    llm_active = version in ("v6", "v7") and req.use_llm
    if llm_active:
        if version == "v7" and not final_docs:
            answer = "I don't have enough relevant information in the indexed documents to answer that."
        elif not engine.llm or not engine.llm.available:
            answer = "Set GOOGLE_API_KEY (or GEMINI_API_KEY) / GROQ_API_KEY in .env - showing retrieved chunks only."
        else:
            context = "\n\n".join(d.page_content for d in final_docs)
            ans_prompt = (
                "Answer the question using ONLY the context below.\n"
                "If the answer is not in the context, say \"I don't know.\"\n\n"
                f"Context:\n{context}\n\nQuestion: {req.question}\nAnswer:"
            )
            answer, llm_provider = engine.llm.generate(ans_prompt)
            judge_prompt = (
                "You are a strict exam grader. Grade the Student's Answer using ONLY the Context.\n"
                "- faithfulness = 1 ONLY if every claim comes strictly from Context, else 0.\n"
                "- relevancy = 1 ONLY if it directly answers the Question, else 0.\n\n"
                f"Question: {req.question}\nContext:\n{context}\n\nStudent's Answer: {answer}"
            )
            g, judge_provider = engine.llm.grade(judge_prompt)
            if judge_provider != llm_provider:
                llm_provider = f"{llm_provider}->{judge_provider}"
            grade = {"faithfulness": g.faithfulness, "relevancy": g.relevancy, "reason": g.reason}
    pipeline_steps.append({
        "id": "llm",
        "name": "LLM + Judge",
        "active": llm_active and bool(engine.llm and engine.llm.available),
        "detail": (
            f"Generated + graded ({llm_provider})"
            if llm_provider
            else ("Add GOOGLE_API_KEY or GROQ_API_KEY" if llm_active else "Retrieval-only mode")
        ),
        "ms": round((time.perf_counter() - t0) * 1000, 1),
    })

    total_ms = round((time.perf_counter() - t_total_start) * 1000, 1)

    return {
        "version": version,
        "question": req.question,
        "total_ms": total_ms,
        "pipeline_steps": pipeline_steps,
        "chunks": [
            {
                "rank": idx + 1,
                "source": doc.metadata.get("source", "unknown"),
                "category": doc.metadata.get("category", "general"),
                "year": doc.metadata.get("year", ""),
                "section": doc.metadata.get("section", ""),
                "score": final_scores[idx] if idx < len(final_scores) else None,
                "score_type": "CrossEncoder" if version in ("v5", "v6", "v7") else ("RRF" if version != "v1" else "FAISS"),
                "content": doc.page_content,
            }
            for idx, doc in enumerate(final_docs)
        ],
        "answer": answer,
        "grade": grade,
        "llm_provider": llm_provider,
    }
