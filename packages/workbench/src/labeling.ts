/**
 * labeling.ts: building a labeled answer set by hand, and calibrating the rubric scorer on it.
 *
 * The rubric scorer decides, per key point, whether an answer covers it. Its thresholds are only trustworthy if they
 * were measured against human judgement. This file keeps the human labels (one file, atomic writes), offers the practice
 * answers that still need a label, and runs the calibration harness from @anneal/scorer over the labeled set.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { sha256Hex, type KeyPointScorer } from "@anneal/core";
import { CalibrationItemSchema, createLexicalScorer, DEFAULT_CONSTRAINTS, formatReport, scoreItems, sweep, truthVerdict, type CalibrationItem } from "@anneal/scorer";
import { loadPublished } from "./library";
import type { ScoreStore } from "./scoring";
import type { CalibrationConstraints, CalibrationRun, LabelCandidate, LabelInput, LabelSet, LabeledAnswer } from "./shared";

/** Validates the labels file. */
const FileSchema = z.object({ version: z.literal(1), items: z.array(CalibrationItemSchema) });

/** Smallest labeled set a calibration run accepts. Far too few for reliable thresholds, but enough to see the shape. */
export const MIN_LABELS = 10;
/** Size at which the report stops warning that the set is small. */
export const COMFORTABLE_LABELS = 60;

/** Keeps the labeled answers in one JSON file. */
export class LabelStore {
  constructor(private readonly file: string) {}

  /** All labeled answers. A missing or unreadable file means none. */
  async load(): Promise<CalibrationItem[]> {
    try {
      return FileSchema.parse(JSON.parse(await readFile(this.file, "utf8"))).items;
    } catch {
      return [];
    }
  }

  private async save(items: CalibrationItem[]): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(`${this.file}.tmp`, JSON.stringify({ version: 1, items }, null, 1));
    await rename(`${this.file}.tmp`, this.file);
  }

  /** Adds an item, or replaces the item with the same id. */
  async upsert(item: CalibrationItem): Promise<void> {
    const all = await this.load();
    const i = all.findIndex((x) => x.id === item.id);
    if (i >= 0) all[i] = item;
    else all.push(item);
    await this.save(all);
  }

  /** Removes an item. Removing one that does not exist is fine. */
  async remove(id: string): Promise<void> {
    await this.save((await this.load()).filter((x) => x.id !== id));
  }
}

/** The dataset with its make-up. */
export function toLabelSet(items: readonly CalibrationItem[]): LabelSet {
  const truth = { all: 0, some: 0, none: 0 };
  for (const i of items) {
    const t = truthVerdict(i.covered);
    truth[t === "correct" ? "all" : t === "partial" ? "some" : "none"]++;
  }
  return { items: items.map(({ id, prompt, reference, rubric, answer, covered, source }): LabeledAnswer => ({ id, prompt, reference, rubric, answer, covered, source })), truth };
}

/** What the labeling service needs from the rest of the workbench. */
export interface CalibrationDeps {
  labels: LabelStore;
  scores: ScoreStore;
  repo(): Promise<string>;
  /** The deck ids that have practice attempts. */
  deckIds(): Promise<string[]>;
  /** Loads the local models (used for scorer "local"). */
  localScorer(): Promise<KeyPointScorer>;
}

/** Labeling and calibration. */
export class CalibrationService {
  constructor(private readonly d: CalibrationDeps) {}

  /** Item id of an answer: the same attempt (or the same text for a card) always gives the same id. */
  private itemId(deckId: string, cardId: string, answer: string, attemptId?: string): string {
    return `${deckId}/${cardId}/${attemptId ?? sha256Hex(answer).slice(0, 10)}`;
  }

