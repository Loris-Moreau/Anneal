/**
 * KnowledgeGraphPage.tsx: the graph of all your decks, in the style of Obsidian's graph view.
 *
 * Every concept of every deck is a dot; prerequisites are the lines between them. Concepts that several decks share are
 * one dot, which is how decks end up linked. Hollow dots are concepts mentioned but not defined in any deck yet. You can
 * search, hide decks, hide hollow dots, and narrow the picture to the neighbourhood of one concept.
 */
import { useMemo, useState } from "react";
import { ForceGraph, groupColor } from "@anneal/ui";
import type { WorkbenchApi } from "@anneal/workbench/shared";
import { plural } from "../format";
import { useAsync } from "../hooks";
import { filterGraph } from "../lib-graph";
import { ErrorBanner, Loading } from "../ui";

/** Props of the graph page: the API and the way to open a deck. */
interface Props {
  api: WorkbenchApi;
  /** Opens a deck's page. */
  onOpenDeck: (deckId: string) => void;
}

/** The "Graph" page. */
export function KnowledgeGraphPage({ api, onOpenDeck }: Props) {
  const [drafts, setDrafts] = useState(false);
  const graph = useAsync(() => api.loadKnowledgeGraph({ drafts }), [api, drafts]);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [ghosts, setGhosts] = useState(true);
  const [labels, setLabels] = useState(true);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [depth, setDepth] = useState(0);

  const g = graph.data;
  const groups = useMemo(() => g?.decks.map((d) => d.id) ?? [], [g]);
  const view = useMemo(() => (g ? filterGraph(g, { decks: new Set(groups.filter((d) => !off.has(d))), ghosts, local: selected && depth > 0 ? { id: selected, depth } : null }) : null), [g, groups, off, ghosts, selected, depth]);

  if (graph.loading && !g) return <Loading what="graph" />;
  if (graph.error) return <ErrorBanner message={graph.error} action={{ label: "Retry", onClick: graph.reload }} />;
  if (!g || !view) return null;
  if (g.nodes.length === 0) return <p className="muted">No concepts yet. Publish or generate a deck and it will appear here.</p>;

  const node = g.nodes.find((n) => n.id === selected);
  const titleOf = (id: string) => g.nodes.find((n) => n.id === id)?.label ?? id;
  const needs = g.edges.filter((e) => e.target === selected).map((e) => e.source);
  const neededBy = g.edges.filter((e) => e.source === selected).map((e) => e.target);
  const deckTitle = (id: string) => g.decks.find((d) => d.id === id)?.title ?? id;
  const toggle = (id: string) => setOff((cur) => (cur.has(id) ? new Set([...cur].filter((x) => x !== id)) : new Set(cur).add(id)));

  return (
    <>
      <h2>Graph</h2>
      <p className="muted small">
        {plural(view.nodes.length - view.ghosts, "concept")}, {plural(view.edges.length, "link")}
        {view.ghosts > 0 ? `, ${view.ghosts} not yet in any deck (hollow)` : ""}. Drag a dot to move it, drag the background to pan, scroll to zoom, double-click a dot to open its deck.
      </p>
      {g.skipped.length > 0 && <p className="note">Not shown: {g.skipped.join("; ")}</p>}
      <div className="graph-controls">
        <input aria-label="Search concepts" placeholder="Search concepts" value={query} onChange={(e) => setQuery(e.target.value)} />
        <label>
          <input type="checkbox" checked={ghosts} onChange={(e) => setGhosts(e.target.checked)} /> Hollow concepts
        </label>
        <label>
          <input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} /> Labels
        </label>
        <label>
          <input type="checkbox" checked={drafts} onChange={(e) => setDrafts(e.target.checked)} /> Include drafts
        </label>
        <label>
          Local graph
          <select aria-label="Local graph depth" value={depth} disabled={!selected} onChange={(e) => setDepth(Number(e.target.value))}>
            <option value={0}>Off</option>
            <option value={1}>1 link</option>
            <option value={2}>2 links</option>
            <option value={3}>3 links</option>
          </select>
        </label>
      </div>
      <ul className="deckfilter" aria-label="Decks">
        {g.decks.map((d, i) => (
          <li key={d.id}>
            <label>
              <input type="checkbox" checked={!off.has(d.id)} onChange={() => toggle(d.id)} />
              <span className="swatch" style={{ background: groupColor(i) }} /> {d.title}
              {d.draft ? " (draft)" : ""} <span className="muted small">{plural(d.concepts, "concept")}</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="split graph-split">
        <ForceGraph nodes={view.nodes} edges={view.edges} groups={groups} selectedId={selected} onSelect={(id) => { setSelected(id); if (!id) setDepth(0); }} onOpen={(id) => { const d = g.nodes.find((n) => n.id === id)?.decks[0]; if (d) onOpenDeck(d); }} showLabels={labels} query={query} />
        <section className="detail" aria-label="Concept detail">
          {!node ? (
            <p className="muted">Select a concept to see what it needs, what needs it, and where it comes from.</p>
          ) : (
            <>
              <h3>{node.label}</h3>
              {node.ghost ? (
                <p className="note">No deck defines this concept yet. A deck about it would complete the graph.</p>
              ) : (
                <p className="small">
                  {plural(node.cards, "card")} · {node.decks.map(deckTitle).join(", ")}
                </p>
              )}
              <h4>Needs</h4>
              {needs.length === 0 ? <p className="muted small">Nothing: a starting point.</p> : <p>{needs.map((id) => <button key={id} className="chip chipbutton" onClick={() => setSelected(id)}>{titleOf(id)}</button>)}</p>}
              <h4>Needed by</h4>
              {neededBy.length === 0 ? <p className="muted small">No other concept.</p> : <p>{neededBy.map((id) => <button key={id} className="chip chipbutton" onClick={() => setSelected(id)}>{titleOf(id)}</button>)}</p>}
              {!node.ghost && node.decks[0] && <button onClick={() => onOpenDeck(node.decks[0]!)}>Open the deck</button>}
            </>
          )}
        </section>
      </div>
    </>
  );
}
