import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DeckSchema, type Deck } from "@anneal/core";
import { buildKnowledgeGraph, createWorkbench, ghostLabel, memorySecretStore, SettingsService } from "../src";
import { clozeCard, makeDeck, makeRepo, tmp, writePublished } from "./helpers";

const deck = (id: string, concepts: { id: string; title: string; prerequisites?: string[] }[], cardsIn: Record<string, number> = {}): Deck =>
  DeckSchema.parse({
    meta: { id, title: `Deck ${id}`, source: { kind: "wikipedia", ref: id }, license: "CC-BY-SA-4.0", pipelineVersion: "t" },
    concepts: concepts.map((c) => ({ prerequisites: [], ...c })),
    cards: Object.entries(cardsIn).flatMap(([cid, n]) => Array.from({ length: n }, (_, i) => clozeCard(`${cid}-${i}`, cid))),
  });

describe("buildKnowledgeGraph", () => {
  it("makes a node per concept, an edge per prerequisite, and a ghost for a prerequisite no deck defines", () => {
    const g = buildKnowledgeGraph([{ id: "a", title: "A", draft: false, deck: deck("a", [{ id: "wiki:Energy", title: "Energy", prerequisites: ["wiki:Work", "wiki:Kinetic_energy#Units"] }, { id: "wiki:Heat", title: "Heat", prerequisites: ["wiki:Energy"] }], { "wiki:Energy": 3 }) }]);
    expect(g.nodes.map((n) => [n.id, n.ghost, n.cards])).toEqual([["wiki:Energy", false, 3], ["wiki:Heat", false, 0], ["wiki:Work", true, 0], ["wiki:Kinetic_energy#Units", true, 0]]);
    expect(g.nodes.find((n) => n.id === "wiki:Work")).toMatchObject({ label: "Work", decks: [] });
    expect(g.nodes.find((n) => n.id === "wiki:Kinetic_energy#Units")!.label).toBe("Kinetic energy: Units");
    expect(g.edges).toEqual([{ source: "wiki:Work", target: "wiki:Energy" }, { source: "wiki:Kinetic_energy#Units", target: "wiki:Energy" }, { source: "wiki:Energy", target: "wiki:Heat" }]);
  });

  it("joins decks at shared concepts: a ghost in one deck is a real node when another deck defines it", () => {
    const g = buildKnowledgeGraph([
      { id: "heat", title: "Heat", draft: false, deck: deck("heat", [{ id: "wiki:Heat", title: "Heat", prerequisites: ["wiki:Energy"] }], { "wiki:Heat": 2 }) },
      { id: "energy", title: "Energy", draft: false, deck: deck("energy", [{ id: "wiki:Energy", title: "Energy" }], { "wiki:Energy": 4 }) },
    ]);
    const energy = g.nodes.find((n) => n.id === "wiki:Energy")!;
    expect(energy).toMatchObject({ ghost: false, decks: ["energy"], cards: 4 });
    expect(g.edges).toEqual([{ source: "wiki:Energy", target: "wiki:Heat" }]);
    expect(g.decks.map((d) => [d.id, d.concepts, d.cards])).toEqual([["heat", 1, 2], ["energy", 1, 4]]);
  });

  it("merges a concept defined in two decks into one node that lists both and adds up the cards", () => {
    const g = buildKnowledgeGraph([
      { id: "x", title: "X", draft: false, deck: deck("x", [{ id: "wiki:Cell", title: "Cell" }], { "wiki:Cell": 2 }) },
      { id: "y", title: "Y", draft: true, deck: deck("y", [{ id: "wiki:Cell", title: "Cells" }], { "wiki:Cell": 3 }) },
    ]);
    expect(g.nodes).toEqual([{ id: "wiki:Cell", label: "Cell", decks: ["x", "y"], ghost: false, cards: 5 }]);
    expect(g.decks.map((d) => d.draft)).toEqual([false, true]);
  });

  it("counts a deck listed twice once (the first wins), ignores self-prerequisites, and passes skipped decks through", () => {
    const first = deck("a", [{ id: "c", title: "C", prerequisites: ["c"] }]);
    const g = buildKnowledgeGraph([{ id: "a", title: "A", draft: false, deck: first }, { id: "a", title: "A draft", draft: true, deck: deck("a", [{ id: "other", title: "O" }]) }], ["broken: unreadable"]);
    expect(g.nodes.map((n) => n.id)).toEqual(["c"]);
    expect(g.edges).toEqual([]);
    expect(g.skipped).toEqual(["broken: unreadable"]);
  });

  it("names ghosts readably", () => {
    expect(ghostLabel("wiki:Euler%27s_formula")).toBe("Euler%27s formula");
    expect(ghostLabel("doc:report#intro-1a2b3c")).toBe("report: intro-1a2b3c");
  });
});

describe("loadKnowledgeGraph", () => {
  async function setup() {
    const dir = await tmp();
    const repo = await makeRepo();
    await writePublished(repo, makeDeck("wiki-test"));
    const settings = new SettingsService(join(dir, "s.json"), memorySecretStore(), {});
    await settings.save({ decksRepo: repo });
    const wb = createWorkbench({ settings, draftsDir: `${dir}/drafts`, llmCacheDir: `${dir}/c` });
    return { wb, repo, dir };
  }

  it("reads every published deck, reports ones it cannot read, and adds drafts only on request", async () => {
    const { wb, repo } = await setup();
    await writeFile(join(repo, "decks", "wiki-test", "deck.jsonl"), "tampered");
    await writePublished(repo, makeDeck("wiki-good"));
    const g = await wb.api.loadKnowledgeGraph({ drafts: false });
    expect(g.decks.map((d) => d.id)).toEqual(["wiki-good"]);
    expect(g.skipped).toEqual(["wiki-test: unreadable"]);
    expect(g.nodes.some((n) => n.ghost && n.id === "wiki:Other")).toBe(true);
    expect(g.edges).toContainEqual({ source: "wiki:Other", target: "wiki:Test" });
    expect((await wb.api.loadKnowledgeGraph({ drafts: true })).decks).toHaveLength(1);
  });

  it("asks for the deck folder when it is not set", async () => {
    const dir = await tmp();
    const wb = createWorkbench({ settings: new SettingsService(join(dir, "s.json"), memorySecretStore()), draftsDir: `${dir}/d`, llmCacheDir: `${dir}/c` });
    await expect(wb.api.loadKnowledgeGraph({ drafts: false })).rejects.toThrow(/Set the Anneal-Decks folder/);
  });
});

