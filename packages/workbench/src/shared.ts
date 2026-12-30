/**
 * shared.ts: the vocabulary of the workbench.
 *
 * Everything here is safe to import from a browser (no `node:` imports), so the Electron renderer and the Node
 * services share one set of types and pure helpers. The services live in the other files of this package; the
 * renderer must import only from "@anneal/workbench/shared".
 */
import { topoRank, type Card, type Concept, type Deck, type DeckDiff, type Verdict } from "@anneal/core";

/* ------------------------------------------------------------------ review ---------- */

/** Where a card stands in review. Only "approved" cards are published. */
export type ReviewStatus = "pending" | "approved" | "rejected";

/** Review state of one card in a draft. `edited` is true once the author changed the card's text. */
export interface ReviewState {
  status: ReviewStatus;
  edited: boolean;
}

/**
 * True for cards written by the LLM. They are the ones that need a human decision before publishing:
 * every generated card carries rubric key points, and no deterministic (cloze/formula) card does.
 */
export const isLlmCard = (card: Card): boolean => card.rubric.length > 0;

/** Review status a card starts with: LLM cards wait for a decision, deterministic cards are accepted until rejected. */
export const defaultReview = (card: Card): ReviewState => ({ status: isLlmCard(card) ? "pending" : "approved", edited: false });

/** Counts of each review status over a set of cards. Cards without a recorded state count as their default. */
export function reviewCounts(cards: readonly Card[], review: Readonly<Record<string, ReviewState>>): Record<ReviewStatus, number> {
  const out: Record<ReviewStatus, number> = { pending: 0, approved: 0, rejected: 0 };
  for (const c of cards) out[(review[c.id] ?? defaultReview(c)).status]++;
  return out;
}

/* ------------------------------------------------------------------ decks ----------- */

/** Result of checking a deck folder: readable and clean, readable with problems, or not readable at all (bad JSON, hash mismatch). */
export type DeckHealth = "ok" | "issues" | "unreadable";

/** One row of the library: what you need to recognise a deck without opening it. */
export interface DeckSummary {
  id: string;
  title: string;
  sourceKind: string;
  sourceRef: string;
  revision?: string;
  license: string;
  language: string;
  pipelineVersion: string;
  /** Present when an LLM wrote some cards: which model and prompt version. */
  generation?: { model: string; promptVersion: string };
  cardCount: number;
  conceptCount: number;
  /** Cards per card type (cloze, why_how, ...). */
  byType: Record<string, number>;
  llmCards: number;
  /** Size of the three deck files on disk. */
  bytes: number;
  health: DeckHealth;
  issueCount: number;
}

/** A deck opened for viewing: its content plus every problem the publish checks found. */
export interface DeckView {
  deck: Deck;
  health: DeckHealth;
  issues: string[];
}

/* ------------------------------------------------------------------ drafts ---------- */

/** One row of the drafts list. */
export interface DraftSummary {
  id: string;
  title: string;
  sourceRef: string;
  createdAt: string;
  updatedAt: string;
  cardCount: number;
  llmCards: number;
  review: Record<ReviewStatus, number>;
  /** LLM cards still waiting for a decision. Publishing is blocked while this is above zero. */
  llmPending: number;
  /** When it was last published, if ever. */
  publishedAt?: string;
  /** True if the draft changed after its last publish. */
  changedSincePublish: boolean;
}

/** What the build steps reported when the draft was generated. Shown in the Info tab, not used for decisions. */
export interface DraftReports {
  counts: Record<string, number>;
  warnings: string[];
  rejectedSentences: number;
  /** LLM stage results per concept, when the LLM ran. */
  llm?: { added: number; calls: number; promptTokens: number; completionTokens: number; concepts: { id: string; status: string; added: number; rejected: number; note?: string }[] };
}

/** A draft opened for review. */
export interface DraftView {
  summary: DraftSummary;
  deck: Deck;
  /** Review state per card id. */
  review: Record<string, ReviewState>;
  /** Quality problems per card id (leaked answers, missing rubric, ...), recomputed on every load. */
  cardIssues: Record<string, string[]>;
  reports: DraftReports;
}

