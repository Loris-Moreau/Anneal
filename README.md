# Anneal

Understanding-first spaced learning. Decks are plain data (a deck is three small files), cards test explanation as well as
recall, the scheduler is open (FSRS), and checking an answer costs as little as possible: string match first, a rubric
scorer next, a language model only when nothing cheaper can decide. Everything runs on your machine.

| You want to | Use |
| --- | --- |
| Build, review and publish decks, practise them, see how concepts connect | **Anneal Workbench** (desktop app): [docs/workbench.md](docs/workbench.md) |
| Generate or validate decks from a terminal or CI | **`anneal` command**: [docs/cli.md](docs/cli.md) |
| Share decks | The **Anneal-Decks** repository: validated and indexed by its own workflows |
| Understand how it works | [docs/design.md](docs/design.md) |

## Get started

**Windows, no commands:** unzip `Anneal-Workbench-win-x64.zip` and double-click `Anneal Workbench.exe` (unsigned: SmartScreen
asks once, "More info", "Run anyway"). Or run the **Build Windows app** action to get an installer and a portable exe.

**From source:**

Windows PowerShell:

```
npm install -g pnpm
pnpm install
pnpm test
pnpm typecheck
```

If `pnpm` is not found after installing, open a new terminal. Node 22 or newer is required.

If install ends with `ERR_PNPM_IGNORED_BUILDS` (esbuild), run `pnpm approve-builds`, select esbuild, and commit the config change it writes. CI needs it too, or `pnpm install` exits non-zero.

Then `pnpm app` starts the desktop app. See [docs/workbench.md](docs/workbench.md) for first-run settings.

## Repository layout

```
apps/desktop      Anneal Workbench (Electron + React)
packages/         core, wiki, ingest, llm, scorer, workbench, ui, store, cli  (what each does: docs/design.md)
docs/             cli, design, workbench
calibration/      the starter labeled answers and calibration outputs
.github/workflows CI and the Windows build
```

## Development

```
pnpm typecheck     # every package
pnpm test          # every package (vitest)
pnpm app:dev       # the desktop app with UI hot reload
pnpm app:dist      # Windows installer and portable exe (on Windows)
```

Every source file starts with a header comment and every declaration has a doc comment. Tests live beside each package.
Adding a dependency: it must be declared in the package that imports it; `pnpm install --frozen-lockfile` is what CI runs, so
commit `pnpm-lock.yaml` with the change. After removing an app or package, delete its folder: pnpm treats every folder in
`apps/*` and `packages/*` as part of the workspace.

## Automation (GitHub Actions)

| Workflow | When | What |
| --- | --- | --- |
| `ci.yml` | push to main, pull requests | Type-check and test on Linux and Windows. Read-only token, no install scripts |
| `build-desktop.yml` | by hand, or a `v*` tag | Test, build the installer and portable exe on Windows, upload them; a tag also attaches them to a release |

The deck repository has its own two workflows (validate pull requests; regenerate `index.json` and release after a merge).

Safety rules all four follow: every action is pinned to a commit hash (update them deliberately, not by tag), tokens are read-only
except in the one job that must write, jobs that run project code never hold a write token, install scripts run only where
needed and only the ones `pnpm-workspace.yaml` allows, and no credentials are left in checked-out folders. In the deck
repository set the variable `ANNEAL_REF` to a release tag of this repository so the validator only changes when you decide.

## Status and limits

- Not built yet: a learner app (the web version was removed for now; `@anneal/store` is ready for it), OCR for scanned PDFs,
  a live Obsidian plugin (export and import work), code signing for the exe.
- Calibration needs your labels: the thresholds shipped are conservative defaults, not measurements.
- Models write cards that look right and are sometimes wrong: that is why review is required before publishing.
