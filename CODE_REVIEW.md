# Anneal Code Review

## Executive Summary

Anneal is a well-architected monorepo for generating, reviewing, and publishing spaced-repetition study decks from Wikipedia articles. The codebase demonstrates strong engineering practices: clean package boundaries, typed interfaces shared across Electron main/renderer, a clear cascade for answer grading, and a calibration harness for the local scorer.

**Overall quality: High.** The architecture is sound, TypeScript is used strictly, and the separation of deterministic vs. LLM-generated content is well thought out.

---

## Package-by-Package Analysis

### `@anneal/core` — Domain Logic & On-Disk Format
**Strengths:**
- Clean Zod schemas for all domain types (Deck, Card, Concept, Meta)
- Deterministic ID generation (SHA-256 of content) ensures reproducibility
- Topological sort for concept prerequisites with cycle fallback
- Hash-verified deck files (meta.sha256 covers deck.jsonl + graph.json)
- Pure functions, no side effects — highly testable

**Issues:**
- `ids.ts` uses `crypto.subtle` (Web Crypto) which requires a polyfill in Node < 19; consider `@noble/hashes` or Node's built-in `crypto.createHash` for broader compatibility
- `quality.ts` has hardcoded thresholds (e.g., `minWords = 3`, `minSupport = 0.15`) that should be configurable
- No concept graph visualization export (requested feature)

### `@anneal/llm` — LLM Client, Generation, Judging, Caching
**Strengths:**
- Provider-agnostic `ChatClient` interface (OpenAI-compatible, Ollama, custom)
- Structured JSON output via `json_schema` or `response_format: { type: "json_object" }`
- Tiered generation: deterministic cards first, then LLM understanding cards per concept
- LLM Judge (tier 3) with strict rubric adherence
- Request/response caching keyed by prompt hash

**Issues:**
- **No multi-provider adapter system** — only OpenAI-compatible endpoint supported. Request: LLM adapters for Anthropic, Google, local (llama.cpp), etc.
- `client.ts` hardcodes `json_mode` handling; should be per-provider
- No streaming support for long generations
- Cache is in-memory only; no persistence to disk
- `enrich.ts` Wikipedia fetching is hardcoded; no pluggable document sources (PDF, DOCX, etc.)

### `@anneal/scorer` — Tier 2 Scoring & Calibration
**Strengths:**
- Embedding + NLI cascade with lexical fallback
- Comprehensive calibration harness (`calibrate.ts`) with grid search, AUC diagnostics, Wilson confidence bounds
- Threshold selection with constraints (max false-accept, min coverage, etc.)
- `transformers.ts` uses `@xenova/transformers` for local ONNX models

**Issues:**
- Model downloads happen at runtime on first use; no pre-bundle or offline support
- Only one embedder/NLI model pair supported (hardcoded in `transformers.ts`)
- Calibration dataset format is custom; no import from common formats (CSV, JSONL with different schemas)
- No concept graph integration for prerequisite-aware scoring

### `@anneal/workbench` — Application Services
**Strengths:**
- Single `WorkbenchApi` interface shared by Electron main (impl) and renderer (consumer)
- Clear separation: `generate.ts` (pipeline), `drafts.ts` (review state), `publish.ts` (deck repo writes), `scoring.ts` (practice), `library.ts` (published decks), `settings.ts` (encrypted secrets)
- `DraftStore` keeps review decisions across regenerations (matching by card ID)
- Publish preview with diff against existing published deck
- Git status integration for the deck repo

**Issues:**
- **No persistence layer abstraction** — all storage is file-based (JSON/JSONL). Request: pluggable persistence (SQLite, Postgres, IndexedDB for web)
- **No PDF/document pipeline** — only Wikipedia source supported. Request: multi-document input (PDF, DOCX, ODT, PPTX, TXT, MD)
- **No concept graph visualization** — `conceptTree` exists but no graph export (GraphViz, Mermaid, Cytoscape, D3)
- **No web UI** — Electron desktop only. Request: web version
- Single job at a time (`startGeneration`); no queue
- `settings.ts` encrypts secrets with OS keychain but no fallback for headless/CI

### `apps/desktop` — Electron + React UI
**Strengths:**
- Clean component structure: Generate, Drafts, ReviewScreen, Library, Practice, Settings
- IPC bridge typed via `WorkbenchApi` — renderer calls feel like local functions
- Real-time job progress via `JobEvent` stream
- Card table with filtering, inline editing, review actions
- Practice panel with tiered scoring display

