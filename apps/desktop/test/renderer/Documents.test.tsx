// @vitest-environment jsdom
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { DocumentFile, DocumentOptions, DocumentPreview } from "@anneal/workbench/shared";
import { Documents } from "../../src/renderer/components/Documents";
import { eventBus, fakeApi } from "./helpers";

const FILES: DocumentFile[] = [{ path: "C:\\d\\report.pdf", name: "report.pdf", bytes: 2048 }, { path: "C:\\d\\notes.docx", name: "notes.docx", bytes: 512 }];
const preview = (over: Partial<DocumentPreview> = {}): DocumentPreview => ({
  documents: [{ name: "report.pdf", format: "pdf", title: "Report", sections: 4, words: 3200, pages: 12, concepts: 3, warnings: ["removed 9 header, footer or page-number lines"] }, { name: "notes.docx", format: "docx", title: "Notes", sections: 2, words: 800, concepts: 1, warnings: [] }],
  errors: [], words: 4000, warnings: [],
  concepts: [{ id: "doc:report#a", title: "Cells", locator: "report.pdf, pages 1 to 3", words: 900, tokens: 1500, status: "planned" }, { id: "doc:report#b", title: "Energy", locator: "report.pdf, pages 4 to 6", words: 800, tokens: 0, status: "skipped", note: "over the concept budget" }],
  llm: { calls: 1, estimatedInputTokens: 1500, firstPrompt: { conceptId: "doc:report#a", system: "SYS RULES", user: "USER TEXT" } }, draftExists: false, ...over,
});

function setup(over: Parameters<typeof fakeApi>[0] = {}, picks: DocumentFile[][] = [FILES]) {
  const bus = eventBus();
  const queue = [...picks];
  const pickFiles = vi.fn(async () => queue.shift() ?? []);
  const api = fakeApi(over);
  const onOpenDraft = vi.fn();
  const onOpenSettings = vi.fn();
  render(<Documents api={api} bridge={{ onEvent: bus.onEvent, pickFiles }} onOpenDraft={onOpenDraft} onOpenSettings={onOpenSettings} />);
  return { api, bus, pickFiles, onOpenDraft, onOpenSettings, user: userEvent.setup() };
}
const addFiles = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Add documents…" }));

