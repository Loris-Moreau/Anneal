// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CalibrationRun, DeckSummary, LabelCandidate, LabelInput, LabelSet } from "@anneal/workbench/shared";
import { Calibration } from "../../src/renderer/components/Calibration";
import { deck, fakeApi } from "./helpers";

const item = (id: string, covered: boolean[]) => ({ id, prompt: `Question ${id}?`, reference: "ref", rubric: covered.map((_, i) => `point ${i}`), answer: `Answer text ${id}`, covered, source: "human" as const });
const set = (...items: ReturnType<typeof item>[]): LabelSet => ({ items, truth: { all: items.filter((i) => i.covered.every(Boolean)).length, some: items.filter((i) => i.covered.some(Boolean) && !i.covered.every(Boolean)).length, none: items.filter((i) => !i.covered.some(Boolean)).length } });
const cand: LabelCandidate = { id: "wiki-test/c_2/att1", deckId: "wiki-test", deckTitle: "Test", cardId: "c_2", prompt: "Why does folding help?", reference: "Folding raises the surface area.", rubric: ["The membrane is folded.", "Folding raises the surface area."], answer: "It folds so there is more area." };
const run = (over: Partial<CalibrationRun> = {}): CalibrationRun => ({ scorer: "lexical", datasetSize: 36, warnings: ["Only 36 labeled answers: the thresholds are rough. Aim for 60 or more."], report: "FULL REPORT TEXT", best: { covered: 0.55, missed: 0.3, contradiction: 0.7, confirmOnly: true, settled: 0.4, falseAccept: 0.01, falseReject: 0, misgrade: 0.02 }, ...over });
const row = { id: "wiki-test", title: "Test (Wikipedia)", sourceKind: "wikipedia", sourceRef: "T", license: "x", language: "en", pipelineVersion: "x", cardCount: 3, conceptCount: 2, byType: {}, llmCards: 2, bytes: 1, health: "ok", issueCount: 0 } as DeckSummary;
const empty = set();

function setup(over: Parameters<typeof fakeApi>[0] = {}) {
  const api = fakeApi({ listLabels: async () => empty, listLabelCandidates: async () => [], listDecks: async () => [row], loadDeck: async () => ({ deck: deck(), health: "ok", issues: [] }), ...over });
  render(<Calibration api={api} />);
  return { api, user: userEvent.setup() };
}
afterEach(() => vi.restoreAllMocks());