/** Fields of a card the author may edit. The id, concept, type, and source never change. */
export interface CardPatch {
  prompt?: string;
  answer?: string;
  aliases?: string[];
  rubric?: string[];
}

/* ------------------------------------------------------------------ publishing ------ */

/** What publishing a draft would do, computed without writing anything. */
export interface PublishPreview {
  /** Reasons publishing is not allowed yet (pending LLM cards, nothing approved, no deck repo). Empty when allowed. */
  blockers: string[];
  /** Problems the publish checks found in the final deck. Must be empty to publish. */
  issues: string[];
  /** Cards that would be published. */
  finalCardCount: number;
  /** Cards left out because they were rejected. */
  excludedCards: number;
  /** Concepts dropped because every card in them was rejected. */
  prunedConcepts: string[];
  /** Comparison with the copy already in the deck repo; null when the deck is new. */
  diff: { added: number; removed: number; changed: number; unchanged: number; addedPrompts: string[]; removedPrompts: string[] } | null;
}

/** The outcome of a successful publish. */
export interface PublishResult {
  /** Folder the three deck files were written to. */
  writtenTo: string;
  sha256: string;
  preview: PublishPreview;
}

/* ------------------------------------------------------------------ generation ------ */

/** What to generate and how. */
export interface GenerateOptions {
  /** English Wikipedia page title. */
  title: string;
  /** Also write understanding cards with the LLM. */
  llm: boolean;
  maxConcepts?: number;
  cardsPerConcept?: number;
  includeHistory?: boolean;
  includeProofs?: boolean;
}

/** The plan for one concept of an LLM run: what it would send. */
export interface ConceptPlan {
  id: string;
  passageWords: number;
  estimatedTokens: number;
  /** "planned", or why the concept would be skipped. */
  status: string;
  note?: string;
}

/** What generating would do, computed without calling the model. */
export interface GenerationPlan {
  title: string;
  revision?: string;
  deterministic: { cards: number; concepts: number; counts: Record<string, number>; warnings: string[]; rejectedSentences: number };
  llm?: { calls: number; estimatedInputTokens: number; concepts: ConceptPlan[]; firstPrompt?: { conceptId: string; system: string; user: string } };
  /** A draft with this deck id already exists: generating replaces its cards but keeps review decisions for unchanged cards. */
  draftExists: boolean;
  /** The deck is already published. */
  published: boolean;
}

/** Progress of a generation job, pushed to the UI as it runs. Every event carries the job it belongs to. */
export type JobEvent = { jobId: string } & (
  | { type: "stage"; stage: "fetch" | "build" | "llm" | "save"; message: string }
  | { type: "log"; message: string }
  | { type: "done"; draftId: string }
  | { type: "cancelled" }
  | { type: "error"; message: string }
);

/** A Wikipedia search result. */
export interface WikiHit {
  title: string;
  description: string;
  url: string;
}

/* ------------------------------------------------------------------ documents -------- */

/** A file the user picked. Only files picked through the app's own file dialog can be read. */
export interface DocumentFile {
  path: string;
  name: string;
  bytes: number;
}

/** How concepts of a document deck are linked. */
export type PrerequisiteMode = "none" | "sequence" | "model";

/** What to build a deck from: one or more documents. */
export interface DocumentOptions {
  /** Paths returned by the file picker. */
  files: string[];
  /** Deck title. The deck id is made from it. */
  title: string;
  /** "private" keeps the deck on this computer (all rights reserved); any other value is an open license the content is under. */
  license: string;
  /** Write cards with the model. Without it the result is a concept skeleton with no cards. */
  llm: boolean;
  /** "none": no edges. "sequence": each concept needs the one before it in the same file. "model": the model proposes the edges. */
  prerequisites: PrerequisiteMode;
  maxConcepts?: number;
  cardsPerConcept?: number;
  /** Concepts are cut to about this many words. */
  maxChunkWords?: number;
}

