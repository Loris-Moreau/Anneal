/**
 * graph.ts: the network of concepts across decks, the data behind the graph view.
 *
 * Each concept of each deck is a node; each prerequisite is an edge from the required concept to the concept that needs
 * it. Concept ids are global (a Wikipedia concept is "wiki:Energy" in every deck), so two decks that both mention
 * Energy meet at the same node: that is what links decks to each other. A prerequisite that no deck defines becomes a
 * "ghost" node, like an unresolved link in Obsidian: it shows what you could add next.
 */
import type { Deck } from "@anneal/core";
import { ghostLabel, type KnowledgeGraph, type KnowledgeNode } from "./shared";

/** A deck to include, with how it should be listed. */
export interface GraphSource {
  id: string;
  title: string;
  draft: boolean;
  deck: Deck;
}

/** Builds the graph from decks. A deck listed twice (a draft of a published deck) counts once: the first one wins. */
export function buildKnowledgeGraph(sources: readonly GraphSource[], skipped: readonly string[] = []): KnowledgeGraph {
  const seenDecks = new Set<string>();
  const nodes = new Map<string, KnowledgeNode>();
  const edges = new Map<string, { source: string; target: string }>();
  const decks: KnowledgeGraph["decks"] = [];
  const pending: [string, string][] = []; // [prerequisite id, concept id]

  for (const src of sources) {
    if (seenDecks.has(src.id)) continue;
    seenDecks.add(src.id);
    decks.push({ id: src.id, title: src.title, concepts: src.deck.concepts.length, cards: src.deck.cards.length, draft: src.draft });
    const cardsOf = new Map<string, number>();
    for (const c of src.deck.cards) cardsOf.set(c.conceptId, (cardsOf.get(c.conceptId) ?? 0) + 1);
    for (const c of src.deck.concepts) {
      const n = nodes.get(c.id);
      if (n) {
        n.decks.push(src.id);
        n.cards += cardsOf.get(c.id) ?? 0;
        n.ghost = false;
      } else nodes.set(c.id, { id: c.id, label: c.title, decks: [src.id], ghost: false, cards: cardsOf.get(c.id) ?? 0 });
      for (const p of c.prerequisites) if (p !== c.id) pending.push([p, c.id]);
    }
  }
  for (const [prereq, concept] of pending) {
    if (!nodes.has(prereq)) nodes.set(prereq, { id: prereq, label: ghostLabel(prereq), decks: [], ghost: true, cards: 0 });
    edges.set(`${prereq}>${concept}`, { source: prereq, target: concept });
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()], decks, skipped: [...skipped] };
}
