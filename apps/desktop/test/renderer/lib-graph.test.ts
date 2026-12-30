import { describe, expect, it } from "vitest";
import type { KnowledgeGraph } from "@anneal/workbench/shared";
import { filterGraph } from "../../src/renderer/lib-graph";

const node = (id: string, decks: string[], cards = 1) => ({ id, label: id.toUpperCase(), decks, ghost: decks.length === 0, cards });
const g: KnowledgeGraph = {
  nodes: [node("a", ["d1"]), node("b", ["d1", "d2"]), node("c", ["d2"]), node("x", ["d3"]), node("g1", []), node("g2", [])],
  edges: [{ source: "a", target: "b" }, { source: "b", target: "c" }, { source: "g1", target: "a" }, { source: "g2", target: "x" }, { source: "c", target: "x" }],
  decks: [{ id: "d1", title: "One", concepts: 2, cards: 2, draft: false }, { id: "d2", title: "Two", concepts: 2, cards: 2, draft: false }, { id: "d3", title: "Three", concepts: 1, cards: 1, draft: true }],
  skipped: [],
};
const all = new Set(["d1", "d2", "d3"]);
const ids = (v: { nodes: { id: string }[] }) => v.nodes.map((n) => n.id).sort();

describe("filterGraph", () => {
  it("shows everything by default, with ghosts hollow and weights from the card counts", () => {
    const v = filterGraph(g, { decks: all, ghosts: true, local: null });
    expect(ids(v)).toEqual(["a", "b", "c", "g1", "g2", "x"]);
    expect(v.edges).toHaveLength(5);
    expect(v.ghosts).toBe(2);
    expect(v.nodes.find((n) => n.id === "g1")).toMatchObject({ ghost: true, group: null });
    expect(v.nodes.find((n) => n.id === "a")).toMatchObject({ ghost: false, group: "d1", weight: 1 });
  });

  it("hides decks, keeps shared concepts while one of their decks is on, and drops ghosts that lose their neighbours", () => {
    const v = filterGraph(g, { decks: new Set(["d2"]), ghosts: true, local: null });
    expect(ids(v)).toEqual(["b", "c"]); // a belongs to d1 only; g1 touches only a; x and g2 are gone
    expect(v.nodes.find((n) => n.id === "b")!.group).toBe("d2"); // takes the colour of the enabled deck
    expect(v.edges).toEqual([{ source: "b", target: "c" }]);
    expect(filterGraph(g, { decks: new Set(), ghosts: true, local: null }).nodes).toEqual([]);
  });

  it("can hide ghosts", () => {
    const v = filterGraph(g, { decks: all, ghosts: false, local: null });
    expect(ids(v)).toEqual(["a", "b", "c", "x"]);
    expect(v.ghosts).toBe(0);
  });

  it("narrows to the neighbourhood of a concept, in both directions, and ignores a concept that is not shown", () => {
    expect(ids(filterGraph(g, { decks: all, ghosts: true, local: { id: "b", depth: 1 } }))).toEqual(["a", "b", "c"]);
    expect(ids(filterGraph(g, { decks: all, ghosts: true, local: { id: "b", depth: 2 } }))).toEqual(["a", "b", "c", "g1", "x"]);
    expect(ids(filterGraph(g, { decks: all, ghosts: true, local: { id: "b", depth: 0 } }))).toEqual(["b"]);
    expect(filterGraph(g, { decks: new Set(["d3"]), ghosts: false, local: { id: "a", depth: 1 } }).nodes.map((n) => n.id)).toEqual(["x"]);
  });
});
