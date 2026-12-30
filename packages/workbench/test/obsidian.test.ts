import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DeckSchema, type Card } from "@anneal/core";
import { createWorkbench, DraftStore, exportDeckToVault, isObsidianVault, listVaultNotes, memorySecretStore, renderCard, renderDeckNotes, safeName, SettingsService } from "../src";
import { clozeCard, llmCard, makeDeck, makeRepo, tmp, writePublished } from "./helpers";

const vault = async () => {
  const dir = await tmp();
  await mkdir(join(dir, ".obsidian"));
  return dir;
};

describe("safeName", () => {
  it("makes names that are safe in file systems and in links", () => {
    expect(safeName("Kinetic energy: Applications")).toBe("Kinetic energy - Applications");
    expect(safeName('a/b\\c*d?e"f<g>h|i#j^k[l]m')).toBe("a-b-c-d-e-f-g-h-i-j-k-l-m");
    expect(safeName("  ..hidden.  ")).toBe("hidden");
    expect(safeName("???", "Fallback")).toBe("Fallback");
    expect(safeName("x".repeat(300)).length).toBe(100);
  });
});

describe("renderCard", () => {
  it("writes clozes as highlights, short cards as question::answer, and long ones in the multi-line format with their key points", () => {
    expect(renderCard(clozeCard("a", "c"))).toBe("The powerhouse of the cell is the ==mitochondria==. #flashcard");
    expect(renderCard({ ...clozeCard("a", "c"), type: "recall", prompt: "Capital of France?", answer: "Paris" } as Card)).toBe("Capital of France?::Paris #flashcard");
    expect(renderCard(llmCard("b", "c", "Why does folding help?", "It raises the surface area.", ["Folded.", "Surface area."]))).toBe("#flashcard\nWhy does folding help?\n?\nIt raises the surface area.\n\nKey points:\n- Folded.\n- Surface area.");
    expect(renderCard({ ...clozeCard("a", "c"), type: "recall", prompt: "Line one\nline two?", answer: "x" } as Card)).toBe("#flashcard\nLine one\nline two?\n?\nx");
  });
});

describe("renderDeckNotes", () => {
  it("makes an index note and one note per concept, linking prerequisites (as plain links when outside the deck) and listing cards", () => {
    const notes = Object.fromEntries(renderDeckNotes(makeDeck()));
    expect(Object.keys(notes)).toEqual(["Test (Wikipedia)", "Test", "Test - Part"]);
    expect(notes["Test (Wikipedia)"]).toContain("- [[Test|Test]]");
    expect(notes["Test (Wikipedia)"]).toMatch(/^---\nanneal: true\nanneal_deck: "wiki-test"\nanneal_hub: true\n/);
    expect(notes["Test"]).toContain("**Needs:** [[Other]]"); // wiki:Other is not in the deck
    expect(notes["Test - Part"]).toContain("**Needs:** [[Test|Test]]");
    expect(notes["Test"]).toContain("The powerhouse of the cell is the ==mitochondria==. #flashcard");
    expect(notes["Test"]).toContain('anneal_concept: "wiki:Test"');
    expect(notes["Test - Part"]).toContain("Part of [[Test (Wikipedia)]].");
  });

  it("lists concepts with prerequisites first, keeps names unique, and says when a concept has no cards", () => {
    const d = DeckSchema.parse({
      meta: { id: "d", title: "Same", source: { kind: "wikipedia", ref: "d" }, license: "CC-BY-SA-4.0", pipelineVersion: "t" },
      concepts: [{ id: "b", title: "Same", prerequisites: ["a"] }, { id: "a", title: "A: B/C", prerequisites: [] }],
      cards: [],
    });
    const names = renderDeckNotes(d).map(([n]) => n);
    expect(names).toEqual(["Same", "A - B-C", "Same 2"]); // hub, then a before b; the clash with the hub got a suffix
    expect(Object.fromEntries(renderDeckNotes(d))["A - B-C"]).toContain("_No cards yet._");
  });
});

describe("exportDeckToVault", () => {
  it("refuses a folder that is not an Obsidian vault", async () => {
    expect(await isObsidianVault(await tmp())).toBe(false);
    expect(await isObsidianVault(null)).toBe(false);
    await expect(exportDeckToVault(await tmp(), makeDeck())).rejects.toThrow(/not an Obsidian vault/);
  });

  it("writes the deck under Anneal/<deck>, reports what it did, and updating changes only what changed", async () => {
    const v = await vault();
    const first = await exportDeckToVault(v, makeDeck());
    expect(first).toMatchObject({ notes: 3, created: 3, updated: 0, removed: 0, skipped: [], folder: join(v, "Anneal", "Test (Wikipedia)") });
    expect((await readdir(first.folder)).sort()).toEqual(["Test (Wikipedia).md", "Test - Part.md", "Test.md"]);
    expect(await exportDeckToVault(v, makeDeck())).toMatchObject({ created: 0, updated: 0 });
    const changed = makeDeck();
    changed.cards[0] = { ...changed.cards[0]!, answer: "mitochondrion" };
    expect(await exportDeckToVault(v, changed)).toMatchObject({ created: 0, updated: 1 });
  });

  it("removes notes of concepts that left the deck, but never a note without the Anneal marker", async () => {
    const v = await vault();
    const folder = (await exportDeckToVault(v, makeDeck())).folder;
    await writeFile(join(folder, "My own note.md"), "# mine\n");
    await writeFile(join(folder, "Other deck.md"), '---\nanneal: true\nanneal_deck: "someone-else"\n---\n');
    const smaller = makeDeck();
    smaller.concepts = smaller.concepts.slice(0, 1);
    smaller.cards = smaller.cards.filter((c) => c.conceptId === "wiki:Test");
    expect((await exportDeckToVault(v, smaller)).removed).toBe(1);
    expect((await readdir(folder)).sort()).toEqual(["My own note.md", "Other deck.md", "Test (Wikipedia).md", "Test.md"]);
  });

  it("leaves alone a note of yours that has the name of one of ours, and says so", async () => {
    const v = await vault();
    const folder = join(v, "Anneal", "Test (Wikipedia)");
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "Test.md"), "My precious notes");
    const r = await exportDeckToVault(v, makeDeck());
    expect(r.skipped).toEqual([{ name: "Test", reason: "a note of yours has this name; it was left alone" }]);
    expect(await readFile(join(folder, "Test.md"), "utf8")).toBe("My precious notes");
    expect(r.created).toBe(2);
  });

  it("cannot be steered outside its folder by a hostile title or concept name", async () => {
    const v = await vault();
    const evil = makeDeck();
    evil.meta.title = "../../outside";
    evil.concepts[0]!.title = "..\\..\\escape/../x";
    const r = await exportDeckToVault(v, evil);
    expect(r.folder.startsWith(join(v, "Anneal"))).toBe(true);
    for (const f of await readdir(r.folder)) expect(f).not.toMatch(/[\\/]/);
    expect((await readdir(v)).sort()).toEqual([".obsidian", "Anneal"]);
  });
});

