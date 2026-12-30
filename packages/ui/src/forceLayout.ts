/**
 * forceLayout.ts: the physics behind the network graph (the "Obsidian-style" view).
 *
 * Nodes repel each other, edges pull their ends together like springs, and a weak pull toward the middle keeps separate
 * clusters on screen. `settle` runs the simulation to rest; `relax` does a few steps, for use while a node is dragged.
 * Everything here is deterministic (no random numbers): the same graph always settles to the same picture.
 */

/** A node in the simulation. */
export interface SimNode {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** A fixed node does not move by itself (it is being dragged, or was pinned). */
  fixed?: boolean;
}

/** An edge between two node ids. */
export interface SimEdge {
  source: string;
  target: string;
}

/** Strength of the forces. The defaults suit graphs of a few dozen to a few hundred nodes. */
export interface Forces {
  repulsion: number;
  spring: number;
  restLength: number;
  gravity: number;
  damping: number;
  /** Nodes farther apart than this do not repel each other (keeps clusters from flying apart, and saves time). */
  range: number;
}

/** Default forces. */
export const FORCES: Forces = { repulsion: 2400, spring: 0.06, restLength: 80, gravity: 0.012, damping: 0.62, range: 420 };

/** Places nodes on a spiral (phyllotaxis): spread out, no two on the same spot, and the same every time. */
export function initialNodes(ids: readonly string[]): SimNode[] {
  return ids.map((id, i) => {
    const r = 26 * Math.sqrt(i + 0.5);
    const a = i * 2.399963229728653; // the golden angle
    return { id, x: r * Math.cos(a), y: r * Math.sin(a), vx: 0, vy: 0 };
  });
}

/** Advances the simulation one step. `alpha` (0 to 1) scales all forces: high early, near zero when settled. */
export function step(nodes: SimNode[], edges: readonly SimEdge[], alpha: number, f: Forces = FORCES): void {
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i]!;
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j]!;
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let d2 = dx * dx + dy * dy;
      if (d2 > f.range * f.range) continue;
      if (d2 < 1) {
        dx = (j - i) * 0.5; // exactly overlapping: push apart along a fixed direction, not at random
        dy = 0.5;
        d2 = dx * dx + dy * dy;
      }
      const force = (f.repulsion * alpha) / d2;
      const d = Math.sqrt(d2);
      const fx = (dx / d) * force;
      const fy = (dy / d) * force;
      a.vx -= fx;
      a.vy -= fy;
      b.vx += fx;
      b.vy += fy;
    }
  }
  for (const e of edges) {
    const a = nodes[index.get(e.source) ?? -1];
    const b = nodes[index.get(e.target) ?? -1];
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const pull = ((d - f.restLength) * f.spring * alpha) / d;
    a.vx += dx * pull;
    a.vy += dy * pull;
    b.vx -= dx * pull;
    b.vy -= dy * pull;
  }
  for (const n of nodes) {
    n.vx -= n.x * f.gravity * alpha;
    n.vy -= n.y * f.gravity * alpha;
    if (n.fixed) {
      n.vx = 0;
      n.vy = 0;
      continue;
    }
    n.vx *= f.damping;
    n.vy *= f.damping;
    n.x += n.vx;
    n.y += n.vy;
  }
}

/** Runs the simulation to rest in `iterations` steps, cooling from alpha 1 to about 0.02. Returns the same node objects. */
export function settle(nodes: SimNode[], edges: readonly SimEdge[], iterations = 250, f: Forces = FORCES): SimNode[] {
  const decay = Math.pow(0.02, 1 / Math.max(1, iterations));
  let alpha = 1;
  for (let i = 0; i < iterations; i++) {
    step(nodes, edges, alpha, f);
    alpha *= decay;
  }
  return nodes;
}

/** A few warm steps, so the graph follows a dragged node smoothly. */
export function relax(nodes: SimNode[], edges: readonly SimEdge[], steps = 4, alpha = 0.3, f: Forces = FORCES): void {
  for (let i = 0; i < steps; i++) step(nodes, edges, alpha, f);
}

/** The rectangle that contains every node, with a margin. */
export function bounds(nodes: readonly SimNode[], margin = 40): { x: number; y: number; w: number; h: number } {
  if (nodes.length === 0) return { x: -100, y: -100, w: 200, h: 200 };
  const xs = nodes.map((n) => n.x);
  const ys = nodes.map((n) => n.y);
  const x = Math.min(...xs) - margin;
  const y = Math.min(...ys) - margin;
  return { x, y, w: Math.max(...xs) + margin - x, h: Math.max(...ys) + margin - y };
}

/**
 * The ids within `depth` steps of a node, following edges in either direction (the "local graph" of Obsidian).
 * Depth 0 is the node alone.
 */
export function neighborhood(edges: readonly SimEdge[], id: string, depth: number): Set<string> {
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    adj.set(e.source, [...(adj.get(e.source) ?? []), e.target]);
    adj.set(e.target, [...(adj.get(e.target) ?? []), e.source]);
  }
  const seen = new Set([id]);
  let frontier = [id];
  for (let d = 0; d < depth; d++) {
    const next: string[] = [];
    for (const n of frontier) for (const m of adj.get(n) ?? []) if (!seen.has(m)) (seen.add(m), next.push(m));
    frontier = next;
  }
  return seen;
}
