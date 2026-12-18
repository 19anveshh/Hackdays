"""Hybrid RAG pipeline (FAISS + BM25 + RRF + Cross-Encoder) with Google -> Groq LLM failover."""

from __future__ import annotations

import argparse
from collections import defaultdict, deque
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import sys
import time
from typing import Any, Callable, Iterable

from dotenv import load_dotenv
from langchain_community.vectorstores import FAISS
from langchain_core.documents import Document
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_groq import ChatGroq
from langchain_huggingface import HuggingFaceEmbeddings
from langchain_text_splitters import MarkdownHeaderTextSplitter, RecursiveCharacterTextSplitter
from pydantic import BaseModel, Field
from rank_bm25 import BM25Okapi
from sentence_transformers import CrossEncoder

BASE_DIR = Path(__file__).parent
SUPPORTED_EXTS = {".md", ".txt", ".pdf"}
TOKEN_RE = re.compile(r"[a-z0-9-]+")
YEAR_RE = re.compile(r"\b(20\d{2})\b")

CATEGORY_KEYWORDS: dict[str, tuple[str, ...]] = {
    "hr": ("hr", "leave", "vacation", "sick days", "stipend", "remote work"),
    "tech": ("error", "err-", "timeout", "gateway", "database", "auth", "troubleshoot"),
    "billing": ("pricing", "billing", "refund", "subscription", "plan", "discount"),
}


class ExamGrade(BaseModel):
    """Structured faithfulness and relevancy score returned by the judge LLM."""

    faithfulness: int = Field(description="1 if every claim is supported by context, else 0")
    relevancy: int = Field(description="1 if the answer directly answers the question, else 0")
    reason: str = Field(description="Short justification for the scores")


@dataclass
class RAGResponse:
    """Result returned by a single end-to-end query."""

    answer: str | None
    docs: list[tuple[float, Document]]
    refused: bool
    grade: ExamGrade | None
    retrieval_ms: float
    provider: str | None = None


def _extract_text(content: Any) -> str:
    if isinstance(content, list):
        parts = [item.get("text", "") if isinstance(item, dict) else str(item) for item in content]
        return "\n".join(p for p in parts if p).strip()
    return str(content or "").strip()


class FallbackLLM:
    """Primary/secondary LLM router: tries Google Gemini first, then falls back to Groq."""

    def __init__(
        self,
        google_model: str = "gemini-3.5-flash",
        groq_model: str = "openai/gpt-oss-120b",
    ):
        self.providers: list[tuple[str, Any, Any]] = []

        if os.getenv("GOOGLE_API_KEY") or os.getenv("GEMINI_API_KEY"):
            try:
                gemini = ChatGoogleGenerativeAI(model=google_model, retries=1)
                self.providers.append(("google", gemini, gemini.with_structured_output(ExamGrade)))
            except Exception as exc:
                print(f"[LLM init] google unavailable ({exc}); will use fallback if configured.", file=sys.stderr)

        if os.getenv("GROQ_API_KEY"):
            try:
                groq = ChatGroq(model=groq_model, temperature=0, max_retries=1)
                self.providers.append(("groq", groq, groq.with_structured_output(ExamGrade)))
            except Exception as exc:
                print(f"[LLM init] groq unavailable ({exc}).", file=sys.stderr)

    @property
    def available(self) -> bool:
        return bool(self.providers)

    def _call(self, fn: Callable[[Any, Any], Any], *, structured: bool) -> tuple[Any, str]:
        if not self.providers:
            raise RuntimeError("No LLM configured. Set GOOGLE_API_KEY/GEMINI_API_KEY or GROQ_API_KEY.")

        errors: list[str] = []
        for idx, (name, llm, judge) in enumerate(self.providers):
            try:
                result = fn(llm, judge)
                if result is None or (not structured and not result):
                    raise ValueError(f"{name} returned an empty response")
                return result, name
            except Exception as exc:
                errors.append(f"{name}: {exc}")
                if idx + 1 < len(self.providers):
                    next_name = self.providers[idx + 1][0]
                    print(
                        f"[LLM fallback] {name} failed ({type(exc).__name__}); switching to {next_name}.",
                        file=sys.stderr,
                    )

        raise RuntimeError("All LLM providers failed -> " + " | ".join(errors))

    def generate(self, prompt: str) -> tuple[str, str]:
        """Generate text using Google first, falling back to Groq on error."""
        return self._call(lambda llm, _: _extract_text(llm.invoke(prompt).content), structured=False)

    def grade(self, prompt: str) -> tuple[ExamGrade, str]:
        """Run structured ExamGrade evaluation using Google first, falling back to Groq."""
        return self._call(lambda _, judge: judge.invoke(prompt), structured=True)


