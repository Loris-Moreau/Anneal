/**
 * schemas.ts: the shape of every argument the UI may send, checked at the IPC boundary.
 *
 * The renderer is not fully trusted: a bug or a compromised page could send anything. Every call from the page is
 * checked here before it reaches the workbench: known keys only, bounded lengths, bounded numbers, known enum values.
 * The service then applies its own, more specific rules (for example which settings values are allowed).
 */
import { z } from "zod";
import { OPEN_LICENSES } from "@anneal/core";
import type { WorkbenchApi } from "./shared";

/** An id of a deck, card, draft or job: a non-empty string of bounded length. */
const id = z.string().min(1).max(200);
/** A number as the settings form may send it: also NaN, so that "abc" gets the settings' own message instead of a type error. */
const looseNumber = z.union([z.number(), z.nan()]);
/** A whole number within bounds. */
const int = (lo: number, hi: number) => z.number().int().min(lo).max(hi);

/** Arguments for planning or starting a Wikipedia generation. */
const GenerateOptions = z.object({
  title: z.string().max(300),
  llm: z.boolean(),
  maxConcepts: int(1, 500).optional(),
  cardsPerConcept: int(1, 8).optional(),
  includeHistory: z.boolean().optional(),
  includeProofs: z.boolean().optional(),
}).strict();

/** Arguments for previewing or starting a deck from documents. */
const DocumentOptions = z.object({
  files: z.array(z.string().min(1).max(2000)).max(200),
  title: z.string().max(300),
  license: z.string().refine((l) => l === "private" || (OPEN_LICENSES as readonly string[]).includes(l), "unknown license"),
  llm: z.boolean(),
  prerequisites: z.enum(["none", "sequence", "model"]),
  maxConcepts: int(1, 500).optional(),
  cardsPerConcept: int(1, 8).optional(),
  maxChunkWords: int(100, 5000).optional(),
}).strict();

/** A partial update of the settings. Values are checked again, more specifically, when they are applied. */
const SettingsPatch = z.object({
  decksRepo: z.string().max(2000).nullable().optional(),
  obsidianVault: z.string().max(2000).nullable().optional(),
  userAgent: z.string().max(300).optional(),
  maxConcepts: looseNumber.optional(),
  cardsPerConcept: looseNumber.optional(),
  llm: z.object({
    provider: z.string().max(50).optional(), baseUrl: z.string().max(500).optional(), model: z.string().max(200).optional(), rpm: looseNumber.optional(),
    jsonMode: z.string().max(20).optional(), reasoningEffort: z.string().max(20).optional(), temperature: looseNumber.nullable().optional(),
  }).strict().optional(),
  scoring: z.object({
    localModels: z.boolean().optional(), llmJudge: z.boolean().optional(), lexical: z.boolean().optional(), confirmOnly: z.boolean().optional(),
    missedThreshold: looseNumber.optional(), coveredThreshold: looseNumber.optional(), contradictionThreshold: looseNumber.optional(),
  }).strict().optional(),
  apiKey: z.string().max(500).nullable().optional(),
}).strict();

/** The fields of a card that may be edited. */
const CardPatch = z.object({
  prompt: z.string().max(5000).optional(), answer: z.string().max(5000).optional(),
  aliases: z.array(z.string().max(300)).max(30).optional(), rubric: z.array(z.string().max(500)).max(10).optional(),
}).strict();

/** A typed answer: bounded, so a huge paste cannot become a huge model prompt. */
const answerText = z.string().max(20_000);
/** A rating the learner gives an answer. */
const verdict = z.enum(["correct", "partial", "incorrect"]);
/** A number from 0 to 1. */
const unit = z.number().min(0).max(1);

/** A human label for an answer. */
const LabelInput = z.object({ deckId: id, cardId: id, answer: answerText, covered: z.array(z.boolean()).max(30), attemptId: z.string().max(200).optional() }).strict();
/** Limits for a calibration run. */
const Constraints = z.object({ maxFalseAccept: unit.optional(), maxFalseReject: unit.optional(), maxMisgrade: unit.optional(), minCoverage: unit.optional() }).strict();
/** Settings of the rubric scorer to apply. */
const Thresholds = z.object({ covered: unit, missed: unit, contradiction: unit, confirmOnly: z.boolean() }).strict();

/** The argument list of every WorkbenchApi method, as a schema. A method missing here cannot be called from the page. */
export const API_ARGS: Record<keyof WorkbenchApi, z.ZodTypeAny> = {
  getSettings: z.tuple([]),
  saveSettings: z.tuple([SettingsPatch]),
  testLlm: z.tuple([]),
  listDecks: z.tuple([]),
  exportToObsidian: z.tuple([id, z.enum(["published", "draft"])]),
  listVaultNotes: z.tuple([]),
  loadKnowledgeGraph: z.tuple([z.object({ drafts: z.boolean() }).strict()]),
  loadDeck: z.tuple([id]),
  searchWikipedia: z.tuple([z.string().max(300)]),
  previewDocuments: z.tuple([DocumentOptions]),
  startDocumentGeneration: z.tuple([DocumentOptions]),
  planGeneration: z.tuple([GenerateOptions]),
  startGeneration: z.tuple([GenerateOptions]),
  cancelJob: z.tuple([id]),
  listDrafts: z.tuple([]),
  loadDraft: z.tuple([id]),
  deleteDraft: z.tuple([id]),
  setReview: z.tuple([id, z.array(id).max(5000), z.enum(["pending", "approved", "rejected"])]),
  editCard: z.tuple([id, id, CardPatch]),
  previewPublish: z.tuple([id]),
  publishDraft: z.tuple([id]),
  gitStatus: z.tuple([]),
  validateRepo: z.tuple([]),
  checkAnswer: z.tuple([id, id, answerText]),
  rateAnswer: z.tuple([id, id, verdict, z.string().max(200).optional()]),
  getScores: z.tuple([id]),
  listScores: z.tuple([]),
  resetScores: z.tuple([id]),
  listLabelCandidates: z.tuple([id.optional()]).or(z.tuple([])),
  saveLabel: z.tuple([LabelInput]),
  listLabels: z.tuple([]),
  deleteLabel: z.tuple([z.string().min(1).max(500)]),
  exportLabels: z.tuple([]),
  runCalibration: z.tuple([z.enum(["lexical", "local"]), Constraints.optional()]),
  applyCalibration: z.tuple([Thresholds]),
};