**Issues:**
- No drag-and-drop for document upload
- No concept graph view
- No multi-document deck generation UI
- Settings UI doesn't expose LLM provider selection (only baseUrl/model)
- No dark/light theme toggle (uses CSS variables but only one theme)

### `packages/cli` — Command Line Interface
**Strengths:**
- Commands for generate, decks, calibrate
- Calibration CLI runs full sweep and writes `thresholds.json`

**Issues:**
- No command for document ingestion (PDF → deck)
- No concept graph export command
- No web server command

### `packages/wiki` — Wikipedia Fetcher
**Strengths:**
- Fetches page + revision, extracts sections, cleans markup
- Respects `maxConcepts` limit

**Issues:**
- Single source; no abstraction for other document types

---

## Critical Gaps vs. Requested Features

| Requested Feature | Current Status | Gap |
|-------------------|----------------|-----|
| **LLM Adapters** (Anthropic, Google, local, etc.) | OpenAI-compatible only | Need provider abstraction + adapters |
| **Persistence Layer** | File-based only | Need repository pattern + SQLite/Postgres/IndexedDB |
| **PDF Pipeline** | Wikipedia only | Need document ingestion → text extraction → concept extraction → deck generation |
| **Multi-document Decks** | Single Wikipedia page | Need merge strategy for concepts/cards across sources |
| **Concept Graph** | `conceptTree` exists (data only) | Need visualization export (Mermaid, GraphViz, Cytoscape, D3) + UI view |
| **Web UI** | Electron only | Need Vite/React web build + API server (or WASM) |
| **Calibration & Labeling** | CLI only | Need UI for labeling, active learning, dataset management |

---

## Code Quality Observations

### Strengths
1. **Strict TypeScript** — `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, strict null checks
2. **Zod for runtime validation** — all external data (files, IPC, API) validated at boundaries
3. **Pure domain logic** — `@anneal/core` has zero dependencies on Node/Electron
4. **Typed IPC** — `API_METHODS` const ensures renderer/main stay in sync
5. **Atomic writes** — `.tmp` + `rename` pattern everywhere
6. **Error handling** — custom error classes (`PublishBlockedError`), user-facing messages separated from internal errors
6. **Calibration rigor** — statistical approach with confidence bounds, not just point estimates

### Weaknesses
1. **No integration tests** — only unit tests visible; no end-to-end test of generate → review → publish → practice
2. **No API versioning** — `WorkbenchApi` changes break renderer/main sync
3. **Hardcoded model IDs** in `transformers.ts` — no config for alternative models
4. **No observability** — no logging, metrics, or tracing
5. **Single-threaded generation** — no concurrency for multi-concept LLM calls
6. **No migration system** for deck format changes (schema version exists but no migration code)

---

## Recommended Architecture Changes

### 1. LLM Provider Abstraction
```
packages/llm/src/providers/
  ├── index.ts           # Provider registry, factory
  ├── types.ts           # Provider interface (extends ChatClient)
  ├── openai.ts          # OpenAI / OpenAI-compatible
  ├── anthropic.ts       # Anthropic Messages API
  ├── google.ts          # Google Gemini API
  ├── ollama.ts          # Ollama local
  └── llama-cpp.ts       # llama.cpp server
```

### 2. Document Ingestion Pipeline
```
packages/ingest/
  ├── src/
  │   ├── index.ts       # IngestPipeline, DocumentSource
  │   ├── types.ts       # Document, ExtractedContent, Chunk
  │   ├── pdf.ts         # pdf-parse / pdfjs-dist
  │   ├── docx.ts        # mammoth
  │   ├── odt.ts         # odt-to-txt or custom
  │   ├── pptx.ts        # pptx-text-extract
  │   ├── txt.ts         # plain text / markdown
  │   ├── chunker.ts     # semantic chunking (by heading, size)
  │   ├── conceptExtractor.ts  # LLM-based concept extraction from chunks
  │   └── merger.ts      # merge concepts/cards from multiple sources
```

### 3. Persistence Abstraction
```
packages/persistence/
  ├── src/
  │   ├── index.ts       # Repository interfaces
  │   ├── types.ts       # DeckRepo, DraftRepo, ScoreRepo, SettingsRepo
  │   ├── file.ts        # Current file-based impl
  │   ├── sqlite.ts      # better-sqlite3 impl
  │   ├── postgres.ts    # pg impl
  │   └── indexeddb.ts   # idb impl for web
