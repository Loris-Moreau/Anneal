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

const id = z.string().min(1).max(200);
/** A number as the settings form may send it: also NaN, so that "abc" gets the settings' own message instead of a type error. */
const looseNumber = z.union([z.number(), z.nan()]);
const int = (lo: number, hi: number) => z.number().int().min(lo).max(hi);

const GenerateOptions = z.object({
  title: z.string().max(300),
  llm: z.boolean(),
  maxConcepts: int(1, 500).optional(),
  cardsPerConcept: int(1, 8).optional(),
  includeHistory: z.boolean().optional(),
  includeProofs: z.boolean().optional(),
}).strict();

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

const SettingsPatch = z.object({
  decksRepo: z.string().max(2000).nullable().optional(),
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

const CardPatch = z.object({
  prompt: z.string().max(5000).optional(), answer: z.string().max(5000).optional(),
  aliases: z.array(z.string().max(300)).max(30).optional(), rubric: z.array(z.string().max(500)).max(10).optional(),
}).strict();

const answerText = z.string().max(20_000);
const verdict = z.enum(["correct", "partial", "incorrect"]);
const unit = z.number().min(0).max(1);

const LabelInput = z.object({ deckId: id, cardId: id, answer: answerText, covered: z.array(z.boolean()).max(30), attemptId: z.string().max(200).optional() }).strict();
const Constraints = z.object({ maxFalseAccept: unit.optional(), maxFalseReject: unit.optional(), maxMisgrade: unit.optional(), minCoverage: unit.optional() }).strict();
const Thresholds = z.object({ covered: unit, missed: unit, contradiction: unit, confirmOnly: z.boolean() }).strict();

/** The argument list of every WorkbenchApi method, as a schema. A method missing here cannot be called from the page. */
export const API_ARGS: { [K in keyof WorkbenchApi]: z.ZodType<Parameters<WorkbenchApi[K]>> } = {
  getSettings: z.tuple([]),
  saveSettings: z.tuple([SettingsPatch]) as never,
  testLlm: z.tuple([]),
  listDecks: z.tuple([]),
  loadDeck: z.tuple([id]),
  searchWikipedia: z.tuple([z.string().max(300)]),
  previewDocuments: z.tuple([DocumentOptions]) as never,
  startDocumentGeneration: z.tuple([DocumentOptions]) as never,
  planGeneration: z.tuple([GenerateOptions]) as never,
  startGeneration: z.tuple([GenerateOptions]) as never,
  cancelJob: z.tuple([id]),
  listDrafts: z.tuple([]),
  loadDraft: z.tuple([id]),
  deleteDraft: z.tuple([id]),
  setReview: z.tuple([id, z.array(id).max(5000), z.enum(["pending", "approved", "rejected"])]),
  editCard: z.tuple([id, id, CardPatch]) as never,
  previewPublish: z.tuple([id]),
  publishDraft: z.tuple([id]),
  gitStatus: z.tuple([]),
  validateRepo: z.tuple([]),
  checkAnswer: z.tuple([id, id, answerText]),
  rateAnswer: z.tuple([id, id, verdict, z.string().max(200).optional()]) as never,
  getScores: z.tuple([id]),
  listScores: z.tuple([]),
  resetScores: z.tuple([id]),
  listLabelCandidates: z.tuple([id.optional()]).or(z.tuple([])) as never,
  saveLabel: z.tuple([LabelInput]) as never,
  listLabels: z.tuple([]),
  deleteLabel: z.tuple([z.string().min(1).max(500)]),
  exportLabels: z.tuple([]),
  runCalibration: z.tuple([z.enum(["lexical", "local"]), Constraints.optional()]) as never,
  applyCalibration: z.tuple([Thresholds]),
};