def tokenize(text: str) -> list[str]:
    """Keep hyphens intact so identifiers like ERR-504-GW stay single tokens."""
    return TOKEN_RE.findall(text.lower())


def read_text(path: Path) -> str:
    """Read plain text from markdown, text, or PDF files."""
    if path.suffix.lower() == ".pdf":
        from pypdf import PdfReader

        return "\n\n".join(page.extract_text() or "" for page in PdfReader(str(path)).pages)
    return path.read_text(encoding="utf-8")


def infer_metadata(filename: str, text: str) -> dict[str, str | int]:
    """Infer source filename, year, and domain category from filename + opening text."""
    snippet = f"{filename} {text[:400]}".lower()
    years = YEAR_RE.findall(snippet)
    year = int(years[0]) if years else 2026

    category = next(
        (label for label, kws in CATEGORY_KEYWORDS.items() if any(kw in snippet for kw in kws)),
        "general",
    )
    return {"source": filename, "category": category, "year": year}


def matches_filters(doc: Document, filters: dict[str, str | int]) -> bool:
    """Check whether a chunk matches all requested metadata filters."""
    return all(doc.metadata.get(k) == v for k, v in filters.items())


class HybridRAG:
    """Hybrid dense + lexical retriever with Cross-Encoder reranking and LLM judge."""

    def __init__(
        self,
        score_cutoff: float | None = -11.0,
        max_calls_per_min: int = 30,
        rrf_k: int = 60,
        fetch_k: int = 6,
    ):
        self.score_cutoff = score_cutoff
        self.max_calls_per_min = max_calls_per_min
        self.rrf_k = rrf_k
        self.fetch_k = fetch_k
        self._rate_windows: dict[str, deque[float]] = defaultdict(deque)

        self.md_splitter = MarkdownHeaderTextSplitter(
            headers_to_split_on=[("#", "doc_title"), ("##", "section")],
            strip_headers=False,
        )
        self.text_splitter = RecursiveCharacterTextSplitter(chunk_size=400, chunk_overlap=60)
        self.embeddings = HuggingFaceEmbeddings(
            model_name="sentence-transformers/all-MiniLM-L6-v2",
            model_kwargs={"device": "cpu"},
            encode_kwargs={"normalize_embeddings": True},
        )
        self.reranker = CrossEncoder("cross-encoder/ms-marco-MiniLM-L-6-v2")

        self.chunks: list[Document] = []
        self.vector_store: FAISS | None = None
        self.bm25: BM25Okapi | None = None

        self.llm = FallbackLLM()

    def ingest(self, paths: Iterable[Path]) -> int:
        """Load, split, and index supported documents into FAISS and BM25."""
        added: list[Document] = []
        for path in sorted(paths):
            if not path.is_file() or path.suffix.lower() not in SUPPORTED_EXTS:
                continue
            text = read_text(path)
            if not text.strip():
                continue

            meta = infer_metadata(path.name, text)
            pieces = (
                self.md_splitter.split_text(text)
                if path.suffix.lower() == ".md"
                else self.text_splitter.create_documents([text])
            )
            for chunk in pieces:
                chunk.metadata.update(meta)
            added.extend(pieces)

        if not added:
            return 0

        self.chunks.extend(added)
        self.vector_store = FAISS.from_documents(self.chunks, self.embeddings)
        self.bm25 = BM25Okapi([tokenize(c.page_content) for c in self.chunks], k1=1.5, b=0.75)
        return len(added)

    def _fuse_rrf(self, ranked_lists: list[list[Document]], limit: int) -> list[Document]:
        scores: dict[tuple[str, str], float] = {}
        lookup: dict[tuple[str, str], Document] = {}

        for docs in ranked_lists:
            for rank, doc in enumerate(docs):
                key = (str(doc.metadata.get("source", "")), doc.page_content)
                scores[key] = scores.get(key, 0.0) + 1.0 / (self.rrf_k + rank + 1)
                lookup[key] = doc

        top_keys = sorted(scores, key=scores.__getitem__, reverse=True)[:limit]
        return [lookup[k] for k in top_keys]

    def retrieve(
        self,
        question: str,
        filters: dict[str, str | int] | None = None,
        k: int = 2,
    ) -> list[tuple[float, Document]]:
        """Run pre-filtered FAISS + BM25 search, RRF fusion, and Cross-Encoder reranking."""
        if not self.chunks or self.vector_store is None or self.bm25 is None:
            return []

        active_filters = filters or {}
        pool_k = max(self.fetch_k, k)

        # Scan full corpus before filtering so metadata filters don't starve FAISS top-k.
        faiss_fetch_k = max(20, len(self.chunks)) if active_filters else 20
        dense_docs = self.vector_store.similarity_search(
            query=question,
            k=pool_k,
            filter=active_filters or None,
            fetch_k=faiss_fetch_k,
        )

        # Ignore zero-overlap chunks so unrelated docs don't earn free RRF points.
        bm25_scores = self.bm25.get_scores(tokenize(question))
        matched_idx = [
            i
            for i, c in enumerate(self.chunks)
            if bm25_scores[i] > 0 and (not active_filters or matches_filters(c, active_filters))
        ]
        top_idx = sorted(matched_idx, key=lambda i: bm25_scores[i], reverse=True)[:pool_k]
        lexical_docs = [self.chunks[i] for i in top_idx]

        candidates = self._fuse_rrf([dense_docs, lexical_docs], limit=pool_k)
        if not candidates:
            return []

        ce_scores = self.reranker.predict([(question, doc.page_content) for doc in candidates])
        ranked = sorted(zip(ce_scores, candidates), key=lambda x: x[0], reverse=True)
        return [
            (float(score), doc)
            for score, doc in ranked
            if self.score_cutoff is None or float(score) >= self.score_cutoff
        ][:k]

    def _allow_request(self, client_id: str) -> bool:
        now = time.time()
        window = self._rate_windows[client_id]
        while window and now - window[0] > 60.0:
            window.popleft()
        if len(window) >= self.max_calls_per_min:
            return False
        window.append(now)
        return True

    def ask(
        self,
        question: str,
        filters: dict[str, str | int] | None = None,
        client_id: str = "local",
        use_llm: bool = True,
        k: int = 2,
    ) -> RAGResponse:
        """Retrieve relevant context, enforce cutoff/rate limits, generate answer, and grade."""
        t0 = time.perf_counter()
        docs = self.retrieve(question, filters=filters, k=k)
        retrieval_ms = round((time.perf_counter() - t0) * 1000, 1)

        if not docs:
            return RAGResponse(
                answer="I don't have enough relevant information in the indexed documents to answer that.",
                docs=[],
                refused=True,
                grade=None,
                retrieval_ms=retrieval_ms,
            )

        if not use_llm or not self.llm.available:
            return RAGResponse(answer=None, docs=docs, refused=False, grade=None, retrieval_ms=retrieval_ms)

        if not self._allow_request(client_id):
            return RAGResponse(
                answer="Rate limit exceeded. Please wait a minute before sending more queries.",
                docs=docs,
                refused=True,
                grade=None,
                retrieval_ms=retrieval_ms,
            )

        context = "\n\n".join(doc.page_content for _, doc in docs)
        answer_prompt = (
            "Answer the question using ONLY the context below.\n"
            'If the answer is not in the context, say "I don\'t know."\n\n'
            f"Context:\n{context}\n\nQuestion: {question}\nAnswer:"
        )
        answer, gen_provider = self.llm.generate(answer_prompt)

        judge_prompt = (
            "You are a strict exam grader. Grade the Student's Answer using ONLY the Context.\n"
            "- faithfulness = 1 ONLY if every claim comes strictly from the Context, else 0.\n"
            "- relevancy = 1 ONLY if the answer directly answers the Question, else 0.\n\n"
            f"Question: {question}\nContext:\n{context}\n\nStudent's Answer: {answer}"
        )
        grade, judge_provider = self.llm.grade(judge_prompt)
        provider = gen_provider if gen_provider == judge_provider else f"{gen_provider}->{judge_provider}"

        return RAGResponse(
            answer=answer,
            docs=docs,
            refused=False,
            grade=grade,
            retrieval_ms=retrieval_ms,
            provider=provider,
        )


