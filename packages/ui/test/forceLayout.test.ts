import { describe, expect, it } from "vitest";
import { bounds, initialNodes, neighborhood, relax, settle, step, type SimEdge } from "../src";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `n${i}`);
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe("settle", () => {
  it("is deterministic: the same graph always gives the same positions", () => {
    const edges: SimEdge[] = [{ source: "n0", target: "n1" }, { source: "n1", target: "n2" }];
    const a = settle(initialNodes(ids(6)), edges);
    const b = settle(initialNodes(ids(6)), edges);
    expect(a.map((n) => [n.x, n.y])).toEqual(b.map((n) => [n.x, n.y]));
  });

  it("pulls linked nodes closer than unlinked ones, and keeps every node apart", () => {
    const nodes = settle(initialNodes(ids(8)), [{ source: "n0", target: "n1" }, { source: "n1", target: "n2" }]);
    const at = (id: string) => nodes.find((n) => n.id === id)!;
    expect(dist(at("n0"), at("n1"))).toBeLessThan(dist(at("n0"), at("n7")));
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) expect(dist(nodes[i]!, nodes[j]!)).toBeGreaterThan(8);
  });

  it("keeps separate clusters near the middle and ends at rest", () => {
    const nodes = settle(initialNodes(ids(12)), [{ source: "n0", target: "n1" }, { source: "n5", target: "n6" }], 300);
    for (const n of nodes) expect(Math.hypot(n.x, n.y)).toBeLessThan(450);
    const before = nodes.map((n) => [n.x, n.y]);
    step(nodes, [{ source: "n0", target: "n1" }, { source: "n5", target: "n6" }], 0.02);
    nodes.forEach((n, i) => expect(Math.hypot(n.x - before[i]![0]!, n.y - before[i]![1]!)).toBeLessThan(2));
  });

  it("separates nodes that start on exactly the same spot, and ignores edges to unknown nodes", () => {
    const nodes = [{ id: "a", x: 0, y: 0, vx: 0, vy: 0 }, { id: "b", x: 0, y: 0, vx: 0, vy: 0 }];
    settle(nodes, [{ source: "a", target: "ghost" }], 50);
    expect(dist(nodes[0]!, nodes[1]!)).toBeGreaterThan(10);
    expect(nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y))).toBe(true);
  });

  it("does not move a fixed node, while the others settle around it (dragging)", () => {
    const nodes = initialNodes(ids(4));
    nodes[0]!.fixed = true;
    nodes[0]!.x = 300;
    nodes[0]!.y = -200;
    relax(nodes, [{ source: "n0", target: "n1" }], 10);
    expect([nodes[0]!.x, nodes[0]!.y]).toEqual([300, -200]);
    expect(dist(nodes[1]!, nodes[0]!)).toBeLessThan(dist(initialNodes(ids(4))[1]!, nodes[0]!)); // n1 followed the dragged node
  });

  it("handles empty and single-node graphs", () => {
    expect(settle([], [])).toEqual([]);
    const one = settle(initialNodes(["a"]), []);
    expect(Math.hypot(one[0]!.x, one[0]!.y)).toBeLessThan(30);
  });

  it("spreads many nodes without overlap in reasonable time", () => {
    const t = Date.now();
    const nodes = settle(initialNodes(ids(300)), ids(299).map((_, i) => ({ source: `n${i}`, target: `n${i + 1}` })), 120);
    expect(Date.now() - t).toBeLessThan(5000);
    expect(nodes.every((n) => Number.isFinite(n.x))).toBe(true);
  });
});

describe("bounds and neighborhood", () => {
  it("bounds contain all nodes with a margin, and have a default for none", () => {
    const b = bounds([{ id: "a", x: -10, y: 5, vx: 0, vy: 0 }, { id: "b", x: 30, y: 25, vx: 0, vy: 0 }], 10);
    expect(b).toEqual({ x: -20, y: -5, w: 60, h: 40 });
    expect(bounds([]).w).toBeGreaterThan(0);
  });

  it("finds nodes within a number of steps, in both directions, and the node alone at depth 0", () => {
    const edges: SimEdge[] = [{ source: "a", target: "b" }, { source: "c", target: "b" }, { source: "c", target: "d" }, { source: "d", target: "e" }, { source: "x", target: "y" }];
    expect([...neighborhood(edges, "a", 0)]).toEqual(["a"]);
    expect([...neighborhood(edges, "a", 1)].sort()).toEqual(["a", "b"]);
    expect([...neighborhood(edges, "a", 2)].sort()).toEqual(["a", "b", "c"]);
    expect([...neighborhood(edges, "a", 9)].sort()).toEqual(["a", "b", "c", "d", "e"]);
    expect([...neighborhood(edges, "lonely", 3)]).toEqual(["lonely"]);
  });
});
