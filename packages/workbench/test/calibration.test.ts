import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { KeyPointScorer } from "@anneal/core";
import { parseDataset } from "@anneal/scorer";
import { createWorkbench, memorySecretStore, SettingsService, type Workbench } from "../src";
import { llmCard, makeDeck, makeRepo, tmp, writePublished } from "./helpers";

/** Six explanation cards with distinct two-point rubrics, so the dataset spans several questions. */
const TOPICS = ["osmosis", "diffusion", "mitosis", "meiosis", "translation", "transcription"];
const deckWithTopics = () => {
  const d = makeDeck();
  d.cards = d.cards.filter((c) => c.id === "c_1");
  for (const t of TOPICS) d.cards.push(llmCard(`k_${t}`, "wiki:Test", `Why does ${t} matter for a living cell and its energy use?`, `Because ${t} moves things.`, [`The first ${t} point is stated clearly.`, `The second ${t} point is stated clearly.`]));
  return d;
};

async function setup(opts: { scorer?: () => Promise<KeyPointScorer> } = {}) {
  const dir = await tmp();
  const repo = await makeRepo();
  await writePublished(repo, deckWithTopics());
  const settings = new SettingsService(join(dir, "settings.json"), memorySecretStore(), {});
  await settings.save({ decksRepo: repo, scoring: { lexical: true, coveredThreshold: 0.5 } });
  let n = 0;
  const wb = createWorkbench({ settings, draftsDir: `${dir}/drafts`, llmCacheDir: `${dir}/c`, newId: () => `a${++n}`, ...(opts.scorer ? { localScorer: opts.scorer } : {}) });
  return { wb, settings };
}
/** Labels per topic and round: an answer covering both points, one covering the first, and an off-topic one. */
async function labelMany(wb: Workbench, rounds: number) {
  for (let r = 0; r < rounds; r++) {
    for (const t of TOPICS) {
      const id = `k_${t}`;
      const both = [`The first ${t} point is stated clearly`, `the second ${t} point is stated clearly`];
      await wb.api.saveLabel({ deckId: "wiki-test", cardId: id, answer: `${both.join(" and ")} (${r})`, covered: [true, true] });
      await wb.api.saveLabel({ deckId: "wiki-test", cardId: id, answer: `${both[0]} but nothing more (${r})`, covered: [true, false] });
      await wb.api.saveLabel({ deckId: "wiki-test", cardId: id, answer: `bananas and holidays and weather (${r})`, covered: [false, false] });
    }
  }
}

describe("labeling", () => {
  it("offers practice answers to explanation cards that have no label, and not the ones already labeled", async () => {
    const { wb } = await setup();
    await wb.api.checkAnswer("wiki-test", "k_osmosis", "The first osmosis point is stated clearly and the second osmosis point is stated clearly");
    await wb.api.checkAnswer("wiki-test", "c_1", "mitochondria"); // a cloze card: nothing to label
    await wb.api.rateAnswer("wiki-test", "k_diffusion", "partial"); // self-rated without an answer text: nothing to label
    const c = await wb.api.listLabelCandidates();
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ deckId: "wiki-test", cardId: "k_osmosis", rubric: expect.any(Array), reference: "Because osmosis moves things." });
    expect(await wb.api.listLabelCandidates("wiki-test")).toHaveLength(1);
    await wb.api.saveLabel({ deckId: "wiki-test", cardId: "k_osmosis", answer: c[0]!.answer, covered: [true, true], attemptId: c[0]!.id.split("/")[2]! });
    expect(await wb.api.listLabelCandidates()).toEqual([]);
  });

  it("validates a label and replaces an earlier label of the same answer", async () => {
    const { wb } = await setup();
    const base = { deckId: "wiki-test", cardId: "k_osmosis", answer: "An answer about osmosis." };
    await expect(wb.api.saveLabel({ ...base, covered: [true] })).rejects.toThrow(/Mark each of the 2 key points/);
    await expect(wb.api.saveLabel({ ...base, answer: "  ", covered: [true, true] })).rejects.toThrow(/answer is empty/);
    await expect(wb.api.saveLabel({ ...base, cardId: "c_1", covered: [] })).rejects.toThrow(/no key points/);
    await expect(wb.api.saveLabel({ ...base, cardId: "nope", covered: [true, true] })).rejects.toThrow(/unknown card/);
    await wb.api.saveLabel({ ...base, covered: [true, false] });
    const after = await wb.api.saveLabel({ ...base, covered: [true, true] });
    expect(after.items).toHaveLength(1);
    expect(after.items[0]).toMatchObject({ covered: [true, true], source: "human" });
  });

  it("describes the dataset, deletes labels, and exports lines the command-line calibration can read", async () => {
    const { wb } = await setup();
    await labelMany(wb, 1);
    const set = await wb.api.listLabels();
    expect(set.items).toHaveLength(18);
    expect(set.truth).toEqual({ all: 6, some: 6, none: 6 });
    expect(parseDataset(await wb.api.exportLabels())).toHaveLength(18);
    expect((await wb.api.deleteLabel(set.items[0]!.id)).items).toHaveLength(17);
    await wb.api.deleteLabel("not-there"); // deleting a missing label is fine
  });
});

