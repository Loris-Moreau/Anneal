import { describe, expect, it } from "vitest";
import { layoutGraph, relatives, type GraphNode } from "../src";

const n = (id: string, ...prerequisites: string[]): GraphNode => ({ id, title: id.toUpperCase(), prerequisites });
const layerOf = (nodes: GraphNode[]) => Object.fromEntries(layoutGraph(nodes).nodes.map((p) => [p.id, p.layer]));

describe("layoutGraph", () => {
  it("puts a concept one layer below its deepest prerequisite", () => {
    expect(layerOf([n("a"), n("b", "a"), n("c", "a"), n("d", "b", "c"), n("e", "a", "d")])).toEqual({ a: 0, b: 1, c: 1, d: 2, e: 3 });
  });

  it("gives every edge a downward direction, from the required concept to the one that needs it", () => {
    const g = layoutGraph([n("a"), n("b", "a"), n("c", "b")]);
    expect(g.edges.map((e) => [e.from, e.to])).toEqual([["a", "b"], ["b", "c"]]);
    for (const e of g.edges) expect(e.y2).toBeGreaterThan(e.y1);
  });

  it("is deterministic and keeps all nodes inside the reported size", () => {
    const nodes = [n("a"), n("b"), n("c", "a", "b"), n("d", "c"), n("e", "c"), n("f", "d", "e")];
    const g1 = layoutGraph(nodes);
    expect(layoutGraph(nodes)).toEqual(g1);
    for (const p of g1.nodes) {
      expect(p.x - g1.nodeWidth / 2).toBeGreaterThanOrEqual(0);
      expect(p.x + g1.nodeWidth / 2).toBeLessThanOrEqual(g1.width);
      expect(p.y + g1.nodeHeight / 2).toBeLessThanOrEqual(g1.height);
    }
    expect(new Set(g1.nodes.map((p) => `${p.layer}:${p.x}`)).size).toBe(nodes.length);
  });

  it("orders each layer to uncross the edges where it can", () => {
    const g = layoutGraph([n("y"), n("x"), n("w", "y"), n("z", "x")]);
    const pos = Object.fromEntries(g.nodes.map((p) => [p.id, p.x]));
    expect(Math.sign(pos.w! - pos.z!)).toBe(Math.sign(pos.y! - pos.x!));
  });

  it("copes with a cycle, a self-reference and a duplicate link by ignoring the offending links", () => {
    const g = layoutGraph([n("a", "c"), n("b", "a"), n("c", "b", "c", "b")]);
    expect(g.ignoredEdges).toBe(2);
    expect(Object.fromEntries(g.nodes.map((p) => [p.id, p.layer]))).toEqual({ a: 1, b: 2, c: 0 }); // c lost its links to b and itself, so it is the root
  });

  it("counts prerequisites outside the deck instead of drawing them", () => {
    const g = layoutGraph([n("a", "wiki:Energy", "wiki:Work"), n("b", "a")]);
    expect(g.nodes.find((p) => p.id === "a")!.external).toBe(2);
    expect(g.edges).toHaveLength(1);
  });

  it("handles an empty deck and a single concept", () => {
    expect(layoutGraph([])).toMatchObject({ nodes: [], edges: [], width: 40, height: 40 });
    const one = layoutGraph([n("a")]);
    expect(one.nodes).toHaveLength(1);
    expect(one.width).toBe(one.nodeWidth + 40);
  });

  it("centres narrower layers under wider ones", () => {
    const g = layoutGraph([n("a"), n("b"), n("c"), n("d", "a")]);
    const row0 = g.nodes.filter((p) => p.layer === 0).map((p) => p.x);
    const mid = (Math.min(...row0) + Math.max(...row0)) / 2;
    expect(g.nodes.find((p) => p.id === "d")!.x).toBeCloseTo(g.width / 2, 5);
    expect(mid).toBeCloseTo(g.width / 2, 5);
  });
});

describe("relatives", () => {
  const g = layoutGraph([n("a"), n("b", "a"), n("c", "b"), n("d", "a"), n("e")]);
  it("finds everything above and below a concept, transitively", () => {
    expect([...relatives(g.edges, "c", "ancestors")].sort()).toEqual(["a", "b"]);
    expect([...relatives(g.edges, "a", "descendants")].sort()).toEqual(["b", "c", "d"]);
    expect(relatives(g.edges, "e", "ancestors").size).toBe(0);
  });
});
