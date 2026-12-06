/** One test suite that every LearnerStore implementation must pass. */
import { describe, expect, it } from "vitest";
import { createScheduler, DeckSchema, type CardState, type Deck } from "@anneal/core";
import { SECRET_PREFIX, type DeckRecord, type LearnerStore } from "../src";

export const deck = (id: string, title = id): Deck =>
  DeckSchema.parse({
    meta: { id, title, source: { kind: "wikipedia", ref: title }, license: "CC-BY-SA-4.0", pipelineVersion: "t" },
    concepts: [{ id: `${id}:c`, title: "C", prerequisites: [] }],
    cards: [{ id: `${id}_1`, conceptId: `${id}:c`, type: "cloze", prompt: "A is [...].", answer: "x" }, { id: `${id}_2`, conceptId: `${id}:c`, type: "cloze", prompt: "B is [...].", answer: "y" }],
  });
export const record = (id: string, title = id): DeckRecord => ({ deck: deck(id, title), addedAt: "2026-01-01T00:00:00.000Z", origin: { kind: "registry", ref: "Owner/Repo@v1" } });

const sched = createScheduler({ enableFuzz: false });
/** A reviewed state for a card at the given time. */
export const reviewed = (cardId: string, at: string): { state: CardState; log: ReturnType<typeof sched.review>["log"] } => {
  const now = new Date(at);
  const { state, log } = sched.review(sched.newState(cardId, now), 3, now, { gradedBy: "self" });
  return { state, log };
};

