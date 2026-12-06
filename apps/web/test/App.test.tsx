// @vitest-environment jsdom
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { serializeDeck } from "@anneal/core";
import { MemoryStore } from "@anneal/store";
import { App } from "../src/App";
import { AppProvider } from "../src/context";
import { deck, deckFiles, NOW, record, services } from "./helpers";

function mount(s = services()) {
  const view = render(
    <AppProvider services={s}>
      <App />
    </AppProvider>,
  );
  return { s, user: userEvent.setup(), unmount: view.unmount };
}
const nav = (name: string) => screen.getByRole("button", { name });
afterEach(() => vi.restoreAllMocks());

describe("My decks", () => {
  it("invites you to add decks when there are none", async () => {
    const { user } = mount();
    expect(await screen.findByText(/No decks yet/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add some" }));
    expect(screen.getByRole("heading", { name: "Add decks" })).toBeTruthy();
  });

  it("lists decks with what is due, new and learned, and opens a deck page with its graph", async () => {
    const s = services();
    await s.store.putDeck(record());
    const { user } = mount(s);
    const row = (await screen.findByRole("list", { name: "Your decks" })).querySelector("li")!;
    expect(within(row).getByText(/4 cards · 0 due · 4 new · 0 well learned/)).toBeTruthy();
    await user.click(within(row).getByRole("button", { name: "Biology" }));
    expect(await screen.findByRole("heading", { name: "Biology" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cells, 0/3 learned" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Organs, 0/1 learned" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Organs, 0/1 learned" }));
    expect(screen.getByText(/needs Cells/)).toBeTruthy();
  });

  it("studies from the list, saves progress, and shows it on return", async () => {
    const s = services();
    await s.store.putDeck(record());
    const { user } = mount(s);
    await user.click(await screen.findByRole("button", { name: "Study" }));
    for (let i = 0; i < 3; i++) { await user.click(await screen.findByRole("button", { name: "Show the answer" })); await user.click(screen.getByRole("button", { name: "Good" })); }
    await user.click(await screen.findByRole("button", { name: "Back" }));
    expect(await screen.findByRole("heading", { name: "Biology" })).toBeTruthy();
    expect(screen.getByText(/3 well learned|0 due/)).toBeTruthy();
    expect((await s.store.getStates("bio")).size).toBe(3);
  });

  it("removes a deck and its progress after confirmation only", async () => {
    const s = services();
    await s.store.putDeck(record());
    const { user } = mount(s);
    await user.click(await screen.findByRole("button", { name: "Biology" }));
    const confirm = vi.spyOn(window, "confirm");
    confirm.mockReturnValueOnce(false);
    await user.click(await screen.findByRole("button", { name: "Remove from this device" }));
    expect(await s.store.getDeck("bio")).not.toBeNull();
    confirm.mockReturnValueOnce(true);
    await user.click(screen.getByRole("button", { name: "Remove from this device" }));
    await waitFor(async () => expect(await s.store.getDeck("bio")).toBeNull());
    expect(await screen.findByText(/No decks yet/)).toBeTruthy();
  });
});

describe("Add decks", () => {
  it("adds a deck from the three picked files and refuses incomplete or damaged ones", async () => {
    const { s, user } = mount();
    await user.click(nav("Add decks"));
    await user.click(screen.getByRole("tab", { name: "From files" }));
    const input = screen.getByLabelText("Deck files");
    await user.upload(input, deckFiles().slice(0, 2));
    expect((await screen.findByRole("alert")).textContent).toContain("Missing: graph.json");
    await user.upload(input, deckFiles());
    expect(await screen.findByText('Added "Biology".')).toBeTruthy();
    expect((await s.store.listDecks()).map((d) => d.origin.kind)).toEqual(["file"]);
    const bad = deckFiles().map((f) => (f.name === "deck.jsonl" ? new File([serializeDeck(deck())["deck.jsonl"] + " "], "deck.jsonl") : f));
    await user.upload(input, bad);
    expect((await screen.findByRole("alert")).textContent).toMatch(/hash/);
  });

  const reply = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)), headers: { get: () => null } }) as unknown as Response;
  const files = serializeDeck(deck());
  const index = { version: 1, decks: [
    { id: "bio", title: "Biology", path: "decks/bio", source: { kind: "wikipedia", ref: "Biology" }, license: "CC-BY-SA-4.0", language: "en", cardCount: 4, conceptCount: 2, bytes: 1, sha256: JSON.parse(files["meta.json"]).sha256, pipelineVersion: "t" },
    { id: "chem", title: "Chemistry", path: "decks/chem", source: { kind: "wikipedia", ref: "Chemistry" }, license: "CC-BY-SA-4.0", language: "en", cardCount: 9, conceptCount: 3, bytes: 1, sha256: "x", pipelineVersion: "t" },
  ] };
  const net = () => vi.fn(async (url: string) => (url.includes("api.github.com") ? reply({ tag_name: "v1" }) : url.endsWith("index.json") ? reply(index) : reply((files as unknown as Record<string, string>)[url.split("/").pop()!] ?? "", true))) as unknown as typeof fetch;

  it("loads the repository's list, searches it, and downloads a deck at the release", async () => {
    const f = net();
    const { s, user } = mount(services({ fetch: f }));
    await user.click(nav("Add decks"));
    await user.click(screen.getByRole("button", { name: "Load the list" }));
    const list = await screen.findByRole("list", { name: "Available decks" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    await user.type(screen.getByLabelText("Search decks"), "chem");
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    await user.clear(screen.getByLabelText("Search decks"));
    await user.click(within(list).getAllByRole("button", { name: "Add" })[0]!);
    expect(await screen.findByText('Added "Biology".')).toBeTruthy();
    expect((await s.store.getDeck("bio"))!.origin).toEqual({ kind: "registry", ref: "Loris-Moreau/Anneal-Decks@v1" });
    expect(await within(list).findByRole("button", { name: "Re-download" })).toBeTruthy();
  });

  it("offers an update when the repository has a newer version of a deck you have", async () => {
    const s = services({ fetch: net() });
    await s.store.putDeck({ ...record(), deck: { ...deck(), meta: { ...deck().meta, sha256: "old" } } });
    const { user } = mount(s);
    await user.click(nav("Add decks"));
    await user.click(screen.getByRole("button", { name: "Load the list" }));
    expect(await screen.findByRole("button", { name: "Update" })).toBeTruthy();
  });

  it("shows why the list could not be loaded", async () => {
    const { user } = mount(services({ fetch: vi.fn(async () => reply("nope", false)) as unknown as typeof fetch }));
    await user.click(nav("Add decks"));
    await user.click(screen.getByRole("button", { name: "Load the list" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Could not load the deck list/);
  });
});

describe("Settings", () => {
  it("saves study limits, the repository and the judge, keeping the key out of backups, and validates", async () => {
    const { s, user } = mount();
    await user.click(nav("Settings"));
    const perDay = await screen.findByLabelText("New cards per day");
    await user.clear(perDay);
    await user.type(perDay, "7");
    await user.selectOptions(screen.getByLabelText("Provider"), "anthropic");
    await user.type(screen.getByLabelText("Model id"), "claude-x");
    await user.type(screen.getByLabelText("API key"), "sk-secret");
    await user.click(screen.getByLabelText(/Let a model judge/));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(await s.store.getSetting("study")).toEqual({ newPerDay: 7, retention: 0.9 });
    expect(await s.store.getSetting("llm")).toEqual({ provider: "anthropic", baseUrl: "", model: "claude-x", useJudge: true });
    expect(JSON.stringify(await s.store.exportBackup())).not.toContain("sk-secret");
    await user.clear(perDay);
    await user.type(perDay, "-3");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain("New cards per day");
  });

  it("downloads a backup and restores one, merging or replacing", async () => {
    const created: string[] = [];
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (b: Blob) => (created.push(String(b.size)), "blob:x"), revokeObjectURL: () => {} }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const s = services();
    await s.store.putDeck(record());
    const first = mount(s);
    const user = first.user;
    await user.click(nav("Settings"));
    await user.click(await screen.findByRole("button", { name: "Download a backup" }));
    expect(click).toHaveBeenCalled();
    expect(created.length).toBe(1);
    expect(await screen.findByText(/Backup downloaded/)).toBeTruthy();

    const backup = await s.store.exportBackup();
    first.unmount();
    const fresh = services();
    const { user: u2 } = mount(fresh);
    await u2.click(nav("Settings"));
    await u2.upload(await screen.findByLabelText("Backup file"), new File([JSON.stringify(backup)], "b.json"));
    expect(await screen.findByText(/Restored 1 deck\(s\), 0 card state\(s\) and 0 new review\(s\)/)).toBeTruthy();
    expect((await fresh.store.listDecks()).length).toBe(1);
    await u2.upload(screen.getByLabelText("Backup file"), new File(["not json"], "b.json"));
    expect((await screen.findByRole("alert")).textContent).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("can ask the browser to keep the data", async () => {
    Object.defineProperty(navigator, "storage", { value: { persist: async () => true }, configurable: true });
    const { user } = mount();
    await user.click(nav("Settings"));
    await user.click(await screen.findByRole("button", { name: "Ask the browser to keep my data" }));
    expect(await screen.findByText("The browser will keep your data.")).toBeTruthy();
  });
});

describe("navigation", () => {
  it("marks the current section, including while studying", async () => {
    const s = services();
    await s.store.putDeck(record());
    const { user } = mount(s);
    expect(nav("My decks").getAttribute("aria-current")).toBe("page");
    await user.click(await screen.findByRole("button", { name: "Study" }));
    expect(nav("My decks").getAttribute("aria-current")).toBe("page");
    await user.click(nav("Settings"));
    expect(nav("Settings").getAttribute("aria-current")).toBe("page");
    expect(NOW.getFullYear()).toBe(2026);
    await act(async () => {});
  });
});

void MemoryStore;
