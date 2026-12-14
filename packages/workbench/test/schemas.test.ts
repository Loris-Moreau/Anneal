import { describe, expect, it, vi } from "vitest";
import { API_ARGS, API_METHODS, createDispatcher, type WorkbenchApi } from "../src";

/** An API whose every method records its arguments. */
const recorder = () => {
  const calls: [string, unknown[]][] = [];
  const api = Object.fromEntries(API_METHODS.map((m) => [m, vi.fn(async (...a: unknown[]) => void calls.push([m, a]))])) as unknown as WorkbenchApi;
  return { api, calls, call: createDispatcher(api) };
};
const doc = { files: ["C:\\a.pdf"], title: "T", license: "private", llm: true, prerequisites: "model" };

describe("argument schemas", () => {
  it("cover exactly the methods of the API", () => {
    expect(Object.keys(API_ARGS).sort()).toEqual([...API_METHODS].sort());
  });

  it("let well-formed calls through, unchanged", async () => {
    const { call, calls } = recorder();
    await call("loadDeck", ["wiki-a"]);
    await call("startDocumentGeneration", [{ ...doc, maxConcepts: 20, maxChunkWords: 900 }]);
    await call("setReview", ["d", ["c1", "c2"], "approved"]);
    await call("listLabelCandidates", []);
    await call("listLabelCandidates", ["d"]);
    await call("saveSettings", [{ decksRepo: null, maxConcepts: NaN, llm: { temperature: null, rpm: 5 }, scoring: { lexical: true }, apiKey: "k" }]);
    await call("rateAnswer", ["d", "c", "partial"]);
    await call("runCalibration", ["lexical", { maxFalseAccept: 0.01 }]);
    expect(calls.map((c) => c[0])).toEqual(["loadDeck", "startDocumentGeneration", "setReview", "listLabelCandidates", "listLabelCandidates", "saveSettings", "rateAnswer", "runCalibration"]);
    expect(calls[1]![1][0]).toMatchObject({ files: ["C:\\a.pdf"], maxChunkWords: 900 });
  });

  it.each([
    ["loadDeck", [42], /loadDeck: 0/],
    ["loadDeck", [""], /loadDeck: 0/],
    ["loadDeck", [], /loadDeck/],
    ["loadDeck", ["a", "extra"], /loadDeck/],
    ["setReview", ["d", ["c"], "maybe"], /setReview: 2/],
    ["startGeneration", [{ title: "T", llm: true, surprise: 1 }], /startGeneration/],
    ["startGeneration", [{ title: "x".repeat(301), llm: true }], /startGeneration: 0.title/],
    ["previewDocuments", [{ ...doc, license: "do-what-you-like" }], /license/],
    ["previewDocuments", [{ ...doc, prerequisites: "everything" }], /prerequisites/],
    ["previewDocuments", [{ ...doc, maxChunkWords: 5 }], /maxChunkWords/],
    ["previewDocuments", [{ ...doc, files: Array.from({ length: 201 }, (_, i) => `f${i}`) }], /files/],
    ["editCard", ["d", "c", { id: "other" }], /editCard/],
    ["editCard", ["d", "c", { rubric: Array.from({ length: 11 }, () => "x") }], /rubric/],
    ["checkAnswer", ["d", "c", "x".repeat(20_001)], /checkAnswer: 2/],
    ["saveSettings", [{ apiKey: 5 }], /apiKey/],
    ["saveSettings", [{ unknownSetting: true }], /saveSettings/],
    ["saveLabel", [{ deckId: "d", cardId: "c", answer: "a", covered: ["yes"] }], /covered/],
    ["applyCalibration", [{ covered: 2, missed: 0, contradiction: 0, confirmOnly: true }], /covered/],
    ["rateAnswer", ["d", "c", "uncertain"], /rateAnswer: 2/],
  ])("rejects %s with %j", async (method, args, message) => {
    const { call, calls } = recorder();
    await expect(call(method, args)).rejects.toThrow(message as RegExp);
    expect(calls).toEqual([]); // nothing reached the workbench
  });
});
