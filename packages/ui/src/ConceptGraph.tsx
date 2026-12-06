/**
 * ConceptGraph.tsx: the concept graph as an SVG picture.
 *
 * Concepts are boxes, prerequisites are arrows pointing from what you must know to what needs it, so reading top to
 * bottom is a learning order. Selecting a concept highlights everything it depends on and everything that depends on it.
 * The component only draws; what a selection means is up to the page that uses it.
 */
import type { KeyboardEvent } from "react";
import { layoutGraph, relatives, type GraphNode } from "./layout";

/** Colour intent of a node. */
export type NodeTone = "neutral" | "good" | "warn" | "bad" | "info";

/** What the graph needs: the concepts, the selection, and optional captions and colours. */
interface Props {
  nodes: readonly GraphNode[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  /** Small caption under a concept's title, for example "5 cards". */
  captions?: Readonly<Record<string, string>>;
  /** Colour of a concept, for example by study state. */
  tones?: Readonly<Record<string, NodeTone>>;
}

/** Outline colour of each tone, with fallbacks for pages that do not define the colour variables. */
const TONE_STROKE: Record<NodeTone, string> = { neutral: "var(--line, #b8c0cc)", good: "var(--good, #1f8a4c)", warn: "var(--warn, #b7791f)", bad: "var(--bad, #c53030)", info: "var(--info, #2b6cb0)" };

/** Cuts a title to fit a node. The full title stays available as a tooltip. */
const clip = (s: string, max = 24) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

/** Draws the graph, or a short message when the deck has no concepts. */
export function ConceptGraph({ nodes, selectedId = null, onSelect, captions = {}, tones = {} }: Props) {
  if (nodes.length === 0) return <p className="muted">This deck has no concepts.</p>;
  const g = layoutGraph(nodes);
  const ancestors = selectedId ? relatives(g.edges, selectedId, "ancestors") : new Set<string>();
  const descendants = selectedId ? relatives(g.edges, selectedId, "descendants") : new Set<string>();
  const related = (id: string) => id === selectedId || ancestors.has(id) || descendants.has(id);
  const edgeActive = (from: string, to: string) => !!selectedId && related(from) && related(to) && (to === selectedId || ancestors.has(to) || from === selectedId || descendants.has(from));
  const key = (id: string) => (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelect?.(id);
    }
  };

  return (
    <div className="conceptgraph" style={{ overflow: "auto", maxHeight: "70vh" }}>
      <svg role="group" aria-label="Concept graph" width={g.width} height={g.height} viewBox={`0 0 ${g.width} ${g.height}`}>
        <defs>
          <marker id="cg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" style={{ fill: "var(--muted, #66707d)" }} />
          </marker>
        </defs>
        {g.edges.map((e) => {
          const mid = (e.y1 + e.y2) / 2;
          const active = edgeActive(e.from, e.to);
          return (
            <path
              key={`${e.from}>${e.to}`}
              data-edge={`${e.from}>${e.to}`}
              data-active={active || undefined}
              d={`M ${e.x1} ${e.y1} C ${e.x1} ${mid}, ${e.x2} ${mid}, ${e.x2} ${e.y2}`}
              markerEnd="url(#cg-arrow)"
              style={{ fill: "none", stroke: active ? "var(--accent, #2f6fed)" : "var(--muted, #66707d)", strokeWidth: active ? 2 : 1, opacity: selectedId && !active ? 0.25 : 0.8 }}
            />
          );
        })}
        {g.nodes.map((n) => {
          const tone = tones[n.id] ?? "neutral";
          const selected = n.id === selectedId;
          const caption = captions[n.id] ?? (n.external ? `${n.external} outside` : "");
          return (
            <g
              key={n.id}
              role="button"
              tabIndex={0}
              aria-label={`${n.title}${caption ? `, ${caption}` : ""}`}
              aria-pressed={selected}
              data-node={n.id}
              data-related={related(n.id) || undefined}
              onClick={() => onSelect?.(n.id)}
              onKeyDown={key(n.id)}
              style={{ cursor: onSelect ? "pointer" : "default", opacity: selectedId && !related(n.id) ? 0.4 : 1 }}
            >
              <title>{n.title}</title>
              <rect x={n.x - g.nodeWidth / 2} y={n.y - g.nodeHeight / 2} width={g.nodeWidth} height={g.nodeHeight} rx={8} style={{ fill: "var(--panel, #fff)", stroke: selected ? "var(--accent, #2f6fed)" : TONE_STROKE[tone], strokeWidth: selected ? 3 : 1.5 }} />
              <text x={n.x} y={caption ? n.y - 4 : n.y + 4} textAnchor="middle" style={{ fill: "var(--text, #1d2229)", fontSize: 12, fontWeight: 600 }}>
                {clip(n.title)}
              </text>
              {caption && (
                <text x={n.x} y={n.y + 12} textAnchor="middle" style={{ fill: "var(--muted, #66707d)", fontSize: 10 }}>
                  {caption}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {g.ignoredEdges > 0 && <p className="muted small">{g.ignoredEdges} prerequisite link(s) were left out because they would form a cycle.</p>}
    </div>
  );
}
