import { describe, expect, it, vi } from "vitest";
import type { ChatClient } from "@anneal/llm";
import { createWorkbench, memorySecretStore, SettingsService, type DocumentOptions, type JobEvent, type Workbench } from "../src";
import { bytes, docx, pdf } from "../../ingest/test/fixtures";
import { hangingClient, makeRepo, passageClient, tmp } from "./helpers";

const para = (n: number, w: string) => Array.from({ length: n }, (_, i) => `${w}${i} stays here because the sentence is long enough to be a real claim about the topic.`).join(" ");
/** A report with two chapters, long enough to become two concepts. */
const report = docx([["Heading1", "Cells"], para(14, "cell"), ["Heading1", "Energy"], para(14, "energy")], "Biology Report");
const notes = bytes(`Chapter 1\n\n${para(14, "note")}`);
const FILES: Record<string, Uint8Array> = { "/docs/report.docx": report, "/docs/notes.txt": notes, "/docs/broken.docx": bytes("not a zip"), "/docs/scan.pdf": pdf([{ lines: [] }]) };

async function setup(opts: { client?: () => ChatClient; configure?: boolean } = {}) {
  const dir = await tmp();
  const repo = await makeRepo();
  const settings = new SettingsService(`${dir}/settings.json`, memorySecretStore(), {});
  await settings.save({ decksRepo: repo, ...(opts.configure === false ? {} : { llm: { model: "m" }, apiKey: "k" }) });
  let n = 0;
  const wb = createWorkbench({
    settings, draftsDir: `${dir}/drafts`, llmCacheDir: `${dir}/cache`, newId: () => `job-${++n}`,
    createClient: () => (opts.client ?? passageClient)(),
    readFile: async (p) => { const f = FILES[p]; if (!f) throw new Error("ENOENT: no such file"); return f; },
  });
  const events: JobEvent[] = [];
  wb.subscribe((e) => events.push(e));
  const until = (type: JobEvent["type"]) => vi.waitFor(() => { const e = events.find((x) => x.type === type); if (!e) throw new Error(`no ${type} event yet`); return e; }, { timeout: 8000 });
  return { wb, events, until, repo };
}
const options = (over: Partial<DocumentOptions> = {}): DocumentOptions => ({ files: ["/docs/report.docx", "/docs/notes.txt"], title: "Bio Pack", license: "private", llm: true, prerequisites: "none", ...over });
const approve = (wb: Workbench, ...paths: string[]) => wb.approveFiles(paths.length ? paths : Object.keys(FILES));

describe("previewDocuments", () => {
  it("reads several documents and shows what they would become, without calling the model", async () => {
    const client = passageClient();
    const { wb } = await setup({ client: () => client });
    approve(wb);
    const p = await wb.api.previewDocuments(options());
    expect(p.documents.map((d) => [d.name, d.format, d.sections])).toEqual([["report.docx", "docx", 2], ["notes.txt", "txt", 1]]);
    expect(p.concepts.map((c) => c.title)).toEqual(["Cells", "Energy", "Chapter 1"]);
    expect(p.concepts.map((c) => c.locator)).toEqual(["report.docx, Cells", "report.docx, Energy", "notes.txt, Chapter 1"]);
    expect(p.llm).toMatchObject({ calls: 3 });
    expect(p.llm!.estimatedInputTokens).toBeGreaterThan(300);
    expect(p.concepts.every((c) => c.tokens > 0 && c.status === "planned")).toBe(true);
    expect(p).toMatchObject({ errors: [], draftExists: false, words: expect.any(Number) });
    expect(client.calls).toBe(0);
  });

  it("reports files it cannot read but still previews the rest, and fails with every reason when none can be read", async () => {
    const { wb } = await setup();
    approve(wb);
    const p = await wb.api.previewDocuments(options({ files: ["/docs/report.docx", "/docs/broken.docx", "/docs/scan.pdf", "/docs/missing.docx"] }));
    expect(p.errors.map((e) => e.name)).toEqual(["broken.docx", "scan.pdf", "missing.docx"]);
    expect(p.errors[1]!.message).toMatch(/no text layer/);
    await expect(wb.api.previewDocuments(options({ files: ["/docs/broken.docx", "/docs/scan.pdf"] }))).rejects.toThrow(/broken\.docx.*\n.*scan\.pdf/);
  });

  it("never reads a file the user did not pick with the file dialog", async () => {
    const { wb } = await setup();
    approve(wb, "/docs/report.docx");
    const p = await wb.api.previewDocuments(options({ files: ["/docs/report.docx", "/docs/notes.txt"] }));
    expect(p.errors).toEqual([{ name: "notes.txt", message: "notes.txt: this file was not chosen with the file picker" }]);
    await expect(wb.api.previewDocuments(options({ files: ["/etc/passwd"] }))).rejects.toThrow(/not chosen with the file picker/);
  });

  it("needs a title and at least one file, and skips the model sizing when the model is off", async () => {
    const { wb } = await setup();
    approve(wb);
    await expect(wb.api.previewDocuments(options({ title: "  " }))).rejects.toThrow(/title/);
    await expect(wb.api.previewDocuments(options({ files: [] }))).rejects.toThrow(/at least one document/);
    const off = await wb.api.previewDocuments(options({ llm: false }));
    expect(off.llm).toBeUndefined();
    expect(off.concepts.every((c) => c.status === "no cards")).toBe(true);
  });
});

