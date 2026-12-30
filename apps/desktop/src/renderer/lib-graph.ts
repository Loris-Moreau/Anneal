/**
 * lib-graph.ts: turning the knowledge graph into what the graph view draws, with the page's filters applied.
 */
import { neighborhood, type NetEdge, type NetNode } from "@anneal/ui";
import type { KnowledgeGraph } from "@anneal/workbench/shared";

/** The filters of the graph page. */
export interface GraphFilters {
  /** Decks whose concepts are shown. */
  decks: ReadonlySet<string>;
  /** Show concepts that no deck defines (the prerequisites you could add next). */
  ghosts: boolean;
  /** Show only what is within `depth` links of the concept `id`. */
  local: { id: string; depth: number } | null;
}

/** What the view draws. */
export interface GraphView {
  nodes: NetNode[];
  edges: NetEdge[];
  /** Number of ghost nodes shown. */
  ghosts: number;
}

/**
 * Applies the filters. A concept is shown when one of its decks is enabled; a ghost is shown only if it is turned on and
 * linked to something that is shown. Edges are kept when both ends are shown. The local graph then cuts the result to a
 * neighbourhood. A concept shared by several decks takes the colour of the first enabled one.
 */
export function filterGraph(g: KnowledgeGraph, f: GraphFilters): GraphView {
  const real = g.nodes.filter((n) => !n.ghost && n.decks.some((d) => f.decks.has(d)));
  const shown = new Set(real.map((n) => n.id));
  if (f.ghosts) {
    for (const e of g.edges) {
      const ghost = g.nodes.find((n) => n.ghost && (n.id === e.source ? shown.has(e.target) : n.id === e.target ? shown.has(e.source) : false));
      if (ghost) shown.add(ghost.id);
    }
  }
  let edges = g.edges.filter((e) => shown.has(e.source) && shown.has(e.target));
  if (f.local && shown.has(f.local.id)) {
    const near = neighborhood(edges, f.local.id, f.local.depth);
    for (const id of [...shown]) if (!near.has(id)) shown.delete(id);
    edges = edges.filter((e) => shown.has(e.source) && shown.has(e.target));
  }
  const nodes = g.nodes
    .filter((n) => shown.has(n.id))
    .map((n): NetNode => ({ id: n.id, label: n.label, group: n.decks.find((d) => f.decks.has(d)) ?? null, ghost: n.ghost, weight: n.cards }));
  return { nodes, edges: edges.map((e) => ({ source: e.source, target: e.target })), ghosts: nodes.filter((n) => n.ghost).length };
}