/** What building a document deck would do, computed without calling the model. */
export interface DocumentPreview {
  documents: { name: string; format: string; title: string; sections: number; words: number; pages?: number; concepts: number; warnings: string[] }[];
  /** Files that could not be read, with the reason. */
  errors: { name: string; message: string }[];
  concepts: { id: string; title: string; locator: string; words: number; tokens: number; status: string; note?: string }[];
  words: number;
  warnings: string[];
  /** Calls and size of the card-writing step, when the model is switched on. */
  llm?: { calls: number; estimatedInputTokens: number; firstPrompt?: { conceptId: string; system: string; user: string } };
  draftExists: boolean;
}

/* ------------------------------------------------------------------ status & settings */

/** Read-only state of the deck repo's git checkout. The app never changes it. */
export interface GitStatus {
  isRepo: boolean;
  branch?: string;
  ahead?: number;
  behind?: number;
  /** Files with uncommitted changes, as git reports them. */
  changes: { status: string; path: string }[];
  /** Deck folders touched by those changes. */
  changedDecks: string[];
  clean: boolean;
  /** Why the status is unavailable (git missing, not a repository). */
  error?: string;
}

/** Result of checking every published deck. */
export interface RepoValidation {
  decks: number;
  withIssues: number;
  problems: { deckId: string; issue: string }[];
}

/** Settings as the UI sees them: the secret key is never included, only whether one exists. */
export interface SettingsView {
  decksRepo: string | null;
  /** True when decksRepo exists and contains a decks/ folder. */
  decksRepoValid: boolean;
  /** Your Obsidian vault folder, or null. Used to export decks to Obsidian and to import notes. */
  obsidianVault: string | null;
  /** True when obsidianVault has an .obsidian folder. */
  obsidianVaultValid: boolean;
  userAgent: string;
  maxConcepts: number;
  cardsPerConcept: number;
  llm: { provider: string; baseUrl: string; model: string; rpm: number; jsonMode: "schema" | "object" | "none"; reasoningEffort: string; temperature: number | null };
  /** How typed answers are scored in the Practice tab. */
  scoring: {
    /** Use the local embedding + NLI models for explanation cards (runs from source only; models download on first use). */
    localModels: boolean;
    /** Ask the LLM to judge answers the free checks cannot settle (needs the model connection and key). */
    llmJudge: boolean;
    /** Use the simple word-overlap check for explanation cards: no models, works in the packaged app. Calibrate it first. */
    lexical: boolean;
    /** Only accept answers, never reject them, with the rubric scorer (recommended: the costly error is unearned credit). */
    confirmOnly: boolean;
    /** Support (0 to 1) below which a key point counts as missed. Used when confirm-only is off. */
    missedThreshold: number;
    /** Minimum support (0 to 1) for the local scorer to accept a key point as covered. Higher is stricter. */
    coveredThreshold: number;
    /** Contradiction probability (0 to 1) at or above which the local scorer hands the answer on instead of accepting it. */
    contradictionThreshold: number;
  };
  hasApiKey: boolean;
  /** Where the key comes from: stored encrypted by the app, the ANNEAL_LLM_API_KEY environment variable, or nowhere. */
  keySource: "stored" | "env" | "none";
  /** False when the operating system cannot encrypt secrets, so the key can only come from the environment. */
  secretStorageAvailable: boolean;
}

/** A partial update of the settings. `apiKey: null` removes the stored key. */
export interface SettingsPatch {
  decksRepo?: string | null;
  obsidianVault?: string | null;
  userAgent?: string;
  maxConcepts?: number;
  cardsPerConcept?: number;
  llm?: Partial<SettingsView["llm"]>;
  scoring?: Partial<SettingsView["scoring"]>;
  apiKey?: string | null;
}

/** Result of the settings page's "Test connection" button. */
export interface LlmTestResult {
  ok: boolean;
  mode?: string;
  milliseconds?: number;
  tokens?: number;
  error?: string;
}

/* ------------------------------------------------------------------ scoring --------- */

/** A settled rating of one answer. */
export type AnswerVerdict = "correct" | "partial" | "incorrect";

