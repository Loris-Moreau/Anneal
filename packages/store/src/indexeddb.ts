/**
 * indexeddb.ts: the store for web browsers, on IndexedDB.
 *
 * Object stores: decks (by id), states (by deck and card), reviews (auto-numbered, indexed by deck), settings (by key).
 * `recordReview` writes the state and the review in one transaction. The database name is a parameter so tests and
 * several profiles can coexist.
 */
import type { CardState, ReviewLog } from "@anneal/core";
import { newerState, parseBackup, reviewKey } from "./backup";
import { SECRET_PREFIX, type Backup, type DeckRecord, type ImportResult, type LearnerStore, type ReviewRecord } from "./types";

/** Wraps a request in a promise. */
const wrap = <T>(req: IDBRequest<T>): Promise<T> => new Promise((res, rej) => ((req.onsuccess = () => res(req.result)), (req.onerror = () => rej(req.error))));

/** Resolves when a transaction has committed, rejects if it aborted. */
const done = (tx: IDBTransaction): Promise<void> => new Promise((res, rej) => ((tx.oncomplete = () => res()), (tx.onerror = () => rej(tx.error)), (tx.onabort = () => rej(tx.error ?? new Error("transaction aborted")))));

/** A store in a browser database. */
export class IndexedDbStore implements LearnerStore {
  private db: Promise<IDBDatabase> | null = null;

  /** @param name database name
   *  @param factory the IndexedDB factory (the browser's, or a fake in tests) */
  constructor(private readonly name = "anneal", private readonly factory: IDBFactory = indexedDB) {}

  /** Opens (and on first use creates) the database. */
  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((res, rej) => {
      const req = this.factory.open(this.name, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore("decks", { keyPath: "id" });
        db.createObjectStore("states", { keyPath: ["deckId", "cardId"] });
        db.createObjectStore("reviews", { autoIncrement: true }).createIndex("byDeck", "deckId");
        db.createObjectStore("settings", { keyPath: "key" });
      };
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    return this.db;
  }

  /** Runs `fn` in a transaction over the given stores and waits for it to commit. */
  private async tx<T>(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => Promise<T> | T): Promise<T> {
    const t = (await this.open()).transaction(stores, mode);
    const finished = done(t);
    const out = await fn(t);
    await finished;
    return out;
  }

  async listDecks(): Promise<DeckRecord[]> {
    const rows = await this.tx(["decks"], "readonly", (t) => wrap(t.objectStore("decks").getAll()));
    return (rows as { id: string; rec: DeckRecord }[]).map((r) => r.rec).sort((a, b) => a.deck.meta.title.localeCompare(b.deck.meta.title));
  }
  async getDeck(id: string): Promise<DeckRecord | null> {
    const row = (await this.tx(["decks"], "readonly", (t) => wrap(t.objectStore("decks").get(id)))) as { rec: DeckRecord } | undefined;
    return row?.rec ?? null;
  }
  async putDeck(record: DeckRecord): Promise<void> {
    await this.tx(["decks"], "readwrite", (t) => void t.objectStore("decks").put({ id: record.deck.meta.id, rec: record }));
  }
  async deleteDeck(id: string): Promise<void> {
    await this.tx(["decks", "states", "reviews"], "readwrite", async (t) => {
      t.objectStore("decks").delete(id);
      t.objectStore("states").delete(IDBKeyRange.bound([id, ""], [id, "\uffff"]));
      const keys = await wrap(t.objectStore("reviews").index("byDeck").getAllKeys(id));
      for (const k of keys) t.objectStore("reviews").delete(k as IDBValidKey);
    });
  }
  async getStates(deckId: string): Promise<Map<string, CardState>> {
    const rows = (await this.tx(["states"], "readonly", (t) => wrap(t.objectStore("states").getAll(IDBKeyRange.bound([deckId, ""], [deckId, "\uffff"]))))) as { deckId: string; cardId: string; state: CardState }[];
    return new Map(rows.map((r) => [r.cardId, r.state]));
  }
  async recordReview(deckId: string, state: CardState, log: ReviewLog): Promise<void> {
    await this.tx(["states", "reviews"], "readwrite", (t) => {
      t.objectStore("states").put({ deckId, cardId: state.cardId, state });
      t.objectStore("reviews").add({ ...log, deckId });
    });
  }
  async listReviews(deckId?: string, since?: string): Promise<ReviewRecord[]> {
    const rows = (await this.tx(["reviews"], "readonly", (t) => (deckId ? wrap(t.objectStore("reviews").index("byDeck").getAll(deckId)) : wrap(t.objectStore("reviews").getAll())))) as ReviewRecord[];
    return rows.filter((r) => !since || r.reviewedAt >= since).sort((a, b) => a.reviewedAt.localeCompare(b.reviewedAt));
  }
  async getSetting<T = unknown>(key: string): Promise<T | undefined> {
    const row = (await this.tx(["settings"], "readonly", (t) => wrap(t.objectStore("settings").get(key)))) as { value: T } | undefined;
    return row?.value;
  }
  async setSetting(key: string, value: unknown): Promise<void> {
    await this.tx(["settings"], "readwrite", (t) => void t.objectStore("settings").put({ key, value }));
  }

  async exportBackup(): Promise<Backup> {
    const [decks, reviews] = await Promise.all([this.listDecks(), this.listReviews()]);
    const [states, settings] = await this.tx(["states", "settings"], "readonly", async (t) => [
      (await wrap(t.objectStore("states").getAll())) as { deckId: string; state: CardState }[],
      (await wrap(t.objectStore("settings").getAll())) as { key: string; value: unknown }[],
    ] as const);
    return {
      version: 1, exportedAt: new Date().toISOString(), decks,
      states: states.map(({ deckId, state }) => ({ deckId, state })), reviews,
      settings: Object.fromEntries(settings.filter((s) => !s.key.startsWith(SECRET_PREFIX)).map((s) => [s.key, s.value])),
    };
  }

  async importBackup(input: Backup, mode: "merge" | "replace"): Promise<ImportResult> {
    const b = parseBackup(input);
    const have = new Set<string>();
    if (mode === "replace") {
      await this.tx(["decks", "states", "reviews", "settings"], "readwrite", async (t) => {
        for (const s of ["decks", "states", "reviews"]) t.objectStore(s).clear();
        const rows = (await wrap(t.objectStore("settings").getAll())) as { key: string }[];
        for (const r of rows) if (!r.key.startsWith(SECRET_PREFIX)) t.objectStore("settings").delete(r.key);
      });
    } else for (const r of await this.listReviews()) have.add(reviewKey(r));
    const added = b.reviews.filter((r) => !have.has(reviewKey(r)));
    await this.tx(["decks", "states", "reviews", "settings"], "readwrite", async (t) => {
      for (const d of b.decks) t.objectStore("decks").put({ id: d.deck.meta.id, rec: d });
      for (const { deckId, state } of b.states) {
        const mine = (await wrap(t.objectStore("states").get([deckId, state.cardId]))) as { state: CardState } | undefined;
        t.objectStore("states").put({ deckId, cardId: state.cardId, state: mine ? newerState(mine.state, state) : state });
      }
      for (const r of added) t.objectStore("reviews").add(r);
      for (const [key, value] of Object.entries(b.settings)) {
        if (mode === "replace" || (await wrap(t.objectStore("settings").get(key))) === undefined) t.objectStore("settings").put({ key, value });
      }
    });
    return { decks: b.decks.length, states: b.states.length, reviews: added.length };
  }
}