```

### 4. Concept Graph Visualization
```
packages/graph/
  ├── src/
  │   ├── index.ts       # Graph export functions
  │   ├── mermaid.ts     # Mermaid flowchart
  │   ├── graphviz.ts    # DOT format
  │   ├── cytoscape.ts   # Cytoscape.js JSON
  │   ├── d3.ts          # D3 force-directed data
  │   └── types.ts       # GraphNode, GraphEdge, LayoutOptions
```

### 5. Web UI
```
apps/web/
  ├── src/
  │   ├── main.tsx       # React entry
  │   ├── App.tsx        # Routing (Generate, Library, Drafts, Practice, Settings, Graph)
  │   ├── api/           # Fetch wrapper for WorkbenchApi (REST or tRPC)
  │   └── components/    # Shared with desktop where possible
  └── server/            # Express/Fastify server implementing WorkbenchApi
      ├── index.ts
      ├── routes.ts
      └── auth.ts        # Optional: simple session auth
```

---

## Priority Implementation Plan

### Phase 1: Foundation (Week 1-2)
1. **LLM Provider Abstraction** — refactor `client.ts` → provider registry + adapters
2. **Persistence Layer** — repository interfaces + SQLite implementation
3. **Document Ingestion Core** — types, chunker, PDF/DOCX/TXT extractors

### Phase 2: Pipeline & Graph (Week 3-4)
4. **Multi-document Deck Generation** — merge concepts, deduplicate, cross-source prerequisites
5. **Concept Graph Package** — Mermaid, GraphViz, Cytoscape exports + React component
6. **Calibration UI** — labeling interface, dataset management, active learning suggestions

### Phase 3: Web & Polish (Week 5-6)
7. **Web App** — Vite + React + Express server (shared `WorkbenchApi` via tRPC or REST)
8. **Desktop Polish** — drag-drop upload, graph view, theme toggle, provider selector in Settings
9. **CLI Enhancements** — `ingest`, `graph export`, `web serve` commands

---

## Specific Code Changes Needed

### `packages/llm/src/client.ts`
- Extract `ChatClient` interface to `providers/types.ts`
- Create `ProviderRegistry` class
- Move OpenAI-compatible logic to `providers/openai.ts`
- Add `createProvider(config)` factory

### `packages/workbench/src/settings.ts`
- Add `llm.provider` field to `SettingsView`
- Store provider-specific config (baseUrl, model, apiKey, extraHeaders)
- Update `resolveLlm()` to use provider factory

### `packages/workbench/src/generate.ts`
- Accept `Document[]` instead of single Wikipedia title
- Use `IngestPipeline` to extract chunks + concepts
- Merge concepts across documents (by title similarity + LLM verification)
- Generate cards for merged concept graph

### `packages/core/src/files.ts`
- Add `graph.json` export functions for visualization formats
- Consider adding `conceptGraphVersion` to meta

### `apps/desktop/src/renderer/components/Generate.tsx`
- Add file upload zone (drag-drop + click)
- Show document list with remove buttons
- Add "Extract Concepts" preview step before generation
- Provider selector in generation options

### New: `packages/ingest/src/pdf.ts`
```typescript
// Use pdfjs-dist (webpack-friendly) or pdf-parse (Node only)
// Extract text per page, preserve headings via font size heuristics
```

### New: `packages/graph/src/mermaid.ts`
```typescript
export function toMermaid(deck: Deck, opts?: { direction?: 'TB' | 'LR' }): string
// Nodes: concepts, Edges: prerequisites, Styling: card count, LLM vs deterministic
```

---

## Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| Provider API changes break adapters | Medium | High | Version pins, integration tests per provider |
| PDF extraction loses structure | High | Medium | Chunker uses heading detection; fallback to LLM concept extraction |
| SQLite migration complexity | Low | High | Start with file-based, add SQLite as opt-in; use schema version |
| Web/Electron code divergence | Medium | Medium | Shared components in `packages/ui`; API layer is the contract |
| Calibration data privacy | Low | High | Local-only by default; explicit export for sharing |

---

## Next Steps

1. **Approve this review** — confirm priorities and scope
2. **Create skill files** for each major subsystem (ingest, graph, providers, persistence, web)
3. **Implement Phase 1** — start with LLM provider abstraction (highest leverage)
4. **Add integration tests** for generate → publish → practice flow
5. **Set up CI** for multi-provider, multi-persistence testing

---

*Review completed. Ready to implement upon confirmation.*