describe("Documents", () => {
  it("lists picked files with sizes, fills the title from the first one, and lets you remove a file", async () => {
    const { user } = setup();
    expect((screen.getByRole("button", { name: "Preview (no cost)" }) as HTMLButtonElement).disabled).toBe(true);
    await addFiles(user);
    const list = within(await screen.findByRole("list", { name: "Documents" }));
    expect(list.getByText("report.pdf")).toBeTruthy();
    expect(list.getByText("2.0 KB")).toBeTruthy();
    expect((screen.getByLabelText("Deck title") as HTMLInputElement).value).toBe("report");
    await user.click(list.getByRole("button", { name: "Remove report.pdf" }));
    expect(list.queryByText("report.pdf")).toBeNull();
    expect(list.getByText("notes.docx")).toBeTruthy();
  });

  it("does not add the same file twice, and keeps a title you typed", async () => {
    const { user } = setup({}, [FILES, FILES.slice(0, 1)]);
    await user.type(screen.getByLabelText("Deck title"), "My course");
    await addFiles(user);
    await addFiles(user);
    expect(within(await screen.findByRole("list", { name: "Documents" })).getAllByRole("listitem")).toHaveLength(2);
    expect((screen.getByLabelText("Deck title") as HTMLInputElement).value).toBe("My course");
  });

  it("offers private and every open license, defaulting to private", async () => {
    setup();
    const select = screen.getByLabelText("Who may use this content") as HTMLSelectElement;
    expect(select.value).toBe("private");
    expect([...select.options].map((o) => o.value)).toEqual(expect.arrayContaining(["private", "CC-BY-SA-4.0", "CC-BY-4.0", "CC0-1.0"]));
    expect(screen.getByText(/cannot be published/)).toBeTruthy();
  });

  it("previews with exactly the chosen options and shows documents, concepts, tokens and the first prompt", async () => {
    const previewDocuments = vi.fn(async () => preview());
    const { user } = setup({ previewDocuments });
    await addFiles(user);
    await user.type(screen.getByLabelText("Max concepts"), "a12");
    await user.selectOptions(screen.getByLabelText("Concept links"), "none");
    await user.click(screen.getByRole("button", { name: "Preview (no cost)" }));
    expect(previewDocuments).toHaveBeenCalledWith({ files: ["C:\\d\\report.pdf", "C:\\d\\notes.docx"], title: "report", license: "private", llm: true, prerequisites: "none", maxConcepts: 12 });
    const p = within(await screen.findByRole("region", { name: "Preview" }));
    expect(p.getByText("2 documents, 2 concepts, 4000 words")).toBeTruthy();
    expect(p.getByText("removed 9 header, footer or page-number lines")).toBeTruthy();
    expect(p.getByText("report.pdf, pages 1 to 3")).toBeTruthy();
    expect(p.getByText("over the concept budget")).toBeTruthy();
    expect(p.getByText(/1 call, about 1500 input tokens/)).toBeTruthy();
    expect(p.getByText(/SYS RULES/).textContent).toContain("USER TEXT");
    expect(p.getByText("nothing was sent anywhere")).toBeTruthy();
  });

  it("falls back to reading order when the model is switched off, since links need the model", async () => {
    const previewDocuments = vi.fn(async (_o: DocumentOptions) => preview({ llm: undefined }));
    const { user } = setup({ previewDocuments });
    await addFiles(user);
    await user.click(screen.getByLabelText(/Write understanding cards/));
    expect((screen.getByLabelText("Concept links") as HTMLSelectElement).value).toBe("sequence");
    await user.click(screen.getByRole("button", { name: "Preview (no cost)" }));
    expect(previewDocuments.mock.calls[0]![0]).toMatchObject({ llm: false, prerequisites: "sequence" });
    expect(await screen.findByText(/concept skeleton without cards/)).toBeTruthy();
  });

  it("lists files that could not be read and warns about an existing draft", async () => {
    const { user } = setup({ previewDocuments: async () => preview({ errors: [{ name: "scan.pdf", message: "scan.pdf: this PDF has no text layer (it looks scanned); OCR is not supported" }], draftExists: true }) });
    await addFiles(user);
    await user.click(screen.getByRole("button", { name: "Preview (no cost)" }));
    expect(within(await screen.findByRole("list", { name: "Files that could not be read" })).getByText(/no text layer/)).toBeTruthy();
    expect(screen.getByText(/keeps your decisions for cards that did not change/)).toBeTruthy();
  });

  it("shows a preview failure", async () => {
    const { user } = setup({ previewDocuments: async () => { throw new Error("bad.docx: the file is damaged"); } });
    await addFiles(user);
    await user.click(screen.getByRole("button", { name: "Preview (no cost)" }));
    expect((await screen.findByRole("alert")).textContent).toContain("damaged");
  });

  it("generates, follows progress, and opens the draft; a cancel button appears while it runs", async () => {
    const startDocumentGeneration = vi.fn(async () => ({ jobId: "job-1" }));
    const cancelJob = vi.fn(async () => {});
    const { bus, onOpenDraft, user } = setup({ startDocumentGeneration, cancelJob });
    await addFiles(user);
    await user.selectOptions(screen.getByLabelText("Who may use this content"), "CC-BY-4.0");
    await user.click(screen.getByRole("button", { name: "Generate deck" }));
    expect(startDocumentGeneration).toHaveBeenCalledWith({ files: ["C:\\d\\report.pdf", "C:\\d\\notes.docx"], title: "report", license: "CC-BY-4.0", llm: true, prerequisites: "model" });
    act(() => bus.emit({ jobId: "job-1", type: "stage", stage: "build", message: "3 concepts from 2 document(s)" }));
    expect(await screen.findByText(/Building: 3 concepts/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancelJob).toHaveBeenCalledWith("job-1");
    act(() => bus.emit({ jobId: "job-1", type: "done", draftId: "doc-report" }));
    await user.click(await screen.findByRole("button", { name: "Review the draft" }));
    expect(onOpenDraft).toHaveBeenCalledWith("doc-report");
  });

  it("sends the user to Settings when the model is not configured", async () => {
    const { bus, onOpenSettings, user } = setup({ startDocumentGeneration: async () => ({ jobId: "job-1" }) });
    await addFiles(user);
    await user.click(screen.getByRole("button", { name: "Generate deck" }));
    act(() => bus.emit({ jobId: "job-1", type: "error", message: "Set ANNEAL_LLM_MODEL to a model id your provider offers." }));
    await user.click(await screen.findByRole("button", { name: "Open settings" }));
    expect(onOpenSettings).toHaveBeenCalled();
  });

  it("shows an error when the file dialog fails", async () => {
    const bus = eventBus();
    render(<Documents api={fakeApi()} bridge={{ onEvent: bus.onEvent, pickFiles: async () => { throw new Error("dialog crashed"); } }} onOpenDraft={() => {}} onOpenSettings={() => {}} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Add documents…" }));
    expect((await screen.findByRole("alert")).textContent).toContain("dialog crashed");
  });
});
