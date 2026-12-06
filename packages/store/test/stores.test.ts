import "fake-indexeddb/auto";
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { IndexedDbStore, MemoryStore, parseBackup } from "../src";
import { JsonFileStore } from "../src/node";
import { deck, record, reviewed, storeContract } from "./contract";

storeContract("MemoryStore", async () => ({ store: new MemoryStore() }));

storeContract("IndexedDbStore", async () => {
  const factory = new IDBFactory(); // a new, empty browser database for each test
  return { store: new IndexedDbStore("anneal-test", factory), reopen: async () => new IndexedDbStore("anneal-test", factory) };
});

storeContract("JsonFileStore", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "store-")), "nested", "learner.json");
  return { store: await JsonFileStore.open(file), reopen: () => JsonFileStore.open(file) };
});

describe("JsonFileStore", () => {
  it("writes atomically (no temp file left), starts empty when the file is missing, and refuses a corrupt file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "store-"));
    const file = join(dir, "learner.json");
    const store = await JsonFileStore.open(file);
    expect(await store.listDecks()).toEqual([]);
    await store.putDeck(record("a"));
    expect((await readdir(dir)).sort()).toEqual(["learner.json"]);
    await writeFile(file, "{broken");
    await expect(JsonFileStore.open(file)).rejects.toThrow(/could not read/);
  });
});

describe("parseBackup", () => {
  it("accepts a valid backup, drops secrets, and names the first problem otherwise", () => {
    const ok = { version: 1, exportedAt: "x", decks: [record("a")], states: [], reviews: [], settings: { "secret.k": 1, fine: 2 } };
    expect(parseBackup(ok).settings).toEqual({ fine: 2 });
    expect(() => parseBackup(null)).toThrow(/not an Anneal backup/);
    expect(() => parseBackup({ ...ok, decks: [{ deck: { meta: {} }, addedAt: "x", origin: { kind: "file", ref: "r" } }] })).toThrow(/decks\.0\.deck/);
    expect(() => parseBackup({ ...ok, reviews: [{ cardId: "c", rating: 9, reviewedAt: "x", gradedBy: "self", deckId: "a" }] })).toThrow(/reviews\.0\.rating/);
  });
  it("is what the contract helpers produce", () => {
    expect(deck("z").cards).toHaveLength(2);
    expect(reviewed("c", "2026-01-01T00:00:00Z").state.reps).toBe(1);
  });
});