describe("startDocumentGeneration", () => {
  it("builds a local-only draft with cards that point at their source file and section", async () => {
    const { wb, until, events } = await setup();
    approve(wb);
    await wb.api.startDocumentGeneration(options());
    await until("done");
    expect(events.filter((e) => e.type === "stage").map((e) => (e as { stage: string }).stage)).toEqual(["fetch", "build", "llm", "save"]);
    const [row] = await wb.api.listDrafts();
    expect(row).toMatchObject({ id: "doc-bio-pack", llmPending: row!.llmCards });
    const view = await wb.api.loadDraft("doc-bio-pack");
    expect(view.deck.meta).toMatchObject({ license: "all-rights-reserved", localOnly: true, source: { kind: "other", ref: "report.docx, notes.txt" } });
    expect(view.deck.meta.sources!.map((s) => s.name)).toEqual(["report.docx", "notes.txt"]);
    expect(view.deck.cards.length).toBeGreaterThan(0);
    expect(new Set(view.deck.cards.map((c) => c.source?.locator))).toEqual(expect.objectContaining({}));
    for (const c of view.deck.cards) expect(c.source!.locator).toMatch(/^(report\.docx, (Cells|Energy)|notes\.txt, Chapter 1)$/);
    expect(view.reports.counts).toMatchObject({ documents: 2, concepts: 3 });
  });

  it("will not publish a private deck, and says why", async () => {
    const { wb, until } = await setup();
    approve(wb);
    await wb.api.startDocumentGeneration(options());
    await until("done");
    const view = await wb.api.loadDraft("doc-bio-pack");
    await wb.api.setReview("doc-bio-pack", view.deck.cards.map((c) => c.id), "approved");
    const preview = await wb.api.previewPublish("doc-bio-pack");
    expect(preview.issues.join()).toMatch(/local-only/);
  });

  it("marks the deck publishable when an open license is chosen", async () => {
    const { wb, until } = await setup();
    approve(wb);
    await wb.api.startDocumentGeneration(options({ license: "CC-BY-SA-4.0" }));
    await until("done");
    expect((await wb.api.loadDraft("doc-bio-pack")).deck.meta).toMatchObject({ license: "CC-BY-SA-4.0", localOnly: false });
  });

  it("lets the model propose prerequisites, drops cycles, and carries on if that step fails", async () => {
    const real = passageClient();
    const edgesJson = '{"concepts":[{"n":1,"requires":[]},{"n":2,"requires":[1]},{"n":3,"requires":[2,3]}]}';
    const client = { ...real, model: "m", stats: real.stats, complete: async (i: { system: string; user: string }) => (/prerequisite map/.test(i.system) ? { text: edgesJson, usage: { promptTokens: 1, completionTokens: 1 }, mode: "schema" as const } : real.complete(i)) } as unknown as ChatClient;
    const a = await setup({ client: () => client });
    approve(a.wb);
    await a.wb.api.startDocumentGeneration(options({ prerequisites: "model" }));
    await a.until("done");
    const deck = (await a.wb.api.loadDraft("doc-bio-pack")).deck;
    expect(deck.concepts.map((c) => c.prerequisites.length)).toEqual([0, 1, 1]);
    expect(deck.concepts[1]!.prerequisites).toEqual([deck.concepts[0]!.id]);

    const broken = { ...real, model: "m", stats: real.stats, complete: async (i: { system: string; user: string }) => { if (/prerequisite map/.test(i.system)) throw new Error("boom"); return real.complete(i); } } as unknown as ChatClient;
    const b = await setup({ client: () => broken });
    approve(b.wb);
    await b.wb.api.startDocumentGeneration(options({ prerequisites: "model" }));
    await b.until("done");
    const view = await b.wb.api.loadDraft("doc-bio-pack");
    expect(view.deck.concepts.every((c) => c.prerequisites.length === 0)).toBe(true);
    expect(view.reports.warnings.join()).toMatch(/could not propose prerequisites: boom/);
  });

  it("chains concepts in reading order for 'sequence', without needing the model", async () => {
    const { wb, until } = await setup({ configure: false });
    approve(wb);
    await wb.api.startDocumentGeneration(options({ llm: false, prerequisites: "sequence" }));
    await until("done");
    const view = await wb.api.loadDraft("doc-bio-pack");
    expect(view.deck.cards).toEqual([]);
    expect(view.deck.concepts.map((c) => c.prerequisites.length)).toEqual([0, 1, 0]); // the second file starts its own chain
    expect(view.reports.warnings.join()).toMatch(/concept skeleton/);
  });

  it("reports an unconfigured model as an error event, and cancellation as cancelled with nothing saved", async () => {
    const a = await setup({ configure: false });
    approve(a.wb);
    await a.wb.api.startDocumentGeneration(options());
    expect(await a.until("error")).toMatchObject({ message: expect.stringContaining("ANNEAL_LLM_MODEL") });

    const b = await setup({ client: hangingClient });
    approve(b.wb);
    const { jobId } = await b.wb.api.startDocumentGeneration(options());
    await vi.waitFor(() => { if (!b.events.some((e) => e.type === "log" || (e.type === "stage" && e.stage === "llm"))) throw new Error("not started"); });
    await new Promise((r) => setTimeout(r, 30));
    await b.wb.api.cancelJob(jobId);
    await b.until("cancelled");
    expect(await b.wb.api.listDrafts()).toEqual([]);
  });

  it("refuses files that were not picked, as an error event", async () => {
    const { wb, until } = await setup();
    await wb.api.startDocumentGeneration(options());
    expect(await until("error")).toMatchObject({ message: expect.stringContaining("not chosen with the file picker") });
  });
});
