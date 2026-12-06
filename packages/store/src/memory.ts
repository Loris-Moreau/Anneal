/**
 * memory.ts: a store that keeps everything in memory. For tests, and as the base the JSON-file store builds on.
 */
import type { CardState, ReviewLog } from "@anneal/core";
import { newerState, parseBackup, reviewKey } from "./backup";
import { SECRET_PREFIX, type Backup, type DeckRecord, type ImportResult, type LearnerStore, type ReviewRecord } from "./types";

/** The data held by a memory store, in a shape that serializes to JSON. */
export interface MemoryData {
  decks: Record<string, DeckRecord>;
  /** deck id -> card id -> state */
  states: Record<string, Record<string, CardState>>;
  reviews: ReviewRecord[];
  settings: Record<string, unknown>;
}

/** An empty data set. */
export const emptyData = (): MemoryData => ({ decks: {}, states: {}, reviews: [], settings: {} });

/** A store over a plain object. Subclasses override `persist` to save after every change. */
export class MemoryStore implements LearnerStore {
  constructor(protected data: MemoryData = emptyData()) {}

  /** Called after every change. Does nothing here. */
  protected async persist(): Promise<void> {}

  async listDecks() {
    return Object.values(this.data.decks).sort((a, b) => a.deck.meta.title.localeCompare(b.deck.meta.title));
  }
  async getDeck(id: string) {
    return this.data.decks[id] ?? null;
  }
  async putDeck(record: DeckRecord) {
    this.data.decks[record.deck.meta.id] = record;
    await this.persist();
  }
  async deleteDeck(id: string) {
    delete this.data.decks[id];
    delete this.data.states[id];
    this.data.reviews = this.data.reviews.filter((r) => r.deckId !== id);
    await this.persist();
  }
  async getStates(deckId: string) {
    return new Map(Object.entries(this.data.states[deckId] ?? {}));
  }
  async recordReview(deckId: string, state: CardState, log: ReviewLog) {
    (this.data.states[deckId] ??= {})[state.cardId] = state;
    this.data.reviews.push({ ...log, deckId });
    await this.persist();
  }
  async listReviews(deckId?: string, since?: string) {
    return this.data.reviews.filter((r) => (!deckId || r.deckId === deckId) && (!since || r.reviewedAt >= since)).sort((a, b) => a.reviewedAt.localeCompare(b.reviewedAt));
  }
  async getSetting<T = unknown>(key: string) {
    return this.data.settings[key] as T | undefined;
  }
  async setSetting(key: string, value: unknown) {
    this.data.settings[key] = value;
    await this.persist();
  }

  async exportBackup(): Promise<Backup> {
    return {
      version: 1, exportedAt: new Date().toISOString(), decks: await this.listDecks(),
      states: Object.entries(this.data.states).flatMap(([deckId, m]) => Object.values(m).map((state) => ({ deckId, state }))),
      reviews: await this.listReviews(),
      settings: Object.fromEntries(Object.entries(this.data.settings).filter(([k]) => !k.startsWith(SECRET_PREFIX))),
    };
  }

  async importBackup(input: Backup, mode: "merge" | "replace"): Promise<ImportResult> {
    const b = parseBackup(input); // never trust the shape, even of our own export
    if (mode === "replace") {
      const keep = Object.fromEntries(Object.entries(this.data.settings).filter(([k]) => k.startsWith(SECRET_PREFIX)));
      this.data = { ...emptyData(), settings: keep }; // secrets stay: a restore must not log you out of your model provider
    }
    for (const d of b.decks) this.data.decks[d.deck.meta.id] = d;
    for (const { deckId, state } of b.states) {
      const mine = (this.data.states[deckId] ??= {});
      mine[state.cardId] = mine[state.cardId] ? newerState(mine[state.cardId]!, state) : state;
    }
    const have = new Set(this.data.reviews.map(reviewKey));
    const added = b.reviews.filter((r) => !have.has(reviewKey(r)));
    this.data.reviews.push(...added);
    for (const [k, v] of Object.entries(b.settings)) if (mode === "replace" || !(k in this.data.settings)) this.data.settings[k] = v;
    await this.persist();
    return { decks: b.decks.length, states: b.states.length, reviews: added.length };
  }
}
