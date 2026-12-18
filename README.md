# Hackdays — Resilient Hybrid RAG Engine

**Hackdays** is a hackathon-ready, evaluation-driven Retrieval-Augmented Generation (RAG) system built for high retrieval precision, grounded generation, and resilient multi-provider LLM execution.

Instead of relying on a single LLM API or naive vector search, it combines **metadata pre-filtering**, **dense FAISS + hyphen-preserving BM25 hybrid retrieval**, **Reciprocal Rank Fusion (RRF)**, **local Cross-Encoder re-ranking**, **dual-layer hallucination defense**, **automatic Google Gemini -> Groq API failover**, and an interactive **FastAPI Studio UI**.

---

## Key Capabilities

- **2-API Automatic Failover (`FallbackLLM`):** Routes answer generation and Pydantic LLM-as-a-Judge grading to **Google Gemini (`gemini-3.5-flash`)** first. If the Google API fails (missing/invalid key, quota `429`, timeout, or server error), execution automatically jumps to **Groq (`openai/gpt-oss-120b`)** with zero crash.
- **Single-File Core Pipeline ([evolve_rag.py](evolve_rag.py)):** Clean, self-contained hybrid RAG engine, CLI runner, and automated evaluation suite.
- **Structure-Aware Ingestion:** Supports `.md`, `.txt`, and `.pdf` documents, infers `source`, `category`, and `year` metadata automatically, and preserves Markdown headings (`MarkdownHeaderTextSplitter`) with recursive chunking fallback.
- **Hybrid Search + Reranking:** Combines `all-MiniLM-L6-v2` (FAISS) and `BM25Okapi` (`[a-z0-9-]+` tokenizer keeping codes like `ERR-504-GW` intact), excludes zero-score lexical hits, fuses candidates with RRF (`1 / (60 + rank)`), and re-ranks locally with `ms-marco-MiniLM-L-6-v2`.
- **Two-Layer Hallucination Guardrail:** Blocks irrelevant out-of-scope queries via Cross-Encoder score cutoff (`-11.0`) before spending LLM tokens, and enforces strict context-only answering (`"I don't know."`) with sliding-window rate limiting and structured `ExamGrade` judging.
- **Interactive Studio UI ([app.py](app.py) + `frontend/`):** Live pipeline visualizer, side-by-side baseline vs. production comparison, and real-time latency telemetry on `localhost:8000`.

---

## Architecture

```mermaid
flowchart LR
    Q["User Query + Metadata Filters"] --> PF["Metadata Pre-Filter"]
    PF --> F["FAISS Dense (all-MiniLM-L6-v2)"]
    PF --> B["BM25 Lexical (score > 0)"]
    F --> RRF["RRF Fusion (Top 6)"]
    B --> RRF
    RRF --> CE["Cross-Encoder Reranker (ms-marco-MiniLM-L-6-v2)"]
    CE --> CUT["Relevance Cutoff (-11.0)"]
    CUT --> G1["Primary LLM: Google Gemini (gemini-3.5-flash)"]
    G1 -- "on error / quota / timeout" --> G2["Fallback LLM: Groq (openai/gpt-oss-120b)"]
    G1 --> J["Pydantic Judge (Faithfulness & Relevancy)"]
    G2 --> J
```

---

## Benchmark Summary

Evaluated against the 9-question golden dataset in [`eval/eval_set.json`](eval/eval_set.json) (`k=2`):

| Mode | Hit Rate | MRR | Faithfulness | Answer Relevancy | Notes |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **Default Cutoff (`-11.0`)** | 8/9 (88.9%) | 0.889 | 8/9 (88.9%) | 8/9 (88.9%) | Blocks out-of-scope traps pre-LLM; trades heavy-paraphrase recall (`q9`) |
| **No Cutoff (`--no-cutoff`)** | 9/9 (100.0%) | 0.944 | — | — | Peak retrieval across all 9 queries (8/9 at Rank 1) |

---

## Quickstart

### 1. Install Dependencies (`uv`)

```bash
git clone https://github.com/19anveshh/Hackdays.git
cd Hackdays
uv sync
```

### 2. Configure API Keys

Copy `.env.example` to `.env` (or export environment variables):

```env
# Primary provider
GOOGLE_API_KEY=your_google_api_key_here
# GEMINI_API_KEY=your_gemini_api_key_here

# Automatic fallback provider
GROQ_API_KEY=your_groq_api_key_here
```

> **Failover behavior:** Every generation and judge call tries Google Gemini first (`retries=1` for fast failover) and automatically falls back to Groq if Google raises an error or returns an empty response. If neither key is set, the pipeline runs in retrieval-only mode.

### 3. Run the CLI Pipeline & Evaluation Suite

```bash
# Run full benchmark + out-of-scope trap checks
uv run python evolve_rag.py

# Ask a single question with optional metadata filters
uv run python evolve_rag.py --ask "How many paid sick days did employees get in 2025?" --category hr --year 2025

# Run retrieval-only evaluation with score cutoff disabled
uv run python evolve_rag.py --no-cutoff --no-llm
```

### 4. Launch the Interactive Studio Web App

```bash
uv run uvicorn app:app --reload
```

Open `http://localhost:8000` in your browser.

---

## Repository Structure

```text
Hackdays/
├── evolve_rag.py        # Unified Hybrid RAG pipeline, Google->Groq failover, CLI & evals
├── app.py               # FastAPI Studio backend serving /api/benchmark & /api/query
├── create_data.py       # Script to regenerate the sample NovaTech markdown corpus
├── data/                # Multi-document markdown corpus (HR 2025/2026, error codes, pricing)
├── eval/eval_set.json   # 9-question golden evaluation dataset
├── frontend/            # Studio HTML/CSS/JS visualizer
├── assets/              # Demo screenshots
├── pyproject.toml       # Project metadata & dependencies (uv)
└── .env.example         # Primary (Google) + fallback (Groq) key template
```