/** The result of checking one typed answer. */
export interface AnswerResult {
  cardId: string;
  /** "uncertain" means no check could decide and the learner must rate themselves (`needsSelfRating`). */
  verdict: Verdict;
  /** Which check decided: 1 string match, 2 local rubric scorer, 3 LLM judge, 0 none. */
  tier: 0 | 1 | 2 | 3;
  score: number;
  /** Key points the answer did not cover, when known. */
  missing?: string[];
  explanation?: string;
  needsSelfRating: boolean;
  /** Why a check that was switched on could not run (for example no API key). Shown only when self-rating is needed. */
  notes: string[];
  /** Id of the recorded attempt, or "" when nothing was recorded yet (self-rating pending). */
  attemptId: string;
}

/** A deck's score in one line: used by the library list. */
export interface ScoreSummary {
  totalCards: number;
  attemptedCards: number;
  /** (correct + half of partial) / attempted cards, or null when nothing was attempted. */
  score: number | null;
  lastAttemptAt?: string;
}

/** Practice results of one deck. Each card counts once, by its latest rating. */
export interface DeckScores extends ScoreSummary {
  deckId: string;
  correctCards: number;
  partialCards: number;
  incorrectCards: number;
  /** Per card type, over the attempted cards. */
  byType: Record<string, { attempted: number; correct: number; partial: number; incorrect: number }>;
  /** Latest rating and number of attempts per card id. */
  cards: Record<string, { verdict: AnswerVerdict; attempts: number }>;
}

/* ------------------------------------------------------------------ calibration ------ */

/** An answer waiting for a human label. */
export interface LabelCandidate {
  /** Stable id: the same attempt always has the same id, so a labeled answer disappears from the queue. */
  id: string;
  deckId: string;
  deckTitle: string;
  cardId: string;
  prompt: string;
  reference: string;
  rubric: string[];
  answer: string;
}

/** What you decide about one answer: for each key point of the card, does the answer cover it? */
export interface LabelInput {
  deckId: string;
  cardId: string;
  answer: string;
  covered: boolean[];
  /** The practice attempt this answer came from, if any. */
  attemptId?: string;
}

/** One labeled answer as the dataset lists it. */
export interface LabeledAnswer {
  id: string;
  prompt: string;
  reference: string;
  rubric: string[];
  answer: string;
  covered: boolean[];
  source: "human" | "authored" | "synthetic";
}

/** The labeled dataset and how it is made up. */
export interface LabelSet {
  items: LabeledAnswer[];
  /** Answers covering all, some, or none of their key points. */
  truth: { all: number; some: number; none: number };
}

/** Settings of the tier 2 scorer a calibration run found best. */
export interface TierThresholds {
  covered: number;
  missed: number;
  contradiction: number;
  confirmOnly: boolean;
}

/** What a calibration run measured and recommends. */
export interface CalibrationRun {
  scorer: "lexical" | "local";
  datasetSize: number;
  /** The recommended thresholds, or null when no setting met the constraints (the scorer is not usable yet). */
  best: (TierThresholds & { settled: number; falseAccept: number; falseReject: number; misgrade: number }) | null;
  /** The full human-readable report, with the sweep, separation of covered from uncovered points, and warnings. */
  report: string;
  warnings: string[];
}

/** Limits a setting must meet to be recommended. All are shares from 0 to 1. */
export interface CalibrationConstraints {
  maxFalseAccept: number;
  maxFalseReject: number;
  maxMisgrade: number;
  minCoverage: number;
}

/** What an export to Obsidian did. */
export interface ObsidianExport {
  folder: string;
  notes: number;
  created: number;
  updated: number;
  removed: number;
  skipped: { name: string; reason: string }[];
}

/* ------------------------------------------------------------------ knowledge graph - */

/** A concept in the network of all decks. */
export interface KnowledgeNode {
  /** The concept id. The same id in several decks is one node. */
  id: string;
  label: string;
  /** Ids of the decks that define this concept. Empty for a ghost. */
  decks: string[];
  /** Mentioned as a prerequisite but defined in no deck. */
  ghost: boolean;
  /** Cards attached to this concept across decks. */
  cards: number;
}

