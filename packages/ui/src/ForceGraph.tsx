/**
 * ForceGraph.tsx: the network graph, in the style of Obsidian's graph view.
 *
 * Nodes settle into a picture by physics (see forceLayout.ts). You can drag a node (the rest follows), drag the
 * background to pan, scroll to zoom, hover a node to light up its neighbours, and click one to select it. Nodes that
 * are mentioned but not defined anywhere ("ghosts") are drawn hollow. The component only draws and reports clicks;
 * what a selection means is up to the page that uses it.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { bounds, initialNodes, relax, settle, type SimEdge, type SimNode } from "./forceLayout";

/** A node of the network. */
export interface NetNode {
  id: string;
  label: string;
  /** Which group (for example which deck) it belongs to; nodes of one group share a colour. */
  group?: string | null;
  /** Mentioned but not defined: drawn hollow and fainter. */
  ghost?: boolean;
  /** Bigger weight, bigger circle (for example the number of cards). */
  weight?: number;
}

/** An edge between two node ids. */
export type NetEdge = SimEdge;

/** What the network graph needs: nodes and edges, the selection and its callbacks, and display options. */
interface Props {
  nodes: readonly NetNode[];
  edges: readonly NetEdge[];
  selectedId?: string | null;
  /** Called with the clicked node, or null when the background is clicked. */
  onSelect?: (id: string | null) => void;
  /** Called when a node is double-clicked. */
  onOpen?: (id: string) => void;
  /** Group ids in a fixed order, so a group keeps its colour when others are filtered away. */
  groups?: readonly string[];
  showLabels?: boolean;
  /** Nodes whose label contains this text (case-insensitive) are highlighted and the rest fade. */
  query?: string;
  height?: number;
}

/** Width of the drawing area in graph units. The picture scales to the width of its box. */
const WIDTH = 900;

/** The colour of a group: spread around the colour wheel by position in the group list. */
export const groupColor = (index: number): string => `hsl(${(index * 57) % 360} 62% 52%)`;

/** Circle radius of a node. */
const radius = (n: NetNode): number => (n.ghost ? 5 : 6 + Math.min(12, Math.sqrt(n.weight ?? 0) * 1.6));

