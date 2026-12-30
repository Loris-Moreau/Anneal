/**
 * service.ts: the workbench itself: one object that implements WorkbenchApi on top of the other modules.
 *
 * The Electron main process creates it once and forwards the UI's calls to it. It owns the single running
 * generation job and publishes its progress to subscribers. It has no Electron imports, so it runs (and is tested)
 * under plain Node.
 */
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fetchPage } from "@anneal/wiki";
import { CancelledError, createClientFromConfig, type ChatClient } from "@anneal/llm";
import type { LlmConfig } from "@anneal/llm";
import type { KeyPointScorer } from "@anneal/core";
import { cardIssuesOf, DraftStore, type Draft } from "./drafts";
import { Generator, type GeneratorEvent } from "./generate";
import { gitStatus, nodeGit, type GitRunner } from "./git";
import { buildKnowledgeGraph, type GraphSource } from "./graph";
import { exportDeckToVault, listVaultNotes } from "./obsidian";
import { listPublished, loadPublished, repoHasDecksFolder, validateAll } from "./library";
import { previewPublish, publishDraft } from "./publish";
import { CalibrationService, LabelStore } from "./labeling";
import { ScoreStore, ScoringService } from "./scoring";
import type { SettingsService } from "./settings";
import { defaultReview, type DraftView, type GitStatus, type JobEvent, type LlmTestResult, type WorkbenchApi } from "./shared";
import { searchTitles } from "./wikipedia";

/** What the service needs from its environment. Everything optional is replaced in tests. */
export interface WorkbenchDeps {
  settings: SettingsService;
  /** Folder holding the draft files. */
  draftsDir: string;
  /** Folder for cached model output. */
  llmCacheDir: string;
  /** HTTP client for Wikipedia. */
  fetch?: typeof fetch;
  /** Git runner for the status check. */
  git?: GitRunner;
  /** Builds a model client from a resolved configuration. */
  createClient?: (config: LlmConfig) => ChatClient;
  /** Job id generator. */
  newId?: () => string;
  /** Folder of the per-deck practice results. Defaults to a `scores` folder next to the drafts. */
  scoresDir?: string;
  /** Folder where the local scoring models are downloaded. */
  modelsDir?: string;
  /** Loads the local rubric scorer; replaceable in tests. */
  localScorer?: () => Promise<KeyPointScorer>;
  /** Reads a picked document; replaceable in tests. */
  readFile?: (path: string) => Promise<Uint8Array>;
}

/** The workbench and its event stream. */
export interface Workbench {
  api: WorkbenchApi;
  /** Marks files as chosen by the user. Documents can be read only after this; the UI cannot call it, only the file dialog code can. */
  approveFiles(paths: readonly string[]): void;
  /** Registers a listener for job events. Returns a function that removes it. */
  subscribe(listener: (event: JobEvent) => void): () => void;
}