  /** Practice answers to explanation cards that nobody has labeled yet. Decks that can no longer be read are skipped. */
  async candidates(deckId?: string): Promise<LabelCandidate[]> {
    const labeled = new Set((await this.d.labels.load()).map((i) => i.id));
    const out: LabelCandidate[] = [];
    for (const id of deckId ? [deckId] : await this.d.deckIds()) {
      let deck;
      try {
        deck = (await loadPublished(await this.d.repo(), id)).deck;
      } catch {
        continue;
      }
      for (const a of await this.d.scores.load(id)) {
        const card = deck.cards.find((c) => c.id === a.cardId);
        const itemId = this.itemId(id, a.cardId, a.answer, a.id);
        if (!card || card.rubric.length === 0 || !a.answer.trim() || labeled.has(itemId)) continue;
        out.push({ id: itemId, deckId: id, deckTitle: deck.meta.title, cardId: card.id, prompt: card.prompt, reference: card.answer, rubric: card.rubric, answer: a.answer });
      }
    }
    return out;
  }

  /**
   * Saves a human label for an answer.
   * @throws if the card has no key points, the answer is empty, or `covered` does not have one entry per key point
   */
  async save(input: LabelInput): Promise<LabelSet> {
    const { deck } = await loadPublished(await this.d.repo(), input.deckId);
    const card = deck.cards.find((c) => c.id === input.cardId);
    if (!card) throw new Error(`unknown card ${input.cardId}`);
    if (card.rubric.length === 0) throw new Error("This card has no key points: only explanation cards can be labeled.");
    if (!input.answer.trim()) throw new Error("The answer is empty.");
    if (input.covered.length !== card.rubric.length) throw new Error(`Mark each of the ${card.rubric.length} key points as covered or not.`);
    await this.d.labels.upsert({
      id: this.itemId(input.deckId, input.cardId, input.answer, input.attemptId),
      prompt: card.prompt, reference: card.answer, rubric: card.rubric, answer: input.answer.trim(), covered: input.covered, source: "human",
    });
    return this.list();
  }

  /** The labeled dataset. */
  async list(): Promise<LabelSet> {
    return toLabelSet(await this.d.labels.load());
  }

  /** Deletes a label. */
  async remove(id: string): Promise<LabelSet> {
    await this.d.labels.remove(id);
    return this.list();
  }

  /** The dataset as JSON lines, one item per line: the format `anneal calibrate` reads. */
  async export(): Promise<string> {
    return (await this.d.labels.load()).map((i) => JSON.stringify(i)).join("\n") + "\n";
  }

  /**
   * Scores the labeled answers with the chosen scorer and searches for thresholds that settle many answers without
   * unearned credit. The recommended thresholds are only as good as the set: the report says how big it is.
   * @throws if there are fewer than MIN_LABELS labeled answers, or the local models cannot load
   */
  async run(scorer: "lexical" | "local", partial: Partial<CalibrationConstraints> = {}): Promise<CalibrationRun> {
    const items = await this.d.labels.load();
    if (items.length < MIN_LABELS) throw new Error(`Label at least ${MIN_LABELS} answers first (you have ${items.length}). Around ${COMFORTABLE_LABELS} gives usable thresholds.`);
    const constraints = { ...DEFAULT_CONSTRAINTS, ...partial };
    const table = await scoreItems(items, scorer === "lexical" ? createLexicalScorer() : await this.d.localScorer());
    const result = await sweep(items, table, constraints);
    const warnings: string[] = [];
    if (items.length < COMFORTABLE_LABELS) warnings.push(`Only ${items.length} labeled answers: the thresholds are rough. Aim for ${COMFORTABLE_LABELS} or more.`);
    if (new Set(items.map((i) => i.prompt)).size < 5) warnings.push("The answers cover fewer than 5 different questions: the thresholds may not carry over to other cards.");
    if (!result.best) warnings.push("No setting met the limits: this scorer is not accurate enough yet. Keep rating answers yourself, or label more.");
    const b = result.best;
    return {
      scorer, datasetSize: items.length, warnings, report: formatReport(items, table, result, constraints, scorer),
      best: b ? { covered: b.cfg.covered, missed: b.cfg.missed, contradiction: b.cfg.contradiction, confirmOnly: !!b.cfg.confirmOnly, settled: b.coverage, falseAccept: b.falseAccept, falseReject: b.falseReject, misgrade: b.misgrade } : null,
    };
  }
}
