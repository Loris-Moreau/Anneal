# Anneal

Understanding-first spaced learning: typed recall, FSRS scheduling, concept-graph unlocking, decks distributed through a Git storage repo [Anneal-Decks](https://github.com/Loris-Moreau/Anneal-Decks).

## Setup (Windows PowerShell)

```
npm install -g pnpm
pnpm install
pnpm test
pnpm typecheck
```

If `pnpm` is not found after installing, open a new terminal. Node 20+ required.

If install ends with `ERR_PNPM_IGNORED_BUILDS` (esbuild), run `pnpm approve-builds`, select esbuild, and commit the config change it writes. CI needs it too, or `pnpm install` exits non-zero.

## Layout

- `packages/core`: framework-free TypeScript. Deck schema, FSRS wrapper, tiered grading, prerequisite-gated queue, deck diff/validation, card quality gates, deck file format.
- `packages/wiki`: deterministic Wikipedia pre-pass. Parsoid HTML to section tree, definition cloze, link-graph cloze, formula cards, prerequisite edges. No LLM.
- `packages/cli`: `pnpm anneal wiki <Page title>` fetches a page and writes a deck folder.
- `packages/scorer`: tier-2 key-point scorer (embedding retrieval + NLI), a no-model lexical baseline, and the calibration harness.
- `calibration/starter.json`: 60 authored answers for smoke-testing. Not real learner data.
- Not built yet: LLM adapters, persistence, PDF pipeline, web UI.

## Generate a deck

```
$env:ANNEAL_USER_AGENT = "Anneal/0.1 (https://github.com/<you>/Anneal; you@example.com)"
pnpm anneal wiki "Kinetic energy" --show --save-html packages/wiki/test/fixtures/kinetic-energy-live.html
```

Writes `decks/wiki-kinetic-energy/{meta.json,deck.jsonl,graph.json,report.json}`. `report.json` lists rejected sentences and why; use it to tune heuristics. `--html file --revision N` builds from a saved page without network.

## Publish decks (storage repo)

[Anneal-Decks](https://github.com/Loris-Moreau/Anneal-Decks) is a separate repo (scaffold shipped alongside this one). Its CI runs this repo's validator.

```
pnpm anneal validate decks                      # same checks CI runs
pnpm anneal publish decks/wiki-kinetic-energy --to ..\Anneal-Decks
pnpm anneal index ..\Anneal-Decks\decks --out ..\Anneal-Decks\index.json   # CI does this on merge
```

Clients read `index.json` and decks through jsDelivr pinned to a release tag (`fetchIndex`, `searchIndex`, `fetchDeck`, `resolveLatestTag` in core).

## Calibrate the local scorer

```
pnpm anneal calibrate run --scorer lexical      # baseline, no models
pnpm --filter @anneal/scorer add @huggingface/transformers
pnpm anneal calibrate run                       # local embedding + NLI models
```

Reports per-point and per-component AUC (similarity, entailment), then sweeps tier-2 thresholds for the most answers settled locally within a false-accept and false-reject budget, and writes `thresholds.json`. Tier 2 has two modes. Symmetric mode settles answers as correct, partial, or incorrect. **Confirm-only** mode settles only correct answers and sends everything else to tier 3 or self-rating. Small NLI models give near-zero support to terse correct answers and to missing points alike, so a confident "missing" is unreliable; the sweep tries both modes and the constraints (false-accept, false-reject, misgraded, minimum settled) decide. Apply `thresholds.json` as `GraderConfig.tier2` (it includes `confirmOnly`). Experiment: `--premise qa` prefixes the question to the NLI premise, which may help terse answers. The report prints how many errors a zero-error result could still hide (Wilson upper bound): with 47 wrong answers, 0 false accepts is compatible with a true rate of 7.6%.

An infeasible result exits 0 (it is a finding); add `--strict` to fail scripts. `calibrate sweep --scores calibration/out/scores.json` re-runs the threshold search without models. Add real answers to the dataset (format in `packages/scorer/src/calibrate.ts`) until you have about 200 before trusting the numbers.

## LLM stage: understanding cards with rubrics

`--llm` adds why/how, compare, predict, and derive cards to a deck, each with a reference answer, 2-4 rubric key points (what tier 2 scores against), and an exact source quote. One model call per concept, only for concepts that have a passage.

Configure any OpenAI-compatible provider with environment variables (PowerShell):

```
$env:ANNEAL_LLM_API_KEY = "..."            # not needed for a local server
$env:ANNEAL_LLM_MODEL = "gemini-3.5-flash-lite"   # see "Getting a free Gemini key" below
$env:ANNEAL_LLM_BASE_URL = "..."           # default: Google AI Studio's OpenAI-compatible endpoint
$env:ANNEAL_LLM_RPM = "5"                  # requests per minute, below the provider's limit (default 5)
$env:ANNEAL_LLM_JSON_MODE = "schema"       # schema | object | none (steps down by itself if the provider rejects it)
$env:ANNEAL_LLM_REASONING_EFFORT = "low"   # optional: minimal | low | medium | high, for thinking models
$env:ANNEAL_LLM_TEMPERATURE = "0.2"        # optional; not sent unless set (Google deprecated sampling parameters on newer models)
```

### Getting a free Gemini key

1. Open https://aistudio.google.com/apikey, sign in with a Google account, click **Create API key**. No billing setup is needed for the free tier. Never paste the key anywhere public: revoke it on the same page if you do.
2. Pick a model id. As of 2026-10-14 Google's release notes list `gemini-3.8-flash` (most capable Flash), `gemini-3.6-flash`, `gemini-3.5-flash-lite`, and `gemini-3.1-flash-lite`. Do not use `gemini-2.5-*`: since 2026-09-18 Google limits those to accounts that already used them, so a new key gets 404.
3. Free limits are small and change; check https://aistudio.google.com/rate-limit. Third-party reports from September 2026: about 20 requests/day for `gemini-3.8-flash` and about 500/day for `gemini-3.5-flash-lite`. Use the lite model while tuning, the bigger one for final decks. Results are cached per model, so switching models regenerates.
4. Free-tier prompts may be used to improve Google's products. Fine for public Wikipedia text; do not send private or copyrighted book text on the free tier.

Other providers: set `ANNEAL_LLM_BASE_URL` to their OpenAI-compatible URL (Groq, Mistral, a local Ollama at `http://localhost:11434/v1`). Google's endpoint and bearer-key auth match its OpenAI-compatibility documentation of 2026-10-13; structured output is documented there too, but not yet exercised by this tool against the live service.

```
pnpm anneal wiki "Photosynthesis" --llm --dry-run     # prints the plan, a token estimate, and the first prompt. Sends nothing.
pnpm anneal wiki "Photosynthesis" --llm --show        # generates (max 6 concepts, 3 cards each; see --max-concepts, --cards-per-concept)
pnpm anneal wiki "Photosynthesis" --llm --publish     # ... then validates and copies into ../Anneal-Decks
pnpm anneal mock-llm --port 8787                      # fake server to try the flow without a key (its cards are not real quality)
```

Cost control: results are cached in `.anneal-cache/llm` by model, prompt version, concept, and passage, so re-running costs nothing and changing a quality gate never re-calls the model. A failed concept is reported and skipped, not fatal. Every generated card must pass deterministic gates before it is kept: 2-4 key points, none starting with a pronoun (they scored 0.00 in calibration), each grounded in the passage, an exact source quote, a self-contained question that does not leak the answer. Rejected cards and reasons are in `report.json`.

## Writing rubric key points

Tier 2 scores each key point as an NLI hypothesis, so write them as short, standalone claims: explicit subject, no pronouns ("They occur in..." scored 0.00 against a correct answer), one fact each, and no detail a correct answer may reasonably omit ("...of the chloroplast"). 2-4 per card.

## Workbench (desktop app)

An Electron app for the deck author: browse published decks and their cards (answers stay hidden until you click them), practise a deck and see its score, generate decks from Wikipedia, review the generated cards, and publish into the `Anneal-Decks` folder. It never runs git: you commit and push yourself. Calibration and labeling are not in it yet; the CLI keeps those.

**Windows exe, no commands.** Two ways to get it:
- Download the built app (`Anneal-Workbench-win-x64.zip`), unzip it anywhere, double-click `Anneal Workbench.exe`. It is unsigned, so Windows SmartScreen warns once: "More info", then "Run anyway".
- Or let GitHub build it: push this repo, open the **Actions** tab, run **Build Windows app**, and download the `anneal-workbench-windows` artifact (an installer and a portable single exe). Pushing a tag like `v0.1.0` also attaches both files to a release.

From source, if you prefer commands:

```
pnpm install            # downloads the Electron binary (electron is in allowBuilds); if pnpm complains, run: pnpm approve-builds
pnpm app                # builds and starts the app
pnpm app:dev            # development mode: Vite hot reload for the UI
pnpm app:dist           # on Windows: installer + portable exe in apps/desktop/release
pnpm --filter @anneal/desktop dist:dir   # an unpacked folder with the exe (builds on Linux and macOS too)
```

Your settings, drafts and practice scores live in `%APPDATA%\Anneal Workbench`, whichever way you start the app.

**Scoring** (Practice tab of a deck): a typed answer is checked by string match first (free), then by the local models if you switch them on, then by the LLM judge if you switch it on; whatever is still unsettled you rate yourself, and you can always overrule the scorer. Results are kept per deck and shown in the Library. The local models run only when started from source (`pnpm app`); the packaged exe uses string match plus the LLM judge.

First run: open **Settings**, choose the `Anneal-Decks` folder, set your Wikipedia User-Agent, and (for model cards) the model id and API key. The key is stored encrypted with the operating system's credential store, never in a file. **Generate** can plan first (no cost, shows token estimates), then run; the result is a **draft**. In **Drafts**, every card written by the model starts *pending*: approve, edit or reject each one. Publishing is blocked until none is pending, and it shows the diff against the published copy before writing three files into `Anneal-Decks/decks/<id>/`.

Layout: `packages/workbench` (all logic, no Electron: library, drafts, publish, generation, settings, git status), `apps/desktop/src/main` (Electron main process and preload), `apps/desktop/src/renderer` (React UI). The window is locked down: sandboxed, no Node in the page, navigation limited to the app's own files, IPC limited to a whitelist of methods, links limited to Wikipedia and GitHub.

CI installs only what the CLI needs (`pnpm install --frozen-lockfile --filter "@anneal/cli..."`), so the Anneal-Decks workflows do not download Electron.

### Decks from your own documents

**Documents** takes one or more files and makes one deck: PDF, Word (.docx), OpenDocument (.odt, .odp), PowerPoint (.pptx), EPUB, HTML, RTF, Markdown and plain text. Each file is read into sections (headings and paragraphs; PDF headings are found by font size, running headers and footers are removed, hyphenated words are rejoined), cut into concepts by its own structure, and the model writes the cards from each concept's text. Every card keeps where it came from ("report.pdf, pages 3 to 5"). **Preview** shows the concepts and the token cost before anything is sent.

- Decks from documents are **private** by default: they stay on your computer and cannot be published. Choose an open license only for content you may share.
- Concept links: none, reading order, or proposed by the model (one extra call; cycles are removed).
- Limits: scanned PDFs have no text layer and are refused (there is no OCR); multi-column PDFs are read across the columns; old binary .doc and .ppt must be saved as .docx and .pptx.

### Concept graph, calibration and model providers

- Every deck has a **Graph** tab: concepts as boxes, prerequisites as arrows, top to bottom in learning order; selecting one shows what it needs, what needs it, and its questions.
- **Calibration** turns your own judgement into thresholds for the rubric scorer: label practice answers (or write your own) by ticking which key points each covers, then run the calibration on the labeled set and apply the thresholds it recommends. About 60 labeled answers over several questions give usable thresholds.
- **Providers** (Settings): Google AI Studio, Anthropic (Claude, its own adapter), OpenAI, Groq, Mistral, OpenRouter, Ollama, LM Studio, or any OpenAI-compatible server. Model ids are not built in; copy a current one from the provider.

## Web app

`apps/web` is the learner app: browse the deck repository (or open deck files), study with spaced repetition (FSRS) and concept gating, type answers that are checked by string match and, if you set up a model, by an LLM judge, and see a concept graph coloured by what you know. Progress is stored in your browser (IndexedDB) and works offline (installable as an app). Back up with Settings, Download a backup.

```
pnpm web           # development server
pnpm web:build     # static files in apps/web/dist, ready for any web host
```

To publish it on GitHub Pages: repository Settings, Pages, Source: "GitHub Actions"; the **Deploy web app** workflow then builds and publishes on every push to main.

An API key kept in a browser is readable by that page's own code. Use a key with a spending limit and no other permissions; keys are never included in backups.

## Design rules enforced in code

- Content (`Deck`, `Card`) never holds scheduling data. Scheduling state (`CardState`) is private and keyed by stable card id.
- Grading stops at the first confident tier. A judge failure falls back to self-rating, never blocks a review.
- Prerequisite gating applies to introducing new cards only. Due reviews are never gated.
- Prerequisites on namespaced ids (`wiki:Energy`) may point outside the deck and are not enforced until cross-deck graphs exist.
- License checks run only when publishing to the storage repo (`publishIssues`). Local decks may come from any source.
- Formula cards (`format: "latex"`) are graded case-sensitively on normalized LaTeX; anything not an exact match goes to self-rating.
