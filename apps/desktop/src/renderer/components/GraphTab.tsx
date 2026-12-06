/** GraphTab.tsx: a deck's concept graph with a detail panel for the selected concept. */
import { useMemo, useState } from "react";
import type { Deck } from "@anneal/core";
import { ConceptGraph, type NodeTone } from "@anneal/ui";
import { plural, truncate } from "../format";
import { Badge } from "../ui";

/**
 * The picture of how the deck's concepts depend on each other, plus what you are looking at: for the selected concept,
 * what it needs, what needs it, and its cards (questions only). Concepts without cards are drawn in the warning colour,
 * since they can never be learned.
 */
export function GraphTab({ deck }: { deck: Deck }) {
  const [selected, setSelected] = useState<string | null>(null);
  const nodes = useMemo(() => deck.concepts.map((c) => ({ id: c.id, title: c.title, prerequisites: c.prerequisites })), [deck.concepts]);
  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of deck.cards) m[c.conceptId] = (m[c.conceptId] ?? 0) + 1;
    return m;
  }, [deck.cards]);
  const captions = useMemo(() => Object.fromEntries(deck.concepts.map((c) => [c.id, plural(counts[c.id] ?? 0, "card")])), [deck.concepts, counts]);
  const tones = useMemo(() => Object.fromEntries(deck.concepts.map((c): [string, NodeTone] => [c.id, counts[c.id] ? "neutral" : "warn"])), [deck.concepts, counts]);
  const byId = new Map(deck.concepts.map((c) => [c.id, c]));
  const concept = selected ? byId.get(selected) : undefined;
  const title = (id: string) => byId.get(id)?.title ?? id.replace(/^wiki:/, "").replace(/_/g, " ");
  const needs = concept?.prerequisites ?? [];
  const neededBy = concept ? deck.concepts.filter((c) => c.prerequisites.includes(concept.id)) : [];
  const cards = concept ? deck.cards.filter((c) => c.conceptId === concept.id) : [];

  return (
    <div className="split">
      <ConceptGraph nodes={nodes} selectedId={selected} onSelect={setSelected} captions={captions} tones={tones} />
      <section className="detail" aria-label="Concept detail">
        {!concept ? (
          <p className="muted">Select a concept to see what it needs and what needs it. Concepts with no cards are marked in amber.</p>
        ) : (
          <>
            <h3>{concept.title}</h3>
            <h4>Needs</h4>
            {needs.length === 0 ? <p className="muted small">Nothing: a starting point.</p> : <p>{needs.map((id) => <span key={id} className="chip">{title(id)} {!byId.has(id) && <Badge tone="info">external</Badge>}</span>)}</p>}
            <h4>Needed by</h4>
            {neededBy.length === 0 ? <p className="muted small">No other concept.</p> : <p>{neededBy.map((c) => <span key={c.id} className="chip">{c.title}</span>)}</p>}
            <h4>{plural(cards.length, "card")}</h4>
            {cards.length === 0 ? <p className="note">No cards: this concept cannot be studied yet.</p> : <ul className="small">{cards.map((c) => <li key={c.id}>{truncate(c.prompt, 110)}</li>)}</ul>}
          </>
        )}
      </section>
    </div>
  );
}