/** Draws the graph, or a short message when there is nothing to draw. */
export function ForceGraph({ nodes, edges, selectedId = null, onSelect, onOpen, groups = [], showLabels = true, query = "", height = 520 }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [, redraw] = useState(0);
  const [hovered, setHovered] = useState<string | null>(null);
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const drag = useRef<{ kind: "node" | "pan"; id?: string; startX: number; startY: number; moved: number } | null>(null);

  const layoutKey = useMemo(() => JSON.stringify([nodes.map((n) => n.id), edges.map((e) => [e.source, e.target])]), [nodes, edges]);
  const sim = useMemo<SimNode[]>(() => settle(initialNodes(nodes.map((n) => n.id)), edges, nodes.length > 400 ? 100 : 250), [layoutKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const pos = useMemo(() => new Map(sim.map((n) => [n.id, n])), [sim]);

  /** Fits the whole graph in view. */
  const fit = () => {
    const b = bounds(sim);
    const k = Math.min(2, WIDTH / b.w, height / b.h);
    setView({ k, x: (WIDTH - b.w * k) / 2 - b.x * k, y: (height - b.h * k) / 2 - b.y * k });
  };
  useEffect(fit, [sim, height]); // eslint-disable-line react-hooks/exhaustive-deps

  // Scroll to zoom around the pointer. A native listener, because React's wheel handler cannot cancel the page scroll.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const px = r.width ? ((e.clientX - r.left) * WIDTH) / r.width : WIDTH / 2;
      const py = r.height ? ((e.clientY - r.top) * height) / r.height : height / 2;
      setView((v) => {
        const k = Math.max(0.15, Math.min(4, v.k * Math.exp(-e.deltaY * 0.0015)));
        return { k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k };
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [height]);

  const focus = hovered ?? selectedId;
  const neighbours = useMemo(() => {
    const s = new Set<string>();
    if (focus) {
      s.add(focus);
      for (const e of edges) {
        if (e.source === focus) s.add(e.target);
        if (e.target === focus) s.add(e.source);
      }
    }
    return s;
  }, [focus, edges]);
  const q = query.trim().toLowerCase();
  const matches = (n: NetNode) => !q || n.label.toLowerCase().includes(q);
  const dim = (id: string) => (focus ? !neighbours.has(id) : false) || (q ? !matches(byId.get(id)!) : false);

  /** Converts screen pixels to graph units (accounting for the picture being scaled to fit its box). */
  const scale = () => {
    const r = svgRef.current?.getBoundingClientRect();
    return (r?.width ? WIDTH / r.width : 1) / view.k;
  };
  const start = (e: ReactPointerEvent, kind: "node" | "pan", id?: string) => {
    drag.current = { kind, ...(id ? { id } : {}), startX: e.clientX, startY: e.clientY, moved: 0 };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    if (kind === "node") e.stopPropagation();
  };
  const move = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    d.moved += Math.abs(dx) + Math.abs(dy);
    d.startX = e.clientX;
    d.startY = e.clientY;
    if (d.kind === "pan") setView((v) => ({ ...v, x: v.x + dx * (WIDTH / (svgRef.current?.getBoundingClientRect().width || WIDTH)), y: v.y + dy * (WIDTH / (svgRef.current?.getBoundingClientRect().width || WIDTH)) }));
    else if (d.id && d.moved > 3) {
      const n = pos.get(d.id)!;
      n.fixed = true;
      n.x += dx * scale();
      n.y += dy * scale();
      relax(sim, edges);
      redraw((t) => t + 1);
    }
  };
  const end = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === "node" && d.id) {
      const n = pos.get(d.id);
      if (n) n.fixed = false;
      if (d.moved <= 3) onSelect?.(d.id);
      else {
        relax(sim, edges, 20, 0.2);
        redraw((t) => t + 1);
      }
    } else if (d.moved <= 3) onSelect?.(null);
  };
  const key = (id: string) => (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelect?.(id);
    }
  };
  const zoom = (f: number) => setView((v) => ({ k: Math.max(0.15, Math.min(4, v.k * f)), x: WIDTH / 2 - ((WIDTH / 2 - v.x) / v.k) * Math.max(0.15, Math.min(4, v.k * f)), y: height / 2 - ((height / 2 - v.y) / v.k) * Math.max(0.15, Math.min(4, v.k * f)) }));

  if (nodes.length === 0) return <p className="muted">Nothing to show.</p>;
  return (
    <div className="forcegraph" style={{ position: "relative", border: "1px solid var(--line, #d9dee5)", borderRadius: 8, background: "var(--panel, #fff)", overflow: "hidden" }}>
      <div style={{ position: "absolute", top: 8, right: 8, display: "flex", gap: 4, zIndex: 1 }}>
        <button aria-label="Zoom in" onClick={() => zoom(1.25)}>+</button>
        <button aria-label="Zoom out" onClick={() => zoom(0.8)}>−</button>
        <button aria-label="Fit the whole graph" onClick={fit}>Fit</button>
      </div>
      <svg
        ref={svgRef} role="group" aria-label="Network graph" width="100%" height={height} viewBox={`0 0 ${WIDTH} ${height}`} style={{ display: "block", touchAction: "none", cursor: drag.current?.kind === "pan" ? "grabbing" : "grab" }}
        onPointerDown={(e) => start(e, "pan")} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onKeyDown={(e) => e.key === "Escape" && onSelect?.(null)}
      >
        <g data-view transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {edges.map((e) => {
            const a = pos.get(e.source);
            const b = pos.get(e.target);
            if (!a || !b) return null;
            const lit = !!focus && (e.source === focus || e.target === focus);
            return <line key={`${e.source}>${e.target}`} data-edge={`${e.source}>${e.target}`} data-lit={lit || undefined} x1={a.x} y1={a.y} x2={b.x} y2={b.y} style={{ stroke: lit ? "var(--accent, #2f6fed)" : "var(--muted, #66707d)", strokeWidth: lit ? 2 / view.k : 1 / view.k, opacity: focus ? (lit ? 0.95 : 0.12) : q ? 0.15 : 0.45 }} />;
          })}
          {nodes.map((n) => {
            const p = pos.get(n.id)!;
            const r = radius(n);
            const gi = n.group ? groups.indexOf(n.group) : -1;
            const color = gi >= 0 ? groupColor(gi) : "var(--muted, #66707d)";
            const selected = n.id === selectedId;
            const showLabel = (showLabels && view.k >= 0.6) || selected || n.id === hovered || (!!q && matches(n));
            return (
              <g
                key={n.id} role="button" tabIndex={0} aria-label={`${n.label}${n.ghost ? " (not defined in any deck)" : ""}`} aria-pressed={selected}
                data-node={n.id} data-ghost={n.ghost || undefined} data-match={q && matches(n) ? true : undefined} data-related={focus && neighbours.has(n.id) ? true : undefined}
                transform={`translate(${p.x} ${p.y})`} style={{ cursor: "pointer", opacity: dim(n.id) ? 0.2 : 1 }}
                onPointerDown={(e) => start(e, "node", n.id)} onPointerEnter={() => setHovered(n.id)} onPointerLeave={() => setHovered(null)}
                onDoubleClick={() => onOpen?.(n.id)} onKeyDown={key(n.id)}
              >
                <title>{n.label}</title>
                <circle r={r} style={{ fill: n.ghost ? "transparent" : color, stroke: selected ? "var(--text, #1d2229)" : color, strokeWidth: (selected ? 3 : 1.5) / view.k, strokeDasharray: n.ghost ? `${3 / view.k} ${3 / view.k}` : undefined }} />
                {showLabel && (
                  <text y={r + 12 / view.k} textAnchor="middle" style={{ fill: "var(--text, #1d2229)", fontSize: 11 / Math.max(view.k, 0.6), pointerEvents: "none" }}>
                    {n.label.length > 28 ? `${n.label.slice(0, 27)}…` : n.label}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}