def run_eval(rag: HybridRAG, eval_path: Path, use_llm: bool = True) -> None:
    """Benchmark retrieval Hit Rate / MRR and LLM faithfulness / relevancy on eval_set.json."""
    if not eval_path.exists():
        print(f"Evaluation file not found: {eval_path}")
        return

    items = json.loads(eval_path.read_text(encoding="utf-8"))
    if not items:
        print("Evaluation file is empty.")
        return

    hits = faith = rel = graded = 0
    mrr = total_ms = 0.0

    for item in items:
        res = rag.ask(item["question"], filters=item.get("filters", {}), use_llm=use_llm)
        total_ms += res.retrieval_ms

        hit_rank = next(
            (
                idx + 1
                for idx, (_, doc) in enumerate(res.docs)
                if doc.metadata.get("source") == item["expected_source"]
                and item["expected_keyword"].lower() in doc.page_content.lower()
            ),
            None,
        )
        if hit_rank is not None:
            hits += 1
            mrr += 1.0 / hit_rank

        tag = f"PASS (Rank {hit_rank})" if hit_rank else "FAIL"
        if res.grade:
            graded += 1
            faith += res.grade.faithfulness
            rel += res.grade.relevancy
            via = f" [{res.provider}]" if res.provider else ""
            print(f"[{item['id']}] {tag} | Faith={res.grade.faithfulness} Rel={res.grade.relevancy} | {res.retrieval_ms:.1f}ms{via} -> {res.answer}")
            if res.grade.faithfulness == 0 or res.grade.relevancy == 0:
                print(f"     Judge: {res.grade.reason}")
        else:
            score_info = f"CE={res.docs[0][0]:.3f}" if res.docs else "refused"
            print(f"[{item['id']}] {tag} | {score_info} | {res.retrieval_ms:.1f}ms -> {item['question']}")

    n = len(items)
    print(f"\nHit Rate:              {hits}/{n} ({hits / n * 100:.1f}%)")
    print(f"MRR:                   {mrr / n:.3f}")
    print(f"Avg Retrieval Latency: {total_ms / n:.1f} ms/query")
    if graded:
        print(f"Faithfulness:          {faith}/{n} ({faith / n * 100:.1f}%)")
        print(f"Answer Relevancy:      {rel}/{n} ({rel / n * 100:.1f}%)")


