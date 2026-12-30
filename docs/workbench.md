# Anneal Workbench (desktop app)

For the deck author. Build decks from Wikipedia or your own documents, review what the model wrote, practise decks, see how
concepts connect, and publish into your `Anneal-Decks` folder. It never runs git: you commit and push yourself.

## Get it

- **Windows exe, no commands:** unzip `Anneal-Workbench-win-x64.zip` anywhere and double-click `Anneal Workbench.exe`.
  It is unsigned, so Windows SmartScreen warns once: "More info", then "Run anyway".
- **Let GitHub build it:** Actions tab, **Build Windows app**, Run workflow; download the artifact (an installer and a
  portable single exe). Pushing a tag such as `v0.1.0` also attaches both files to a release.
- **From source:** `pnpm app` (build and start), `pnpm app:dev` (UI hot reload), `pnpm app:dist` (installer and portable exe;
  on Windows).

### The icon

Put a square PNG of at least 256 x 256 pixels at `apps/desktop/build/icon.png`. Running from source uses it for the window;
a Windows build (`pnpm app:dist`, or the **Build Windows app** action) embeds it in the exe and installer. An exe built on
Linux cannot embed an icon, so build the release on Windows or with the action.

## First run

Open **Settings**: choose the `Anneal-Decks` folder, set your Wikipedia User-Agent (with a contact URL), and, for model
features, the provider, model id and API key. The key is stored encrypted with the operating system's credential store and
is never written to a file. Your data lives in `%APPDATA%\Anneal Workbench` (settings, drafts, practice scores, labels,
model cache), whichever way you start the app.

## What you can do

| Page | What it is for |
| --- | --- |
| **Library** | Published decks, their cards (answers stay hidden until clicked), concepts, a graph, and **Practice** with a score per deck |
| **Graph** | All your decks as one network, like Obsidian's graph view |
| **Generate** | A deck from a Wikipedia page: plan first (no cost), then generate |
| **Documents** | A deck from your own files, or from Obsidian notes |
| **Calibration** | Label answers, measure the rubric scorer, apply thresholds |
| **Drafts** | Review model-written cards, edit, approve, reject, publish |
| **Settings** | Folders, providers, scoring, Obsidian vault |

### Review and publish

Every card written by a model starts *pending*. Publishing is blocked until none is pending and the publish checks pass. It shows
the difference from the published copy before it writes three files into `Anneal-Decks/decks/<id>/`.

### Decks from your own documents

**Documents** takes one or more files and makes one deck: PDF, Word (.docx), OpenDocument (.odt, .odp), PowerPoint
(.pptx), EPUB, HTML, RTF, Markdown and plain text. Each file is read into sections, cut into concepts by its own
structure, and the model writes the cards from each concept's text. Every card keeps where it came from ("report.pdf, pages
3 to 5"). **Preview** shows the concepts and the token cost before anything is sent.

- Decks from documents are **private** by default: they stay on your computer and cannot be published. Choose an open
  license only for content you may share.
- Concept links: none, reading order, or proposed by the model (one extra call; cycles are removed).
- Limits: scanned PDFs have no text layer and are refused (there is no OCR); multi-column PDFs are read across the columns;
  old binary .doc and .ppt must be saved as .docx and .pptx. Archives that would unpack to hundreds of megabytes are refused.

### The graph

The **Graph** page shows every concept of every deck as a dot and every prerequisite as a line. A concept that two decks
share is one dot, which is how decks end up linked. Hollow dots are concepts a deck mentions but no deck defines yet (what to
add next). Drag a dot, drag the background to pan, scroll to zoom, hover to light up neighbours, search, hide decks or hollow
dots, narrow to the neighbourhood of one concept (1 to 3 links), and double-click a dot to open its deck. Each deck also has a
Graph tab with the same network view and a layered view (learning order, top to bottom).

### Practice and scoring

The Practice tab of a deck scores typed answers: string match first, then the rubric scorer (if switched on), then the LLM
judge (if switched on). Whatever is still unsettled you rate yourself, and you can overrule any result. Results are kept per
deck and shown in the Library. The local models run only when started from source; the exe uses string match, the word-overlap
check and the judge.

### Calibration

The rubric scorer's thresholds are only trustworthy when measured against your own judgement. Label practice answers (or write
your own) by ticking which key points each covers, then run the calibration and apply the thresholds it recommends. About 60
labeled answers over several questions give usable thresholds; the report says how reliable they are.

### Obsidian

Set your vault in Settings (a folder that contains `.obsidian`).

- **Export:** the **Export to Obsidian** button (on a deck, and on a draft) writes notes into `<vault>/Anneal/<deck>/`: one note
  per concept with `[[links]]` to the concepts it needs (so Obsidian's own graph shows the deck), the cards in the format the
  Spaced Repetition plugin reads, and an index note. Drafts export only approved cards.
- **Safety:** every note Anneal writes starts with `anneal: true`. A note without that marker is never overwritten or deleted, and
  nothing is written outside the `Anneal` folder.
- **Import:** on **Documents**, **Add Obsidian notes** lists the vault's notes (not the `Anneal` folder); pick some and build a deck.
  Obsidian syntax (front matter, `[[links]]`, embeds, callouts, tags, comments) is cleaned away.

### Model providers

Google AI Studio (Gemini), Anthropic (Claude), OpenAI, Groq, Mistral, OpenRouter, Ollama, LM Studio, or any OpenAI-compatible
server. Model ids are not built in: copy a current one from the provider's console.

## Safety

The window is sandboxed with no Node in the page. The page can only call a fixed list of methods, and every argument is checked
(known fields, bounded sizes) before it reaches the app. Navigation is limited to the app's own files, permission requests and
embedded web views are refused, links open only for Wikipedia and GitHub, and documents can be read only if you picked them with
the file dialog (or listed them from your configured vault).