describe("listVaultNotes", () => {
  it("lists Markdown notes recursively with relative names, skipping hidden folders, other files, and our own export folder", async () => {
    const v = await vault();
    await mkdir(join(v, "Biology"), { recursive: true });
    await mkdir(join(v, "Anneal", "Deck"), { recursive: true });
    await mkdir(join(v, ".trash"), { recursive: true });
    await writeFile(join(v, "Top.md"), "# Top");
    await writeFile(join(v, "Biology", "Cells.MD"), "# Cells");
    await writeFile(join(v, "Biology", "image.png"), "x");
    await writeFile(join(v, "Anneal", "Deck", "Ours.md"), "x");
    await writeFile(join(v, ".trash", "Gone.md"), "x");
    await writeFile(join(v, ".obsidian", "config.md"), "x");
    const notes = await listVaultNotes(v);
    expect(notes.map((n) => n.name)).toEqual(["Biology/Cells.MD", "Top.md"]);
    expect(notes[1]).toMatchObject({ path: join(v, "Top.md"), bytes: 5 });
    await expect(listVaultNotes(await tmp())).rejects.toThrow(/not an Obsidian vault/);
  });
});

describe("Obsidian through the service", () => {
  async function setup() {
    const dir = await tmp();
    const repo = await makeRepo();
    await writePublished(repo, makeDeck("wiki-test"));
    const v = await vault();
    const settings = new SettingsService(join(dir, "s.json"), memorySecretStore(), {});
    await settings.save({ decksRepo: repo, obsidianVault: v });
    const wb = createWorkbench({ settings, draftsDir: `${dir}/drafts`, llmCacheDir: `${dir}/c`, readFile: async (p) => new Uint8Array(await readFile(p)) });
    return { wb, v, dir, settings };
  }

  it("shows whether the vault is valid in the settings, and needs one to export", async () => {
    const { wb, v } = await setup();
    expect(await wb.api.getSettings()).toMatchObject({ obsidianVault: v, obsidianVaultValid: true });
    expect((await wb.api.saveSettings({ obsidianVault: "/not/a/vault" })).obsidianVaultValid).toBe(false);
    await expect(wb.api.exportToObsidian("wiki-test", "published")).rejects.toThrow(/not an Obsidian vault/);
    await wb.api.saveSettings({ obsidianVault: "  " });
    await expect(wb.api.exportToObsidian("wiki-test", "published")).rejects.toThrow(/Choose your Obsidian vault folder/);
  });

  it("exports a published deck, and only the approved cards of a draft", async () => {
    const { wb, v, dir } = await setup();
    expect((await wb.api.exportToObsidian("wiki-test", "published")).notes).toBe(3);
    const drafts = new DraftStore(`${dir}/drafts`);
    await drafts.create(makeDeck("wiki-draft"), { counts: {}, warnings: [], rejectedSentences: 0 });
    await drafts.setReview("wiki-draft", ["c_2"], "approved"); // c_1 approved by default, c_3 stays pending
    const r = await wb.api.exportToObsidian("wiki-draft", "draft");
    const text = await readFile(join(r.folder, "Test.md"), "utf8");
    expect(text).toContain("==mitochondria==");
    expect(text).toContain("Why does the folded inner membrane increase ATP production");
    expect(await readFile(join(r.folder, "Test - Part.md"), "utf8")).toContain("_No cards yet._"); // its only card is pending
    expect(v).toBeTruthy();
  });

  it("lists vault notes and makes exactly those readable for building a deck", async () => {
    const { wb, v } = await setup();
    await writeFile(join(v, "Energy.md"), `# Energy\n\n${"Energy is the capacity to do work and it comes in many forms. ".repeat(12)}`);
    await writeFile(join(v, "outside.txt"), "not listed");
    const notes = await wb.api.listVaultNotes();
    expect(notes.map((n) => n.name)).toEqual(["Energy.md"]);
    const preview = await wb.api.previewDocuments({ files: [notes[0]!.path], title: "From vault", license: "private", llm: false, prerequisites: "none" });
    expect(preview.documents[0]).toMatchObject({ name: "Energy.md", format: "md" });
    expect((await wb.api.previewDocuments({ files: [join(v, "outside.txt")], title: "x", license: "private", llm: false, prerequisites: "none" }).catch((e: Error) => e.message))).toMatch(/not chosen with the file picker/);
  });
});