describe("labeling from practice", () => {
  it("shows the next unlabeled answer with a checkbox per key point and saves the label", async () => {
    const saveLabel = vi.fn(async (_i: LabelInput) => set(item("a", [true, false])));
    const listLabelCandidates = vi.fn().mockResolvedValueOnce([cand]).mockResolvedValue([]);
    const { user } = setup({ listLabelCandidates, saveLabel });
    const form = within(await screen.findByRole("region", { name: "Label this answer" }));
    expect(form.getByText("Why does folding help?")).toBeTruthy();
    expect(form.getByText("It folds so there is more area.")).toBeTruthy();
    await user.click(form.getByLabelText("The membrane is folded."));
    await user.click(form.getByRole("button", { name: "Save label" }));
    expect(saveLabel).toHaveBeenCalledWith({ deckId: "wiki-test", cardId: "c_2", answer: "It folds so there is more area.", covered: [true, false], attemptId: "att1" });
    expect(await screen.findByText(/No practice answers to label/)).toBeTruthy();
    expect(screen.getByText(/^1 labeled answers\./)).toBeTruthy();
  });

  it("can skip an answer, and explains when there is nothing to label", async () => {
    const { user } = setup({ listLabelCandidates: async () => [cand] });
    await user.click(await screen.findByRole("button", { name: "Skip" }));
    expect(await screen.findByText(/No practice answers to label/)).toBeTruthy();
  });

  it("shows a save error and keeps the form", async () => {
    const { user } = setup({ listLabelCandidates: async () => [cand], saveLabel: async () => { throw new Error("Mark each of the 2 key points as covered or not."); } });
    await user.click(await screen.findByRole("button", { name: "Save label" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Mark each of the 2 key points");
    expect(screen.getByRole("region", { name: "Label this answer" })).toBeTruthy();
  });
});

describe("writing your own answers", () => {
  it("offers only explanation cards, then labels the typed answer without an attempt id", async () => {
    const saveLabel = vi.fn(async (_i: LabelInput) => set(item("b", [true, true])));
    const { user } = setup({ saveLabel });
    await user.selectOptions(await screen.findByLabelText("Deck"), "wiki-test");
    const cards = (await screen.findByLabelText("Explanation card")) as HTMLSelectElement;
    await vi.waitFor(() => expect(cards.options.length).toBe(3)); // placeholder + the two model cards, not the cloze card
    await user.selectOptions(cards, "c_2");
    await user.type(screen.getByLabelText("Your answer to write"), "Folding makes more surface.");
    await user.click(screen.getByRole("button", { name: "Label this answer" }));
    const form = within(await screen.findByRole("region", { name: "Label this answer" }));
    await user.click(form.getByLabelText("The inner membrane is folded."));
    await user.click(form.getByLabelText("Folding raises the surface area."));
    await user.click(form.getByRole("button", { name: "Save label" }));
    expect(saveLabel).toHaveBeenCalledWith({ deckId: "wiki-test", cardId: "c_2", answer: "Folding makes more surface.", covered: [true, true] });
    await vi.waitFor(() => expect(screen.queryByRole("region", { name: "Label this answer" })).toBeNull());
    expect((screen.getByLabelText("Your answer to write") as HTMLTextAreaElement).value).toBe("");
  });
});

describe("labeled set", () => {
  const withItems = () => set(item("a", [true, true]), item("b", [true, false]), item("c", [false, false]));

  it("shows the make-up and every item, and deletes one", async () => {
    const deleteLabel = vi.fn(async (_id: string) => set(item("a", [true, true])));
    const { user } = setup({ listLabels: async () => withItems(), deleteLabel });
    await user.click(await screen.findByRole("tab", { name: /Labeled set \(3\)/ }));
    expect(screen.getByText(/Answers covering all key points/).textContent).toContain("all key points: 1 · some: 1 · none: 1");
    const rows = screen.getAllByRole("row");
    expect(within(rows[2]!).getByText("1/2")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Delete label: Answer text b/ }));
    expect(deleteLabel).toHaveBeenCalledWith("b");
    expect(await screen.findByText(/Labeled set \(1\)/)).toBeTruthy();
  });

  it("copies the dataset as JSON lines", async () => {
    const writeText = vi.fn(async (_t: string) => {});
    const { user } = setup({ listLabels: async () => withItems(), exportLabels: async () => '{"id":"a"}\n' });
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true }); // after setup: user-event installs its own stub
    await user.click(await screen.findByRole("tab", { name: /Labeled set/ }));
    await user.click(screen.getByRole("button", { name: "Copy as JSON lines" }));
    expect(writeText).toHaveBeenCalledWith('{"id":"a"}\n');
    expect(await screen.findByRole("status")).toBeTruthy();
  });

  it("says when nothing is labeled", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("tab", { name: /Labeled set/ }));
    expect(screen.getByText("Nothing labeled yet.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Copy as JSON lines" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("running a calibration", () => {
  const tenItems = () => set(...Array.from({ length: 12 }, (_, i) => item(`i${i}`, [i % 2 === 0])));

  it("is disabled until enough answers are labeled", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("tab", { name: "Run calibration" }));
    expect((screen.getByRole("button", { name: "Run calibration" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Label at least 10 answers first/)).toBeTruthy();
  });

  it("runs with the chosen scorer and limits, shows warnings and the recommendation, and applies it", async () => {
    const runCalibration = vi.fn(async (_s: "lexical" | "local", _c?: object) => run());
    const applyCalibration = vi.fn(async () => ({}) as never);
    const { user } = setup({ listLabels: async () => tenItems(), runCalibration, applyCalibration });
    await user.click(await screen.findByRole("tab", { name: "Run calibration" }));
    await user.clear(screen.getByLabelText(/Most unearned credit/));
    await user.type(screen.getByLabelText(/Most unearned credit/), "0.01");
    await user.click(screen.getByRole("button", { name: "Run calibration" }));
    expect(runCalibration).toHaveBeenCalledWith("lexical", { maxFalseAccept: 0.01, maxFalseReject: 0.1, maxMisgrade: 0.1, minCoverage: 0.05 });
    const result = within(await screen.findByRole("region", { name: "Calibration result" }));
    expect(result.getByText(/Only 36 labeled answers/)).toBeTruthy();
    expect(result.getByText(/covered at 0.55, contradiction at 0.7, confirm-only/)).toBeTruthy();
    expect(result.getByText(/Settles 40.0% of answers; unearned credit 1.0%/)).toBeTruthy();
    await user.click(result.getByRole("button", { name: "Use these thresholds" }));
    expect(applyCalibration).toHaveBeenCalledWith({ covered: 0.55, missed: 0.3, contradiction: 0.7, confirmOnly: true });
    expect(await result.findByText(/Switch on the word-overlap check in Settings/)).toBeTruthy();
    expect((result.getByRole("button", { name: "Use these thresholds" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("says when no setting is good enough, and shows run errors", async () => {
    const { user } = setup({ listLabels: async () => tenItems(), runCalibration: vi.fn().mockResolvedValueOnce(run({ best: null, warnings: [] })).mockRejectedValueOnce(new Error("Local models need the transformers.js runtime.")) });
    await user.click(await screen.findByRole("tab", { name: "Run calibration" }));
    await user.click(screen.getByRole("button", { name: "Run calibration" }));
    expect(await screen.findByText(/No setting met the limits/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use these thresholds" })).toBeNull();
    await user.selectOptions(screen.getByLabelText("Scorer to measure"), "local");
    await user.click(screen.getByRole("button", { name: "Run calibration" }));
    expect((await screen.findByRole("alert")).textContent).toContain("transformers.js runtime");
  });
});