/** A readable name for a concept that no deck defines, from its id: "wiki:Kinetic_energy#Units" becomes "Kinetic energy: Units". */
export function ghostLabel(id: string): string {
  return id.replace(/^[a-z]+:/, "").replace(/_/g, " ").replace(/#/g, ": ");
}

/** The concepts of all decks and how they depend on each other. */
export interface KnowledgeGraph {
  nodes: KnowledgeNode[];
  /** From the required concept to the concept that needs it. */
  edges: { source: string; target: string }[];
  decks: { id: string; title: string; concepts: number; cards: number; draft: boolean }[];
  /** Decks that could not be read, with the reason. */
  skipped: string[];
}

/* ------------------------------------------------------------------ the API --------- */

/**
 * Everything the UI can ask of the workbench. The Node side implements it (service.ts); the renderer calls it
 * through the Electron bridge. Keeping it one interface is what lets the UI be tested against a fake.
 */
export interface WorkbenchApi {
  getSettings(): Promise<SettingsView>;
  saveSettings(patch: SettingsPatch): Promise<SettingsView>;
  testLlm(): Promise<LlmTestResult>;

  listDecks(): Promise<DeckSummary[]>;
  loadDeck(id: string): Promise<DeckView>;

  searchWikipedia(query: string): Promise<WikiHit[]>;
  /** Reads the picked documents and shows the concepts they would become. Calls no model. */
  previewDocuments(options: DocumentOptions): Promise<DocumentPreview>;
  /** Builds a draft deck from the picked documents. Like startGeneration: returns at once, progress arrives as JobEvents. */
  startDocumentGeneration(options: DocumentOptions): Promise<{ jobId: string }>;
  planGeneration(options: GenerateOptions): Promise<GenerationPlan>;
  /** Starts a job and returns at once; progress arrives as JobEvents. Only one job runs at a time. */
  startGeneration(options: GenerateOptions): Promise<{ jobId: string }>;
  cancelJob(jobId: string): Promise<void>;

  listDrafts(): Promise<DraftSummary[]>;
  loadDraft(id: string): Promise<DraftView>;
  deleteDraft(id: string): Promise<void>;
  setReview(id: string, cardIds: string[], status: ReviewStatus): Promise<DraftView>;
  editCard(id: string, cardId: string, patch: CardPatch): Promise<DraftView>;
  previewPublish(id: string): Promise<PublishPreview>;
  publishDraft(id: string): Promise<PublishResult>;

  gitStatus(): Promise<GitStatus>;
  validateRepo(): Promise<RepoValidation>;

  /** Writes a deck (published, or the approved cards of a draft) into the Obsidian vault set in Settings. */
  exportToObsidian(deckId: string, source: "published" | "draft"): Promise<ObsidianExport>;
  /** Lists the Markdown notes of the Obsidian vault set in Settings, and makes them readable for building a deck. */
  listVaultNotes(): Promise<DocumentFile[]>;

  /** The concept network of every published deck (and, optionally, of drafts). */
  loadKnowledgeGraph(options: { drafts: boolean }): Promise<KnowledgeGraph>;

  /** Scores a typed answer to a card of a published deck, and records the attempt unless the learner must self-rate. */
  checkAnswer(deckId: string, cardId: string, answer: string): Promise<AnswerResult>;
  /** Records the learner's own rating. With `attemptId` it replaces that attempt's rating (a disagreement with the scorer). */
  rateAnswer(deckId: string, cardId: string, verdict: AnswerVerdict, attemptId?: string): Promise<DeckScores>;
  getScores(deckId: string): Promise<DeckScores>;
  /** Score summary of every deck that has attempts, by deck id. */
  listScores(): Promise<Record<string, ScoreSummary>>;
  resetScores(deckId: string): Promise<void>;

  /** Practice answers to explanation cards that have no label yet (optionally for one deck). */
  listLabelCandidates(deckId?: string): Promise<LabelCandidate[]>;
  /** Saves a label (a new answer, or a change to an earlier label of the same answer). */
  saveLabel(input: LabelInput): Promise<LabelSet>;
  listLabels(): Promise<LabelSet>;
  deleteLabel(id: string): Promise<LabelSet>;
  /** The dataset as JSON text, in the format the command-line calibration reads. */
  exportLabels(): Promise<string>;
  /** Scores every labeled answer with the chosen scorer and searches for the best thresholds. Needs at least 10 labeled answers. */
  runCalibration(scorer: "lexical" | "local", constraints?: Partial<CalibrationConstraints>): Promise<CalibrationRun>;
  /** Makes a run's thresholds the ones used when scoring answers. */
  applyCalibration(thresholds: TierThresholds): Promise<SettingsView>;
}

/** Names of every method of WorkbenchApi. The IPC layer accepts only these names. */
export const API_METHODS = [
  "getSettings", "saveSettings", "testLlm", "listDecks", "loadKnowledgeGraph", "exportToObsidian", "listVaultNotes", "loadDeck", "searchWikipedia", "previewDocuments", "startDocumentGeneration", "planGeneration", "startGeneration",
  "cancelJob", "listDrafts", "loadDraft", "deleteDraft", "setReview", "editCard", "previewPublish", "publishDraft", "gitStatus", "validateRepo",
  "checkAnswer", "rateAnswer", "getScores", "listScores", "resetScores",
  "listLabelCandidates", "saveLabel", "listLabels", "deleteLabel", "exportLabels", "runCalibration", "applyCalibration",
] as const satisfies readonly (keyof WorkbenchApi)[];

/* ------------------------------------------------------------------ pure view helpers - */

/** Criteria of the card table's filter bar. Every field is optional; empty means "no restriction". */
export interface CardFilter {
  /** Case-insensitive text searched in prompt, answer, aliases, and key points. */
  query?: string;
  type?: string;
  conceptId?: string;
  llmOnly?: boolean;
  /** Only for drafts: restrict to one review status. */
  status?: ReviewStatus;
}

/**
 * Applies the filter bar. `review` is only needed for the status criterion; cards without a recorded state
 * are treated as their default state, so filtering a freshly loaded draft behaves the same as a saved one.
 */
export function filterCards(cards: readonly Card[], f: CardFilter, review: Readonly<Record<string, ReviewState>> = {}): Card[] {
  const q = f.query?.trim().toLowerCase();
  return cards.filter((c) => {
    if (f.type && c.type !== f.type) return false;
    if (f.conceptId && c.conceptId !== f.conceptId) return false;
    if (f.llmOnly && !isLlmCard(c)) return false;
    if (f.status && (review[c.id] ?? defaultReview(c)).status !== f.status) return false;
    if (q && ![c.prompt, c.answer, ...c.aliases, ...c.rubric].some((t) => t.toLowerCase().includes(q))) return false;
    return true;
  });
}

/** A concept as the concept view draws it. */
export interface ConceptNode {
  id: string;
  title: string;
  /** Prerequisites with their titles. `external` ones point at concepts outside this deck (other decks). */
  prerequisites: { id: string; title: string; external: boolean }[];
  cardCount: number;
  llmCount: number;
}

/**
 * Concepts in learning order (prerequisites first), with card counts. If the prerequisite graph has a cycle
 * (validation reports it separately) the deck's own order is used instead of failing.
 */
export function conceptTree(deck: Deck): ConceptNode[] {
  const byId = new Map<string, Concept>(deck.concepts.map((c) => [c.id, c]));
  let rank: Map<string, number> | null = null;
  try {
    rank = topoRank(deck.concepts);
  } catch {
    rank = null;
  }
  const ordered = rank ? [...deck.concepts].sort((a, b) => (rank!.get(a.id) ?? 0) - (rank!.get(b.id) ?? 0)) : deck.concepts;
  return ordered.map((c) => {
    const own = deck.cards.filter((k) => k.conceptId === c.id);
    return {
      id: c.id,
      title: c.title,
      prerequisites: c.prerequisites.map((p) => ({ id: p, title: byId.get(p)?.title ?? p.replace(/^wiki:/, "").replace(/_/g, " "), external: !byId.has(p) })),
      cardCount: own.length,
      llmCount: own.filter(isLlmCard).length,
    };
  });
}

/** A one-line description of a deck diff, used in the publish confirmation. */
export const describeDiff = (d: PublishPreview["diff"]): string =>
  d ? `+${d.added} added, -${d.removed} removed, ~${d.changed} changed, ${d.unchanged} unchanged` : "new deck";

/** Re-export so the renderer needs a single import for diff-shaped data. */
export type { DeckDiff };
