// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { KnowledgeGraph } from "@anneal/workbench/shared";
import { KnowledgeGraphPage } from "../../src/renderer/components/KnowledgeGraphPage";
import { fakeApi } from "./helpers";

const graph = (over: Partial<KnowledgeGraph> = {}): KnowledgeGraph => ({
  nodes: [
    { id: "wiki:Energy", label: "Energy", decks: ["energy"], ghost: false, cards: 4 },
    { id: "wiki:Heat", label: "Heat", decks: ["heat"], ghost: false, cards: 2 },
    { id: "wiki:Work", label: "Work", decks: [], ghost: true, cards: 0 },
  ],
  edges: [{ source: "wiki:Energy", target: "wiki:Heat" }, { source: "wiki:Work", target: "wiki:Energy" }],
  decks: [{ id: "energy", title: "Energy deck", concepts: 1, cards: 4, draft: false }, { id: "heat", title: "Heat deck", concepts: 1, cards: 2, draft: false }],
  skipped: [], ...over,
});
const node = (id: string) => document.querySelector(`[data-node="${id}"]`) as SVGGElement;
const click = (id: string) => {
  fireEvent.pointerDown(node(id), { clientX: 1, clientY: 1, pointerId: 1 });
  fireEvent.pointerUp(node(id), { clientX: 1, clientY: 1, pointerId: 1 });
};
const detail = () => within(screen.getByRole("region", { name: "Concept detail" }));
const setup = (over: Parameters<typeof fakeApi>[0] = {}) => {
  const loadKnowledgeGraph = vi.fn(async (_o: { drafts: boolean }) => graph());
  const onOpenDeck = vi.fn();
  const api = fakeApi({ loadKnowledgeGraph, ...over });
  render(<KnowledgeGraphPage api={api} onOpenDeck={onOpenDeck} />);
  return { api, onOpenDeck, loadKnowledgeGraph, user: userEvent.setup() };
};

describe("KnowledgeGraphPage", () => {
  it("draws all concepts across decks, with a count line and hollow concepts", async () => {
    setup();
    await screen.findByRole("group", { name: "Network graph" });
    expect(document.querySelectorAll("[data-node]")).toHaveLength(3);
    expect(node("wiki:Work").hasAttribute("data-ghost")).toBe(true);
    expect(screen.getByText(/2 concepts, 2 links, 1 not yet in any deck \(hollow\)/)).toBeTruthy();
  });

  it("shows what a selected concept needs and what needs it, and navigates through those links", async () => {
    const { user } = setup();
    await screen.findByRole("group", { name: "Network graph" });
    click("wiki:Energy");
    expect(detail().getByRole("heading", { name: "Energy" })).toBeTruthy();
    expect(detail().getByText("4 cards · Energy deck")).toBeTruthy();
    await user.click(detail().getByRole("button", { name: "Work" })); // needs Work
    expect(detail().getByRole("heading", { name: "Work" })).toBeTruthy();
    expect(detail().getByText(/No deck defines this concept yet/)).toBeTruthy();
  });

  it("opens a concept's deck from the panel and on double-click", async () => {
    const { user, onOpenDeck } = setup();
    await screen.findByRole("group", { name: "Network graph" });
    click("wiki:Heat");
    await user.click(detail().getByRole("button", { name: "Open the deck" }));
    expect(onOpenDeck).toHaveBeenLastCalledWith("heat");
    fireEvent.doubleClick(node("wiki:Energy"));
    expect(onOpenDeck).toHaveBeenLastCalledWith("energy");
  });

  it("hides a deck's concepts, and hollow concepts, with the filters", async () => {
    const { user } = setup();
    await screen.findByRole("group", { name: "Network graph" });
    await user.click(within(screen.getByRole("list", { name: "Decks" })).getByLabelText(/Heat deck/));
    expect(document.querySelector('[data-node="wiki:Heat"]')).toBeNull();
    await user.click(screen.getByLabelText("Hollow concepts"));
    expect(document.querySelector('[data-node="wiki:Work"]')).toBeNull();
    expect(document.querySelectorAll("[data-node]")).toHaveLength(1);
  });

  it("narrows to the local graph of the selected concept", async () => {
    const { user } = setup({ loadKnowledgeGraph: async () => graph({ nodes: [...graph().nodes, { id: "wiki:Far", label: "Far", decks: ["heat"], ghost: false, cards: 1 }], edges: [...graph().edges, { source: "wiki:Heat", target: "wiki:Far" }] }) });
    await screen.findByRole("group", { name: "Network graph" });
    expect((screen.getByLabelText("Local graph depth") as HTMLSelectElement).disabled).toBe(true);
    click("wiki:Energy");
    await user.selectOptions(screen.getByLabelText("Local graph depth"), "1");
    expect([...document.querySelectorAll("[data-node]")].map((g) => g.getAttribute("data-node")).sort()).toEqual(["wiki:Energy", "wiki:Heat", "wiki:Work"]); // Far is two links away
  });

  it("searches concepts, and reloads including drafts when asked", async () => {
    const { user, loadKnowledgeGraph } = setup();
    await screen.findByRole("group", { name: "Network graph" });
    await user.type(screen.getByLabelText("Search concepts"), "heat");
    expect([...document.querySelectorAll("[data-match]")].map((g) => g.getAttribute("data-node"))).toEqual(["wiki:Heat"]);
    await user.click(screen.getByLabelText("Include drafts"));
    await vi.waitFor(() => expect(loadKnowledgeGraph).toHaveBeenLastCalledWith({ drafts: true }));
  });

  it("explains an empty graph, lists decks that could not be read, and shows errors with Retry", async () => {
    const empty = render(<KnowledgeGraphPage api={fakeApi({ loadKnowledgeGraph: async () => graph({ nodes: [], edges: [], decks: [] }) })} onOpenDeck={() => {}} />);
    expect(await screen.findByText(/No concepts yet/)).toBeTruthy();
    empty.unmount();
    const skipped = render(<KnowledgeGraphPage api={fakeApi({ loadKnowledgeGraph: async () => graph({ skipped: ["broken: unreadable"] }) })} onOpenDeck={() => {}} />);
    expect(await screen.findByText(/Not shown: broken: unreadable/)).toBeTruthy();
    skipped.unmount();
    render(<KnowledgeGraphPage api={fakeApi({ loadKnowledgeGraph: async () => { throw new Error("Set the Anneal-Decks folder in Settings"); } })} onOpenDeck={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toContain("Set the Anneal-Decks folder");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });
});