describe("runCalibration", () => {
  it("needs enough labeled answers", async () => {
    const { wb } = await setup();
    await expect(wb.api.runCalibration("lexical")).rejects.toThrow(/Label at least 10 answers first \(you have 0\)/);
  });

  it("measures the word-overlap scorer, recommends thresholds, warns about the size of the set, and applies them", async () => {
    const { wb, settings } = await setup();
    await labelMany(wb, 2); // 36 answers over 6 questions
    const run = await wb.api.runCalibration("lexical");
    expect(run).toMatchObject({ scorer: "lexical", datasetSize: 36 });
    expect(run.best).not.toBeNull();
    expect(run.best!.falseAccept).toBeLessThanOrEqual(0.02);
    expect(run.best!.settled).toBeGreaterThan(0.05);
    expect(run.warnings.join()).toMatch(/Only 36 labeled answers/);
    expect(run.warnings.join()).not.toMatch(/fewer than 5 different questions/);
    expect(run.report).toContain("36");
    const view = await wb.api.applyCalibration({ covered: run.best!.covered, missed: run.best!.missed, contradiction: run.best!.contradiction, confirmOnly: run.best!.confirmOnly });
    expect(view.scoring).toMatchObject({ coveredThreshold: run.best!.covered, confirmOnly: run.best!.confirmOnly });
    expect((await settings.load()).scoring.coveredThreshold).toBe(run.best!.covered);
  });

  it("warns when the answers cover too few questions", async () => {
    const { wb } = await setup();
    for (let i = 0; i < 12; i++) await wb.api.saveLabel({ deckId: "wiki-test", cardId: "k_osmosis", answer: `answer number ${i} about osmosis and its points`, covered: [i % 2 === 0, i % 3 === 0] });
    expect((await wb.api.runCalibration("lexical")).warnings.join()).toMatch(/fewer than 5 different questions/);
  });

  it("uses the local models when asked, and explains when they cannot load", async () => {
    const support: KeyPointScorer = { score: async (answer, points) => points.map((p) => ({ support: answer.toLowerCase().includes(p.toLowerCase().replace(/^the /, "").slice(0, 12)) ? 0.9 : 0.05, contradiction: 0 })) };
    const ok = await setup({ scorer: async () => support });
    await labelMany(ok.wb, 2);
    expect((await ok.wb.api.runCalibration("local")).scorer).toBe("local");
    const bad = await setup({ scorer: async () => { throw new Error("Local models need the transformers.js runtime."); } });
    await labelMany(bad.wb, 2);
    await expect(bad.wb.api.runCalibration("local")).rejects.toThrow(/transformers\.js runtime/);
  });

  it("reports when no setting is accurate enough", async () => {
    const { wb } = await setup();
    for (const t of TOPICS) {
      for (let r = 0; r < 2; r++) {
        await wb.api.saveLabel({ deckId: "wiki-test", cardId: `k_${t}`, answer: `The first ${t} point is stated clearly and the second ${t} point is stated clearly ${r}`, covered: [false, false] });
        await wb.api.saveLabel({ deckId: "wiki-test", cardId: `k_${t}`, answer: `bananas weather holidays ${r}`, covered: [true, true] });
      }
    }
    const run = await wb.api.runCalibration("lexical");
    expect(run.best).toBeNull();
    expect(run.warnings.join()).toMatch(/not accurate enough/);
  });
});
