/**
 * layout.ts: placing the concepts of a deck on a page as a layered graph.
 *
 * A concept sits one layer below the deepest prerequisite it has, so reading top to bottom is a valid learning order.
 * Inside a layer, concepts are ordered by the average position of their neighbours (the barycenter heuristic), which
 * keeps most edges short and uncrossed. The layout is deterministic: the same deck always gives the same picture.
 * Prerequisite ids that are not concepts of this deck (other decks) are not drawn as nodes; the node carries a count.
 */

/** A concept as the graph needs it. */
export interface GraphNode {
  id: string;
  title: string;
  /** Ids of the concepts to know first. Ids not in the node list are counted as external. */
  prerequisites: string[];
}

/** A concept with its place on the page. */
export interface PlacedNode {
  id: string;
  title: string;
  /** Layer number: 0 for concepts without prerequisites. */
  layer: number;
  /** Centre of the node. */
  x: number;
  y: number;
  /** Number of prerequisites that point outside the deck. */
  external: number;
}

/** A prerequisite edge from the required concept to the concept that needs it. */
export interface PlacedEdge {
  from: string;
  to: string;
  /** Start (bottom of `from`) and end (top of `to`) points. */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** The finished layout. */
export interface GraphLayout {
  nodes: PlacedNode[];
  edges: PlacedEdge[];
  width: number;
  height: number;
  nodeWidth: number;
  nodeHeight: number;
  /** Prerequisite links that were ignored because they would close a cycle. */
  ignoredEdges: number;
}

/** Spacing of the layout, in pixels. */
export interface LayoutOptions {
  nodeWidth?: number;
  nodeHeight?: number;
  gapX?: number;
  gapY?: number;
  padding?: number;
}

/**
 * Lays out the graph.
 * Cycles (which validation reports separately) do not break it: the link that would close a cycle is ignored and counted.
 */
export function layoutGraph(input: readonly GraphNode[], o: LayoutOptions = {}): GraphLayout {
  const nodeWidth = o.nodeWidth ?? 160;
  const nodeHeight = o.nodeHeight ?? 44;
  const gapX = o.gapX ?? 28;
  const gapY = o.gapY ?? 56;
  const pad = o.padding ?? 20;
  const ids = new Set(input.map((n) => n.id));

  // Accept an edge only if it does not close a cycle, in deck order, so the result does not depend on iteration quirks.
  const requires = new Map<string, string[]>(input.map((n) => [n.id, []]));
  let ignoredEdges = 0;
  const reaches = (from: string, target: string, seen = new Set<string>()): boolean => {
    if (from === target) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return (requires.get(from) ?? []).some((p) => reaches(p, target, seen));
  };
  for (const n of input) {
    for (const p of new Set(n.prerequisites)) {
      if (!ids.has(p)) continue;
      if (p === n.id || reaches(p, n.id)) ignoredEdges++;
      else requires.get(n.id)!.push(p);
    }
  }

  // Layer = longest chain of prerequisites above the node.
  const layerOf = new Map<string, number>();
  const layer = (id: string): number => {
    const known = layerOf.get(id);
    if (known !== undefined) return known;
    const l = Math.max(-1, ...requires.get(id)!.map(layer)) + 1;
    layerOf.set(id, l);
    return l;
  };
  for (const n of input) layer(n.id);
  const layers: string[][] = [];
  for (const n of input) (layers[layerOf.get(n.id)!] ??= []).push(n.id);

  // Neighbour lookup in both directions for ordering.
  const dependents = new Map<string, string[]>(input.map((n) => [n.id, []]));
  for (const [id, ps] of requires) for (const p of ps) dependents.get(p)!.push(id);

  const position = new Map<string, number>();
  layers.forEach((l) => l.forEach((id, i) => position.set(id, i)));
  const sweep = (down: boolean) => {
    const range = down ? layers.map((_, i) => i).slice(1) : layers.map((_, i) => i).slice(0, -1).reverse();
    for (const li of range) {
      const bary = (id: string) => {
        const nb = down ? requires.get(id)! : dependents.get(id)!;
        return nb.length ? nb.reduce((s, n) => s + position.get(n)!, 0) / nb.length : position.get(id)!;
      };
      layers[li] = layers[li]!.map((id, i) => ({ id, b: bary(id), i })).sort((a, b) => a.b - b.b || a.i - b.i).map((x) => x.id);
      layers[li]!.forEach((id, i) => position.set(id, i));
    }
  };
  for (let pass = 0; pass < 4; pass++) {
    sweep(true);
    sweep(false);
  }

  const widest = Math.max(1, ...layers.map((l) => l?.length ?? 0));
  const innerWidth = widest * nodeWidth + (widest - 1) * gapX;
  const byId = new Map(input.map((n) => [n.id, n]));
  const nodes: PlacedNode[] = [];
  layers.forEach((l, li) => {
    const rowWidth = l.length * nodeWidth + (l.length - 1) * gapX;
    l.forEach((id, i) => {
      const n = byId.get(id)!;
      nodes.push({
        id, title: n.title, layer: li, external: n.prerequisites.filter((p) => !ids.has(p)).length,
        x: pad + (innerWidth - rowWidth) / 2 + i * (nodeWidth + gapX) + nodeWidth / 2,
        y: pad + li * (nodeHeight + gapY) + nodeHeight / 2,
      });
    });
  });
  const at = new Map(nodes.map((n) => [n.id, n]));
  const edges: PlacedEdge[] = [];
  for (const n of input) {
    for (const p of requires.get(n.id)!) {
      const a = at.get(p)!;
      const b = at.get(n.id)!;
      edges.push({ from: p, to: n.id, x1: a.x, y1: a.y + nodeHeight / 2, x2: b.x, y2: b.y - nodeHeight / 2 });
    }
  }
  const layerCount = layers.length;
  return {
    nodes, edges, ignoredEdges, nodeWidth, nodeHeight,
    width: input.length ? innerWidth + pad * 2 : pad * 2,
    height: input.length ? layerCount * nodeHeight + (layerCount - 1) * gapY + pad * 2 : pad * 2,
  };
}

/** Ids reachable through prerequisite edges in one direction (all ancestors, or all descendants) of a node. */
export function relatives(edges: readonly PlacedEdge[], id: string, direction: "ancestors" | "descendants"): Set<string> {
  const next = new Map<string, string[]>();
  for (const e of edges) {
    const [k, v] = direction === "ancestors" ? [e.to, e.from] : [e.from, e.to];
    next.set(k, [...(next.get(k) ?? []), v]);
  }
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) for (const n of next.get(stack.pop()!) ?? []) if (!out.has(n)) (out.add(n), stack.push(n));
  return out;
}
