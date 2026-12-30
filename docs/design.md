# Design

Anneal is built around one idea: learning sticks when you must retrieve and explain, not when you re-read. Decks are plain
data, the scheduler is open, and checking an answer costs as little as possible.

## How a deck is made

1. **Source to concepts.** A Wikipedia page is parsed into sections and links; documents (PDF, Word, ...) are read into
   sections and cut by their own headings. Each concept carries the text it came from.
2. **Cards.** Wikipedia pages also give deterministic cloze and formula cards. A model writes understanding cards (why,
   how, compare, predict) with rubric key points, one call per concept; deterministic gates reject cards that leak their
   answer, are not grounded in the text, or have key points that cannot stand alone.
3. **Review.** Cards written by a model wait as *pending* until a person approves, edits or rejects each one.
4. **Publish.** The approved cards become three files (`meta.json`, `deck.jsonl`, `graph.json`) with a content hash. CI
   validates them again and builds `index.json`.

## How an answer is checked (cheapest first)

1. String match: exact, numeric, LaTeX, and typo-tolerant for short answers. Free.
2. Rubric scorer for explanations: each key point is scored against the answer (local models, or a word-overlap baseline).
   Thresholds come from calibration on answers *you* labeled, and the scorer may only confirm an answer, never reject one.
3. LLM judge, only for what is still unsettled, with the learner's answer passed as quoted data.
4. Self-rating, always available. You can overrule any automatic result.

## Rules enforced in code

- Content (`Deck`, `Card`) never holds scheduling data. Scheduling state (`CardState`) is private and keyed by stable card id.
- Grading stops at the first confident tier. A judge failure falls back to self-rating, never blocks a review.
- Prerequisite gating applies to introducing new cards only. Due reviews are never gated.
- Prerequisites on namespaced ids (`wiki:Energy`) may point outside the deck and are not enforced until cross-deck graphs exist.
- License checks run only when publishing to the storage repo (`publishIssues`). Local decks may come from any source.
- Formula cards (`format: "latex"`) are graded case-sensitively on normalized LaTeX; anything not an exact match goes to self-rating.

## Packages

| Package | What it does |
| --- | --- |
| `@anneal/core` | Deck schema, FSRS scheduling, grading tiers, concept-graph study queue, deck files and hashes, quality checks, registry client |
| `@anneal/wiki` | Wikipedia pages to sections, cloze and formula cards, concepts and prerequisites |
| `@anneal/ingest` | PDF, Word, OpenDocument, PowerPoint, EPUB, HTML, RTF, Markdown (with Obsidian syntax) and text to sections; several documents to one deck skeleton |
| `@anneal/llm` | Model clients (OpenAI-compatible and Anthropic), card writing and gates, the answer judge, prerequisite inference |
| `@anneal/scorer` | Rubric scorers (local models, word overlap) and the calibration harness |
| `@anneal/workbench` | Everything the desktop app does, without Electron: library, drafts, publishing, generation, scoring, calibration, graph, Obsidian |
| `@anneal/ui` | The graph components (network and layered) |
| `@anneal/store` | Learner storage (memory, IndexedDB, JSON file) with backups. Not used by an app yet |
| `@anneal/cli` | The `anneal` command |

Apps: `apps/desktop` is the Anneal Workbench (Electron + React).
