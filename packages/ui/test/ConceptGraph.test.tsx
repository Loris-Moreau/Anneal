// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ConceptGraph, type GraphNode } from "../src";

const nodes: GraphNode[] = [
  { id: "a", title: "Atoms", prerequisites: [] },
  { id: "b", title: "Molecules and their bonds in living cells", prerequisites: ["a"] },
  { id: "c", title: "Cells", prerequisites: ["b", "wiki:Energy"] },
  { id: "d", title: "Unrelated", prerequisites: [] },
];

describe("ConceptGraph", () => {
  it("draws every concept and every in-deck prerequisite arrow", () => {
    const { container } = render(<ConceptGraph nodes={nodes} />);
    expect(screen.getAllByRole("button")).toHaveLength(4);
    expect(container.querySelectorAll("[data-edge]")).toHaveLength(2);
    expect(screen.getByRole("group", { name: "Concept graph" })).toBeTruthy();
  });

  it("clips long titles but keeps the whole title as a tooltip and in the accessible name", () => {
    render(<ConceptGraph nodes={nodes} />);
    expect(screen.getByText(/^Molecules and their bon…$/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Molecules and their bonds in living cells/ })).toBeTruthy();
    expect(document.querySelector("title")?.textContent).toBeTruthy();
  });

  it("selects on click and on Enter or Space", async () => {
    const onSelect = vi.fn();
    render(<ConceptGraph nodes={nodes} onSelect={onSelect} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Atoms" }));
    screen.getByRole("button", { name: /Cells/ }).focus();
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    expect(onSelect.mock.calls).toEqual([["a"], ["c"], ["c"]]);
  });

  it("highlights the selection with its ancestors and descendants, and dims the rest", () => {
    const { container } = render(<ConceptGraph nodes={nodes} selectedId="b" />);
    const related = [...container.querySelectorAll("[data-related]")].map((g) => g.getAttribute("data-node")).sort();
    expect(related).toEqual(["a", "b", "c"]);
    expect([...container.querySelectorAll("[data-edge][data-active]")].map((e) => e.getAttribute("data-edge")).sort()).toEqual(["a>b", "b>c"]);
    expect(screen.getByRole("button", { name: "Atoms" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("button", { name: /Molecules/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("shows captions, falls back to the outside-prerequisite count, and applies tones", () => {
    const { container } = render(<ConceptGraph nodes={nodes} captions={{ a: "5 cards" }} tones={{ a: "good" }} />);
    expect(screen.getByRole("button", { name: "Atoms, 5 cards" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cells, 1 outside" })).toBeTruthy();
    expect((container.querySelector('[data-node="a"] rect') as SVGRectElement).getAttribute("style")).toContain("var(--good");
  });

  it("explains an empty graph and reports links left out because of cycles", () => {
    const { unmount } = render(<ConceptGraph nodes={[]} />);
    expect(screen.getByText("This deck has no concepts.")).toBeTruthy();
    unmount();
    render(<ConceptGraph nodes={[{ id: "a", title: "A", prerequisites: ["b"] }, { id: "b", title: "B", prerequisites: ["a"] }]} />);
    expect(screen.getByText(/1 prerequisite link\(s\) were left out/)).toBeTruthy();
  });
});