def run_trap_checks(rag: HybridRAG, use_llm: bool = True) -> None:
    """Verify out-of-scope refusal via score cutoff and prompt guardrail."""
    traps = [
        "What is NovaTech's office Wi-Fi password?",
        "Who won the 2024 Cricket World Cup?",
    ]
    print("\nOut-of-scope refusal checks:")
    for q in traps:
        res = rag.ask(q, use_llm=use_llm)
        if res.refused:
            reason = "cutoff" if not res.docs else "rate limit"
            print(f"  Q: {q}\n  Refused ({reason}) | A: {res.answer}")
        elif res.answer is None:
            top = f"{res.docs[0][0]:.3f}" if res.docs else "n/a"
            print(f"  Q: {q}\n  Passed cutoff (top CE={top}) | LLM skipped")
        else:
            print(f"  Q: {q}\n  Passed cutoff -> LLM | A: {res.answer}")


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    load_dotenv(BASE_DIR / ".env")

    parser = argparse.ArgumentParser(description="EvolveRAG hybrid search & evaluation pipeline")
    parser.add_argument("--ask", type=str, help="Query a single question")
    parser.add_argument("--data-dir", type=Path, default=BASE_DIR / "data")
    parser.add_argument("--eval-file", type=Path, default=BASE_DIR / "eval" / "eval_set.json")
    parser.add_argument("--category", choices=["hr", "tech", "billing", "general"])
    parser.add_argument("--year", type=int)
    parser.add_argument("--k", type=int, default=2)
    parser.add_argument("--cutoff", type=float, default=-11.0)
    parser.add_argument("--no-cutoff", action="store_true")
    parser.add_argument("--no-llm", action="store_true")
    args = parser.parse_args()

    rag = HybridRAG(score_cutoff=None if args.no_cutoff else args.cutoff)
    files = (
        [p for p in sorted(args.data_dir.rglob("*")) if p.is_file() and p.suffix.lower() in SUPPORTED_EXTS]
        if args.data_dir.exists()
        else []
    )
    print(f"Indexed {rag.ingest(files)} chunks from {len(files)} files.")

    use_llm = not args.no_llm
    if args.ask:
        filters: dict[str, str | int] = {}
        if args.category:
            filters["category"] = args.category
        if args.year is not None:
            filters["year"] = args.year

        res = rag.ask(args.ask, filters=filters, use_llm=use_llm, k=max(1, args.k))
        print(f"\nQuestion: {args.ask} ({res.retrieval_ms:.1f} ms)")
        for rank, (score, doc) in enumerate(res.docs, 1):
            m = doc.metadata
            print(f"  [{rank}] score={score:.3f} | {m.get('source')} ({m.get('category')}, {m.get('year')})")
            print(f"      {doc.page_content}")
        if not res.docs:
            print("  No chunks passed score cutoff.")
        if res.answer is not None:
            via = f" [{res.provider}]" if res.provider else ""
            print(f"\nAnswer{via}: {res.answer}")
        if res.grade is not None:
            print(f"Judge: faith={res.grade.faithfulness}, rel={res.grade.relevancy} ({res.grade.reason})")
        return

    run_eval(rag, args.eval_file, use_llm=use_llm)
    run_trap_checks(rag, use_llm=use_llm)


if __name__ == "__main__":
    main()
