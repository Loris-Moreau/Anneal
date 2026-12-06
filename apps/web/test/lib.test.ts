import { describe, expect, it, vi } from "vitest";
import { DeckSchema, serializeDeck, type CardState } from "@anneal/core";
import { MemoryStore } from "@anneal/store";
import { deckFromFiles, downloadDeck, loadIndex } from "../src/lib/repo";
import { makeJudge } from "../src/lib/judge";
import { DEFAULT_STUDY, deckStats, gradedBy, introducedToday, makeScheduler, sessionFor, startOfDay, suggestedRating } from "../src/lib/learn";
import { DEFAULT_SETTINGS, getKey, loadSettings, saveSettings, setKey } from "../src/lib/settings";

const deck = DeckSchema.parse({
  meta: { id: "d", title: "D", source: { kind: "wikipedia", ref: "D" }, license: "CC-BY-SA-4.0", pipelineVersion: "t" },
  concepts: [{ id: "a", title: "A", prerequisites: [] }, { id: "b", title: "B", prerequisites: ["a"] }],
  cards: ["a1", "a2", "b1"].map((id, i) => ({ id, conceptId: i < 2 ? "a" : "b", type: "cloze", prompt: `${id} is [...]`, answer: id })),
});
const NOW = new Date("2026-03-10T12:00:00");
const sched = makeScheduler(0.9);
const stateAt = (cardId: string, when: Date, reps = 3): CardState => {
  let s = sched.newState(cardId, when);
  for (let i = 0; i < reps; i++) s = sched.review(s, 3, new Date(when.getTime() + i * 86_400_000), { gradedBy: "self" }).state;
  return s;
};

describe("sessionFor", () => {
  it("shows new cards of unlocked concepts only, and respects the daily limit", () => {
    const s = sessionFor(deck, new Map(), NOW, DEFAULT_STUDY);
    expect(s.cards.map((c) => c.id)).toEqual(["a1", "a2"]); // b waits for a
    expect(s).toMatchObject({ due: 0, fresh: 2, lockedConcepts: 1 });
    expect(sessionFor(deck, new Map(), NOW, { ...DEFAULT_STUDY, newPerDay: 1 }).cards).toHaveLength(1);
    expect(sessionFor(deck, new Map(), NOW, { ...DEFAULT_STUDY, newPerDay: 0 }).cards).toHaveLength(0);
  });

  it("puts due reviews first, never limits them, and counts today's first reviews against the new-card limit", () => {
    const old = stateAt("a1", new Date("2026-01-01T09:00:00"), 2); // long overdue
    const today = { ...sched.newState("a2", NOW), reps: 1, lastReview: new Date("2026-03-10T08:00:00").toISOString() } as CardState;
    const states = new Map([["a1", old], ["a2", today]]);
    expect(introducedToday(states, NOW)).toBe(1);
    const s = sessionFor(deck, states, NOW, { ...DEFAULT_STUDY, newPerDay: 1 });
    expect(s.cards.map((c) => c.id)[0]).toBe("a1");
    expect(s.fresh).toBe(0); // the one allowed new card was already taken today
  });
});

describe("deckStats", () => {
  it("counts unseen, due and well-learned cards", () => {
    const states = new Map([["a1", stateAt("a1", new Date("2025-12-01T09:00:00"), 6)], ["a2", sched.newState("a2", new Date("2026-03-01T09:00:00"))]]);
    const st = deckStats(deck, states, NOW, DEFAULT_STUDY);
    expect(st).toMatchObject({ total: 3, unseen: 1 });
    expect(st.due).toBeGreaterThanOrEqual(1);
    expect(startOfDay(NOW).getHours()).toBe(0);
  });
});

describe("ratings", () => {
  it("suggests Again, Hard or Good from the verdict, and nothing when no check could decide", () => {
    expect(suggestedRating({ verdict: "correct", needsSelfRating: false })).toBe(3);
    expect(suggestedRating({ verdict: "partial", needsSelfRating: false })).toBe(2);
    expect(suggestedRating({ verdict: "incorrect", needsSelfRating: false })).toBe(1);
    expect(suggestedRating({ verdict: "uncertain", needsSelfRating: true })).toBeNull();
  });
  it("credits the grader only when the learner accepted its suggestion", () => {
    expect(gradedBy({ tier: 1, needsSelfRating: false }, 3, 3)).toBe("tier1");
    expect(gradedBy({ tier: 3, needsSelfRating: false }, 3, 3)).toBe("tier3");
    expect(gradedBy({ tier: 1, needsSelfRating: false }, 4, 3)).toBe("override");
    expect(gradedBy({ tier: 0, needsSelfRating: true }, 3, null)).toBe("self");
    expect(gradedBy(null, 3, null)).toBe("self");
  });
});