/** Wires every module together. */
export function createWorkbench(deps: WorkbenchDeps): Workbench {
  const drafts = new DraftStore(deps.draftsDir);
  const listeners = new Set<(e: JobEvent) => void>();
  const emit = (e: JobEvent) => listeners.forEach((l) => l(e));
  const makeClient = deps.createClient ?? ((c: LlmConfig) => createClientFromConfig(c));

  /** The configured deck repo; rejects with a message the UI shows when it is not usable. */
  const requireRepo = async (): Promise<string> => {
    const repo = (await deps.settings.view()).decksRepo;
    if (!repo || !(await repoHasDecksFolder(repo))) throw new Error("Set the Anneal-Decks folder in Settings (it must contain a decks/ folder).");
    return repo;
  };
  const optionalRepo = async (): Promise<string | null> => (await deps.settings.view()).decksRepo;

  /** Paths the user picked with the file dialog. */
  const approved = new Set<string>();

  const generator = new Generator({
    fetchPage: async (title) => fetchPage(title, { userAgent: await deps.settings.userAgent(), ...(deps.fetch ? { fetch: deps.fetch } : {}) }),
    createClient: async () => makeClient(await deps.settings.resolveLlm()),
    llmCacheDir: deps.llmCacheDir,
    drafts,
    isApproved: (p) => approved.has(p),
    ...(deps.readFile ? { readFile: deps.readFile } : {}),
    repo: optionalRepo,
    defaults: async () => {
      const s = await deps.settings.view();
      return { maxConcepts: s.maxConcepts, cardsPerConcept: s.cardsPerConcept };
    },
  });

  const scoreStore = new ScoreStore(deps.scoresDir ?? join(dirname(deps.draftsDir), "scores"));
  const scoring = new ScoringService({
    store: scoreStore,
    settings: deps.settings,
    repo: requireRepo,
    createClient: makeClient,
    ...(deps.modelsDir ? { modelsDir: deps.modelsDir } : {}),
    ...(deps.localScorer ? { localScorer: deps.localScorer } : {}),
  });

  const calibration = new CalibrationService({
    labels: new LabelStore(join(dirname(deps.draftsDir), "calibration", "labels.json")),
    scores: scoreStore, repo: requireRepo, deckIds: () => scoreStore.deckIds(),
    localScorer: async () => (deps.localScorer ?? (async () => (await import("@anneal/scorer")).createLocalScorer(deps.modelsDir ? { cacheDir: deps.modelsDir } : {})))(),
  });

  /** The one running generation, if any. */
  let running: { id: string; controller: AbortController } | null = null;

  /** Starts a background job and returns its id at once; progress and the outcome arrive as events. Only one job runs at a time. */
  const startJob = async (run: (emit: (e: GeneratorEvent) => void, signal: AbortSignal) => Promise<unknown>): Promise<{ jobId: string }> => {
    if (running) throw new Error("A generation is already running. Cancel it or wait for it to finish.");
    const id = (deps.newId ?? randomUUID)();
    const controller = new AbortController();
    running = { id, controller };
    void (async () => {
      try {
        await run((e) => emit({ ...e, jobId: id } as JobEvent), controller.signal);
      } catch (e) {
        if (e instanceof CancelledError) emit({ jobId: id, type: "cancelled" });
        else emit({ jobId: id, type: "error", message: e instanceof Error ? e.message : String(e) });
      } finally {
        running = null;
      }
    })();
    return { jobId: id };
  };

  /** Draft plus the data the review screen needs. */
  const toView = (d: Draft): DraftView => ({ summary: drafts.summarize(d), deck: d.deck, review: d.review, cardIssues: cardIssuesOf(d.deck), reports: d.reports });

  const api: WorkbenchApi = {
    getSettings: () => deps.settings.view(),
    saveSettings: (patch) => deps.settings.save(patch),

    async testLlm(): Promise<LlmTestResult> {
      try {
        const client = makeClient(await deps.settings.resolveLlm());
        const t0 = Date.now();
        const r = await client.complete({
          system: "Reply with a JSON object only.",
          user: 'Return {"ok": true}.',
          schemaName: "ping",
          schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false },
        });
        return { ok: true, mode: r.mode, milliseconds: Date.now() - t0, tokens: r.usage.promptTokens + r.usage.completionTokens };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    },

    async listDecks() {
      return listPublished(await requireRepo());
    },
    async exportToObsidian(deckId, source) {
      const vault = (await deps.settings.view()).obsidianVault;
      if (!vault) throw new Error("Choose your Obsidian vault folder in Settings first.");
      if (source === "published") return exportDeckToVault(vault, (await loadPublished(await requireRepo(), deckId)).deck);
      const d = await drafts.require(deckId);
      // Only cards you approved leave the app: pending and rejected ones stay behind.
      const cards = d.deck.cards.filter((c) => (d.review[c.id] ?? defaultReview(c)).status === "approved");
      return exportDeckToVault(vault, { ...d.deck, cards });
    },
    async listVaultNotes() {
      const vault = (await deps.settings.view()).obsidianVault;
      if (!vault) throw new Error("Choose your Obsidian vault folder in Settings first.");
      const notes = await listVaultNotes(vault);
      for (const n of notes) approved.add(n.path); // notes from the configured vault may be read for building a deck
      return notes;
    },
    async loadKnowledgeGraph({ drafts: withDrafts }) {
      const repo = await requireRepo();
      const sources: GraphSource[] = [];
      const skipped: string[] = [];
      for (const row of await listPublished(repo)) {
        if (row.health === "unreadable") {
          skipped.push(`${row.id}: unreadable`);
          continue;
        }
        try {
          sources.push({ id: row.id, title: row.title, draft: false, deck: (await loadPublished(repo, row.id)).deck });
        } catch (e) {
          skipped.push(`${row.id}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      if (withDrafts) for (const d of await drafts.list()) sources.push({ id: d.id, title: d.title, draft: true, deck: (await drafts.require(d.id)).deck });
      return buildKnowledgeGraph(sources, skipped);
    },
    async loadDeck(id) {
      return loadPublished(await requireRepo(), id);
    },

    async searchWikipedia(query) {
      return searchTitles(query, { userAgent: await deps.settings.userAgent(), ...(deps.fetch ? { fetch: deps.fetch } : {}) });
    },
    planGeneration: (o) => generator.plan(o),

    previewDocuments: (o) => generator.previewDocuments(o),
    startGeneration: (o) => startJob((emit, signal) => generator.run(o, emit, signal)),
    startDocumentGeneration: (o) => startJob((emit, signal) => generator.runDocuments(o, emit, signal)),
    async cancelJob(jobId) {
      if (running?.id === jobId) running.controller.abort();
    },

    listDrafts: () => drafts.list(),
    async loadDraft(id) {
      return toView(await drafts.require(id));
    },
    deleteDraft: (id) => drafts.delete(id),
    async setReview(id, cardIds, status) {
      return toView(await drafts.setReview(id, cardIds, status));
    },
    async editCard(id, cardId, patch) {
      return toView(await drafts.editCard(id, cardId, patch));
    },
    async previewPublish(id) {
      return previewPublish(await drafts.require(id), await optionalRepo());
    },
    async publishDraft(id) {
      return publishDraft(drafts, await requireRepo(), id);
    },

    async gitStatus(): Promise<GitStatus> {
      const repo = await optionalRepo();
      if (!repo || !(await repoHasDecksFolder(repo))) return { isRepo: false, changes: [], changedDecks: [], clean: true, error: "deck repo folder is not set" };
      return gitStatus(repo, deps.git ?? nodeGit);
    },
    async validateRepo() {
      return validateAll(await requireRepo());
    },

    checkAnswer: (deckId, cardId, answer) => scoring.checkAnswer(deckId, cardId, answer),
    rateAnswer: (deckId, cardId, verdict, attemptId) => scoring.rateAnswer(deckId, cardId, verdict, attemptId),
    getScores: (deckId) => scoring.getScores(deckId),
    listScores: () => scoring.listScores(),
    resetScores: (deckId) => scoring.resetScores(deckId),

    listLabelCandidates: (deckId) => calibration.candidates(deckId),
    saveLabel: (input) => calibration.save(input),
    listLabels: () => calibration.list(),
    deleteLabel: (id) => calibration.remove(id),
    exportLabels: () => calibration.export(),
    runCalibration: (scorer, constraints) => calibration.run(scorer, constraints),
    async applyCalibration(t) {
      return deps.settings.save({ scoring: { coveredThreshold: t.covered, missedThreshold: t.missed, contradictionThreshold: t.contradiction, confirmOnly: t.confirmOnly } });
    },
  };

  return {
    api,
    approveFiles: (paths) => paths.forEach((p) => approved.add(p)),
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** Default folders under an app-data directory: drafts, scores, and the caches. */
export const dataFolders = (userData: string) => ({
  draftsDir: join(userData, "drafts"),
  llmCacheDir: join(userData, "llm-cache"),
  settingsFile: join(userData, "settings.json"),
  scoresDir: join(userData, "scores"),
  modelsDir: join(userData, "models"),
});
