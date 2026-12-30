/** GraphTab.tsx: a deck's concept graph, as a network (like Obsidian) or layered by learning order, with a detail panel. */
import { useMemo, useState } from "react";
import type { Deck } from "@anneal/core";
import { ConceptGraph, ForceGraph, type NetEdge, type NetNode, type NodeTone } from "@anneal/ui";
import { ghostLabel } from "@anneal/workbench/shared";
import { plural, truncate } from "../format";
import { Badge } from "../ui";

/** The two pictures of a deck's graph. */
type Mode = "network" | "layered";

/**
 * Two pictures of how the deck's concepts depend on each other. The network shows every concept as a dot, plus hollow dots
 * for the prerequisites the deck mentions but does not define; the layered view puts concepts in learning order, top to
 * bottom. Selecting a concept shows what it needs, what needs it, and its questions (never its answers).
 */
export function GraphTab({ deck }: { deck: Deck }) {
  const [mode, setMode] = useState<Mode>("network");
  const [selected, setSelected] = useState<string | null>(null);
  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of deck.cards) m[c.conceptId] = (m[c.conceptId] ?? 0) + 1;
    return m;
  }, [deck.cards]);
  const byId = useMemo(() => new Map(deck.concepts.map((c) => [c.id, c])), [deck.concepts]);

  const layered = useMemo(() => deck.concepts.map((c) => ({ id: c.id, title: c.title, prerequisites: c.prerequisites })), [deck.concepts]);
  const captions = useMemo(() => Object.fromEntries(deck.concepts.map((c) => [c.id, plural(counts[c.id] ?? 0, "card")])), [deck.concepts, counts]);
  const tones = useMemo(() => Object.fromEntries(deck.concepts.map((c): [string, NodeTone] => [c.id, counts[c.id] ? "neutral" : "warn"])), [deck.concepts, counts]);
  const network = useMemo(() => {
    const nodes: NetNode[] = deck.concepts.map((c) => ({ id: c.id, label: c.title, group: deck.meta.id, weight: counts[c.id] ?? 0 }));
    const edges: NetEdge[] = [];
    for (const c of deck.concepts) {
      for (const p of c.prerequisites) {
        if (p === c.id) continue;
        if (!byId.has(p) && !nodes.some((n) => n.id === p)) nodes.push({ id: p, label: ghostLabel(p), ghost: true });
        edges.push({ source: p, target: c.id });
      }
    }
    return { nodes, edges };
  }, [deck, counts, byId]);

  const concept = selected ? byId.get(selected) : undefined;
  const title = (id: string) => byId.get(id)?.title ?? ghostLabel(id);
  const needs = concept?.prerequisites ?? [];
  const neededBy = concept ? deck.concepts.filter((c) => c.prerequisites.includes(concept.id)) : [];
  const cards = concept ? deck.cards.filter((c) => c.conceptId === concept.id) : [];

  return (
    <>
      <div role="group" aria-label="Graph view" className="actions">
        {(["network", "layered"] as const).map((m) => (
          <button key={m} aria-pressed={mode === m} className={mode === m ? "suggested" : undefined} onClick={() => setMode(m)}>
            {m === "network" ? "Network" : "Layered"}
          </button>
        ))}
        <span className="muted small">{mode === "network" ? "Hollow dots are prerequisites that this deck mentions but does not define." : "Top to bottom is a learning order."}</span>
      </div>
      <div className="split">
        {mode === "network" ? (
          <ForceGraph nodes={network.nodes} edges={network.edges} groups={[deck.meta.id]} selectedId={selected} onSelect={setSelected} />
        ) : (
          <ConceptGraph nodes={layered} selectedId={selected} onSelect={setSelected} captions={captions} tones={tones} />
        )}
        <section className="detail" aria-label="Concept detail">
          {!selected ? (
            <p className="muted">Select a concept to see what it needs and what needs it. Concepts with no cards are marked in amber in the layered view.</p>
          ) : !concept ? (
            <>
              <h3>{title(selected)}</h3>
              <p className="note">The deck mentions this concept as a prerequisite but does not define it. A deck about it would complete the picture.</p>
            </>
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
    </>
  );
}
