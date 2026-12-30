// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { DocumentFile, ObsidianExport as Result } from "@anneal/workbench/shared";
import { Documents } from "../../src/renderer/components/Documents";
import { ObsidianExport } from "../../src/renderer/components/ObsidianExport";
import { eventBus, fakeApi } from "./helpers";

const result = (over: Partial<Result> = {}): Result => ({ folder: "D:\\Vault\\Anneal\\Biology", notes: 5, created: 4, updated: 1, removed: 0, skipped: [], ...over });

describe("ObsidianExport", () => {
  it("exports the chosen copy and reports what was written", async () => {
    const exportToObsidian = vi.fn(async (_id: string, _s: "published" | "draft") => result({ skipped: [{ name: "Cells", reason: "x" }] }));
    render(<ObsidianExport api={fakeApi({ exportToObsidian })} deckId="bio" source="draft" />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Export to Obsidian" }));
    expect(exportToObsidian).toHaveBeenCalledWith("bio", "draft");
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Wrote 5 notes to D:\\Vault\\Anneal\\Biology: 4 new, 1 updated, 0 removed.");
    expect(status.textContent).toContain("Left alone: Cells");
  });

  it("shows why it could not export, for example when no vault is set", async () => {
    render(<ObsidianExport api={fakeApi({ exportToObsidian: async () => { throw new Error("Choose your Obsidian vault folder in Settings first."); } })} deckId="bio" source="published" />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Export to Obsidian" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Choose your Obsidian vault folder");
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("Documents: Obsidian notes", () => {
  const notes: DocumentFile[] = [{ path: "D:\\V\\Biology\\Cells.md", name: "Biology/Cells.md", bytes: 2048 }, { path: "D:\\V\\Biology\\Energy.md", name: "Biology/Energy.md", bytes: 900 }, { path: "D:\\V\\Todo.md", name: "Todo.md", bytes: 100 }];
  const setup = (over: Parameters<typeof fakeApi>[0] = {}) => {
    const bus = eventBus();
    const api = fakeApi({ listVaultNotes: async () => notes, ...over });
    render(<Documents api={api} bridge={{ onEvent: bus.onEvent, pickFiles: async () => [] }} onOpenDraft={() => {}} onOpenSettings={() => {}} />);
    return { api, user: userEvent.setup() };
  };

  it("lists the vault's notes, filters them, and adds the chosen ones to the deck's documents", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Add Obsidian notes…" }));
    const picker = within(await screen.findByRole("region", { name: "Obsidian notes" }));
    expect(picker.getAllByRole("listitem")).toHaveLength(3);
    await user.type(picker.getByLabelText("Filter notes"), "biology");
    expect(picker.getAllByRole("listitem")).toHaveLength(2);
    await user.click(picker.getByRole("button", { name: "Select shown" }));
    await user.click(picker.getByRole("button", { name: "Add selected (2)" }));
    expect(screen.queryByRole("region", { name: "Obsidian notes" })).toBeNull();
    const list = within(screen.getByRole("list", { name: "Documents" }));
    expect(list.getByText("Biology/Cells.md")).toBeTruthy();
    expect(list.getByText("Biology/Energy.md")).toBeTruthy();
    expect((screen.getByLabelText("Deck title") as HTMLInputElement).value).toBe("Notes from my vault");
  });

  it("can pick single notes, does not add the same note twice, and can be closed", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Add Obsidian notes…" }));
    let picker = within(await screen.findByRole("region", { name: "Obsidian notes" }));
    expect((picker.getByRole("button", { name: "Add selected (0)" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(picker.getByLabelText(/Todo\.md/));
    await user.click(picker.getByRole("button", { name: "Add selected (1)" }));
    await user.click(screen.getByRole("button", { name: "Add Obsidian notes…" }));
    picker = within(await screen.findByRole("region", { name: "Obsidian notes" }));
    await user.click(picker.getByLabelText(/Todo\.md/));
    await user.click(picker.getByRole("button", { name: "Add selected (1)" }));
    expect(within(screen.getByRole("list", { name: "Documents" })).getAllByRole("listitem")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Add Obsidian notes…" }));
    await user.click(await screen.findByRole("button", { name: "Close" }));
    expect(screen.queryByRole("region", { name: "Obsidian notes" })).toBeNull();
  });

  it("says when the vault has no notes and shows why it could not be read", async () => {
    const a = setup({ listVaultNotes: async () => [] });
    await a.user.click(screen.getByRole("button", { name: "Add Obsidian notes…" }));
    expect(await screen.findByText(/No Markdown notes found/)).toBeTruthy();
  });

  it("shows an error when no vault is set", async () => {
    const { user } = setup({ listVaultNotes: async () => { throw new Error("Choose your Obsidian vault folder in Settings first."); } });
    await user.click(screen.getByRole("button", { name: "Add Obsidian notes…" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Choose your Obsidian vault folder");
  });
});