describe("settings", () => {
  it("defaults, saves, validates, and keeps the API key apart from backups", async () => {
    const store = new MemoryStore();
    expect(await loadSettings(store)).toEqual(DEFAULT_SETTINGS);
    await saveSettings(store, { ...DEFAULT_SETTINGS, study: { newPerDay: 5, retention: 0.85 }, repo: { owner: " me ", repo: "Decks" } });
    expect(await loadSettings(store)).toMatchObject({ study: { newPerDay: 5, retention: 0.85 }, repo: { owner: "me", repo: "Decks" } });
    await expect(saveSettings(store, { ...DEFAULT_SETTINGS, study: { newPerDay: -1, retention: 0.9 } })).rejects.toThrow(/New cards per day/);
    await expect(saveSettings(store, { ...DEFAULT_SETTINGS, study: { newPerDay: 5, retention: 0.2 } })).rejects.toThrow(/retention/);
    await expect(saveSettings(store, { ...DEFAULT_SETTINGS, repo: { owner: "", repo: "x" } })).rejects.toThrow(/owner and name/);
    await setKey(store, "  sk-123 ");
    expect(await getKey(store)).toBe("sk-123");
    expect(JSON.stringify(await store.exportBackup())).not.toContain("sk-123");
  });
  it("repairs damaged stored values", async () => {
    const store = new MemoryStore();
    await store.setSetting("study", { newPerDay: "many", retention: 5 });
    expect((await loadSettings(store)).study).toEqual(DEFAULT_STUDY);
  });
});

describe("repository and files", () => {
  const files = serializeDeck(deck);
  const picked = Object.entries(files).map(([name, text]) => ({ name: `folder/${name}`, text }));

  it("builds a deck from the three picked files, verifying its hash", () => {
    const rec = deckFromFiles(picked, new Date("2026-01-01T00:00:00Z"));
    expect(rec).toMatchObject({ addedAt: "2026-01-01T00:00:00.000Z", origin: { kind: "file", ref: "D" } });
    expect(rec.deck.cards).toHaveLength(3);
  });
  it("names missing files and refuses a deck whose hash does not match", () => {
    expect(() => deckFromFiles(picked.slice(0, 1))).toThrow(/Missing: deck\.jsonl, graph\.json/);
    expect(() => deckFromFiles(picked.map((f) => (f.name.endsWith("deck.jsonl") ? { ...f, text: f.text + " " } : f)))).toThrow(/hash/);
  });

  const reply = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 403, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)), headers: { get: () => null } }) as unknown as Response;
  it("reads the index at the latest release, falls back to main, and downloads a verified deck", async () => {
    const meta = JSON.parse(files["meta.json"]);
    const index = { version: 1, decks: [{ id: "d", title: "D", path: "decks/d", source: { kind: "wikipedia", ref: "D" }, license: "CC-BY-SA-4.0", language: "en", cardCount: 3, conceptCount: 2, bytes: 1, sha256: meta.sha256, pipelineVersion: "t" }] };
    const f = vi.fn(async (url: string) => {
      if (url.includes("api.github.com")) return reply({ tag_name: "v2026.03.01-1" });
      if (url.endsWith("index.json")) return reply(index);
      const name = url.split("/").pop()!;
      return reply((files as unknown as Record<string, string>)[name]!);
    }) as unknown as typeof fetch;
    const { index: idx, ref } = await loadIndex({ owner: "o", repo: "r" }, f as never);
    expect(ref).toBe("v2026.03.01-1");
    const rec = await downloadDeck({ owner: "o", repo: "r" }, ref, idx.decks[0]!, f as never, new Date("2026-01-01T00:00:00Z"));
    expect(rec.origin).toEqual({ kind: "registry", ref: "o/r@v2026.03.01-1" });
    expect((f as unknown as ReturnType<typeof vi.fn>).mock.calls.some(([u]) => String(u).includes("@v2026.03.01-1"))).toBe(true);

    const noApi = vi.fn(async (url: string) => (url.includes("api.github.com") ? reply({}, false) : reply(index))) as unknown as typeof fetch;
    expect((await loadIndex({ owner: "o", repo: "r" }, noApi as never)).ref).toBe("main");
  });
});

describe("makeJudge", () => {
  it("is off unless switched on and fully configured, and never throws", () => {
    expect(makeJudge({ provider: "gemini", baseUrl: "", model: "m", useJudge: false }, "k")).toBeNull();
    expect(makeJudge({ provider: "gemini", baseUrl: "", model: "", useJudge: true }, "k")).toBeNull(); // no model
    expect(makeJudge({ provider: "openai", baseUrl: "", model: "m", useJudge: true }, "")).toBeNull(); // no key
    expect(makeJudge({ provider: "gemini", baseUrl: "", model: "m", useJudge: true }, "k")).not.toBeNull();
    expect(makeJudge({ provider: "ollama", baseUrl: "", model: "llama", useJudge: true }, "")).not.toBeNull(); // a local server needs no key
  });
});