/** Runs the contract against a store. `fresh` returns a new empty store; `reopen` (optional) returns a new instance over the same data. */
export function storeContract(name: string, fresh: () => Promise<{ store: LearnerStore; reopen?: () => Promise<LearnerStore> }>) {
  describe(`${name}: decks`, () => {
    it("adds, lists sorted by title, gets, updates in place, and deletes with everything that belongs to the deck", async () => {
      const { store } = await fresh();
      await store.putDeck(record("b", "Beta"));
      await store.putDeck(record("a", "Alpha"));
      expect((await store.listDecks()).map((d) => d.deck.meta.id)).toEqual(["a", "b"]);
      expect((await store.getDeck("a"))!.origin).toEqual({ kind: "registry", ref: "Owner/Repo@v1" });
      expect(await store.getDeck("nope")).toBeNull();

      const r = reviewed("a_1", "2026-02-01T10:00:00Z");
      await store.recordReview("a", r.state, r.log);
      await store.putDeck({ ...record("a", "Alpha v2"), addedAt: "2026-03-01T00:00:00.000Z" }); // an update keeps the learner's progress
      expect((await store.listDecks())[0]!.deck.meta.title).toBe("Alpha v2");
      expect((await store.getStates("a")).size).toBe(1);

      await store.deleteDeck("a");
      expect(await store.getDeck("a")).toBeNull();
      expect((await store.getStates("a")).size).toBe(0);
      expect(await store.listReviews("a")).toEqual([]);
      expect((await store.listDecks()).map((d) => d.deck.meta.id)).toEqual(["b"]);
    });
  });

  describe(`${name}: reviews and card states`, () => {
    it("stores the state with the review, replaces a card's state on a later review, and keeps decks apart", async () => {
      const { store } = await fresh();
      await store.putDeck(record("a"));
      await store.putDeck(record("b"));
      const first = reviewed("a_1", "2026-02-01T10:00:00Z");
      await store.recordReview("a", first.state, first.log);
      const later = reviewed("a_1", "2026-02-09T10:00:00Z");
      await store.recordReview("a", later.state, later.log);
      const other = reviewed("b_1", "2026-02-02T10:00:00Z");
      await store.recordReview("b", other.state, other.log);
      const states = await store.getStates("a");
      expect([...states.keys()]).toEqual(["a_1"]);
      expect(states.get("a_1")).toEqual(later.state);
      expect((await store.getStates("b")).get("b_1")).toEqual(other.state);
      expect((await store.getStates("c")).size).toBe(0);
    });

    it("lists reviews oldest first, for one deck or all, and from a time on", async () => {
      const { store } = await fresh();
      await store.putDeck(record("a"));
      await store.putDeck(record("b"));
      for (const [deckId, card, at] of [["a", "a_1", "2026-02-03T00:00:00Z"], ["b", "b_1", "2026-02-01T00:00:00Z"], ["a", "a_2", "2026-02-02T00:00:00Z"]] as const) {
        const r = reviewed(card, at);
        await store.recordReview(deckId, r.state, r.log);
      }
      expect((await store.listReviews()).map((r) => r.cardId)).toEqual(["b_1", "a_2", "a_1"]);
      expect((await store.listReviews("a")).map((r) => r.cardId)).toEqual(["a_2", "a_1"]);
      expect((await store.listReviews(undefined, "2026-02-02T00:00:00.000Z")).map((r) => r.cardId)).toEqual(["a_2", "a_1"]);
      expect((await store.listReviews("a"))[0]).toMatchObject({ deckId: "a", rating: 3, gradedBy: "self" });
    });
  });

  describe(`${name}: settings`, () => {
    it("stores values of any JSON type and returns undefined for a missing key", async () => {
      const { store } = await fresh();
      expect(await store.getSetting("x")).toBeUndefined();
      await store.setSetting("newPerDay", 20);
      await store.setSetting("llm", { provider: "gemini", model: "m" });
      await store.setSetting("newPerDay", 25);
      expect(await store.getSetting("newPerDay")).toBe(25);
      expect(await store.getSetting("llm")).toEqual({ provider: "gemini", model: "m" });
    });
  });

  describe(`${name}: backup`, () => {
    const fill = async (store: LearnerStore) => {
      await store.putDeck(record("a", "Alpha"));
      const r = reviewed("a_1", "2026-02-01T10:00:00Z");
      await store.recordReview("a", r.state, r.log);
      await store.setSetting("newPerDay", 20);
      await store.setSetting(`${SECRET_PREFIX}apiKey`, "SECRET");
      return r;
    };

    it("exports everything except secrets, and a fresh store restores it exactly", async () => {
      const a = (await fresh()).store;
      const r = await fill(a);
      const backup = await a.exportBackup();
      expect(JSON.stringify(backup)).not.toContain("SECRET");
      expect(backup).toMatchObject({ version: 1, decks: [expect.anything()], states: [{ deckId: "a", state: r.state }], reviews: [{ deckId: "a" }], settings: { newPerDay: 20 } });
      const b = (await fresh()).store;
      expect(await b.importBackup(JSON.parse(JSON.stringify(backup)), "replace")).toEqual({ decks: 1, states: 1, reviews: 1 });
      expect((await b.getStates("a")).get("a_1")).toEqual(r.state);
      expect(await b.getSetting("newPerDay")).toBe(20);
      expect((await b.listDecks())[0]!.deck.meta.title).toBe("Alpha");
    });

    it("merging twice duplicates nothing, keeps the newer card state, and keeps existing settings", async () => {
      const a = (await fresh()).store;
      await fill(a);
      const backup = await a.exportBackup();
      const b = (await fresh()).store;
      await b.putDeck(record("a", "Alpha"));
      const newer = reviewed("a_1", "2026-03-01T10:00:00Z");
      await b.recordReview("a", newer.state, newer.log); // this device reviewed the card more recently than the backup
      await b.setSetting("newPerDay", 5);
      await b.importBackup(backup, "merge");
      const again = await b.importBackup(backup, "merge");
      expect(again.reviews).toBe(0);
      expect((await b.listReviews("a")).length).toBe(2); // the backup's review and this device's own
      expect((await b.getStates("a")).get("a_1")).toEqual(newer.state);
      expect(await b.getSetting("newPerDay")).toBe(5);
    });

    it("replace clears the store but keeps this device's secrets, and a bad backup changes nothing", async () => {
      const { store } = await fresh();
      await fill(store);
      await expect(store.importBackup({ version: 2 } as never, "replace")).rejects.toThrow(/not an Anneal backup/);
      expect((await store.listDecks()).length).toBe(1);
      const empty = { version: 1 as const, exportedAt: "2026-01-01T00:00:00Z", decks: [], states: [], reviews: [], settings: {} };
      await store.importBackup(empty, "replace");
      expect(await store.listDecks()).toEqual([]);
      expect(await store.listReviews()).toEqual([]);
      expect(await store.getSetting(`${SECRET_PREFIX}apiKey`)).toBe("SECRET");
      expect(await store.getSetting("newPerDay")).toBeUndefined();
    });

    it("refuses a secret smuggled into a backup", async () => {
      const { store } = await fresh();
      const sneaky = { version: 1 as const, exportedAt: "2026-01-01T00:00:00Z", decks: [], states: [], reviews: [], settings: { [`${SECRET_PREFIX}apiKey`]: "EVIL", ok: 1 } };
      await store.importBackup(sneaky, "merge");
      expect(await store.getSetting(`${SECRET_PREFIX}apiKey`)).toBeUndefined();
      expect(await store.getSetting("ok")).toBe(1);
    });
  });

  describe(`${name}: persistence`, () => {
    it("keeps data when the store is opened again", async () => {
      const { store, reopen } = await fresh();
      if (!reopen) return;
      await store.putDeck(record("a"));
      const r = reviewed("a_1", "2026-02-01T10:00:00Z");
      await store.recordReview("a", r.state, r.log);
      await store.setSetting("k", "v");
      const again = await reopen();
      expect((await again.listDecks()).map((d) => d.deck.meta.id)).toEqual(["a"]);
      expect((await again.getStates("a")).get("a_1")).toEqual(r.state);
      expect(await again.listReviews()).toHaveLength(1);
      expect(await again.getSetting("k")).toBe("v");
    });
  });
}
