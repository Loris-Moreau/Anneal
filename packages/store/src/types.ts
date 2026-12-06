/**
 * types.ts: what a learner's device remembers, and the interface every store implements.
 *
 * A learner's data is kept apart from decks' content: the decks they added, the scheduling state of each card, the log
 * of every review, and a few settings. Three stores implement the same interface (memory, IndexedDB for browsers, a JSON
 * file for Node), and one contract test suite runs against all of them, so they cannot drift apart.
 */
import type { CardState, Deck, ReviewLog } from "@anneal/core";

/** A deck the learner added, with where it came from. */
export interface DeckRecord {
  deck: Deck;
  addedAt: string;
  /** "registry": downloaded from the deck repository; "file": opened from files on this device. */
  origin: { kind: "registry" | "file"; ref: string };
}

/** A review with the deck it belongs to. */
export type ReviewRecord = ReviewLog & { deckId: string };

/** Summary of what an import did. */
export interface ImportResult {
  decks: number;
  states: number;
  reviews: number;
}

/** Settings whose name starts with this are never exported or imported (API keys and the like). */
export const SECRET_PREFIX = "secret.";

/** Persistent storage for one learner. All methods are asynchronous so browser and file stores share one shape. */
export interface LearnerStore {
  /** Decks the learner added, sorted by title. */
  listDecks(): Promise<DeckRecord[]>;
  getDeck(id: string): Promise<DeckRecord | null>;
  /** Adds a deck, or replaces the deck with the same id (an update). Card states are kept. */
  putDeck(record: DeckRecord): Promise<void>;
  /** Removes a deck together with its card states and reviews. */
  deleteDeck(id: string): Promise<void>;

  /** Scheduling state of the deck's cards that have been seen, by card id. */
  getStates(deckId: string): Promise<Map<string, CardState>>;
  /**
   * Records a review: stores the new card state and appends the log, together. Either both are saved or neither, so a
   * crash cannot leave a review counted without its schedule (or the other way round).
   */
  recordReview(deckId: string, state: CardState, log: ReviewLog): Promise<void>;
  /** Reviews, oldest first, optionally for one deck and from a time on (ISO string, inclusive). */
  listReviews(deckId?: string, since?: string): Promise<ReviewRecord[]>;

  getSetting<T = unknown>(key: string): Promise<T | undefined>;
  setSetting(key: string, value: unknown): Promise<void>;

  /** Everything except secrets, as one validated object that can be saved to a file. */
  exportBackup(): Promise<Backup>;
  /**
   * Loads a backup. "merge" adds to what is there (newer card states win, reviews are not duplicated, existing settings
   * are kept); "replace" clears the store first.
   */
  importBackup(backup: Backup, mode: "merge" | "replace"): Promise<ImportResult>;
}

/** The backup format. Version 1. */
export interface Backup {
  version: 1;
  exportedAt: string;
  decks: DeckRecord[];
  states: { deckId: string; state: CardState }[];
  reviews: ReviewRecord[];
  settings: Record<string, unknown>;
}
