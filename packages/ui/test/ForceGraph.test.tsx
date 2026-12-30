// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ForceGraph, groupColor, type NetEdge, type NetNode } from "../src";

const nodes: NetNode[] = [
  { id: "a", label: "Energy", group: "d1", weight: 9 },
  { id: "b", label: "Kinetic energy", group: "d1", weight: 4 },
  { id: "c", label: "Heat", group: "d2" },
  { id: "g", label: "Thermodynamics", ghost: true },
  { id: "z", label: "Unrelated", group: "d2" },
];
const edges: NetEdge[] = [{ source: "a", target: "b" }, { source: "g", target: "c" }, { source: "a", target: "c" }];
const node = (id: string) => document.querySelector(`[data-node="${id}"]`) as SVGGElement;
const at = (id: string) => node(id).getAttribute("transform");
const view = () => document.querySelector("[data-view]")!.getAttribute("transform")!;
const scaleOf = () => Number(/scale\(([\d.]+)\)/.exec(view())![1]);

describe("ForceGraph", () => {
  it("draws every node and every edge whose ends exist, with ghosts marked", () => {
    const { container } = render(<ForceGraph nodes={nodes} edges={[...edges, { source: "a", target: "nowhere" }]} />);
    expect(container.querySelectorAll("[data-node]")).toHaveLength(5);
    expect(container.querySelectorAll("[data-edge]")).toHaveLength(3);
    expect(node("g").hasAttribute("data-ghost")).toBe(true);
    expect(node("a").hasAttribute("data-ghost")).toBe(false);
    expect(screen.getByRole("button", { name: "Thermodynamics (not defined in any deck)" })).toBeTruthy();
  });

  it("lays out the same graph the same way every time, with no two nodes on one spot", () => {
    const first = render(<ForceGraph nodes={nodes} edges={edges} />);
    const a = nodes.map((n) => at(n.id));
    first.unmount();
    render(<ForceGraph nodes={nodes} edges={edges} />);
    expect(nodes.map((n) => at(n.id))).toEqual(a);
    expect(new Set(a).size).toBe(nodes.length);
  });

  it("selects on click, clears on a background click, opens on double-click, and responds to the keyboard", async () => {
    const onSelect = vi.fn();
    const onOpen = vi.fn();
    render(<ForceGraph nodes={nodes} edges={edges} onSelect={onSelect} onOpen={onOpen} />);
    fireEvent.pointerDown(node("b"), { clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerUp(node("b"), { clientX: 10, clientY: 10, pointerId: 1 });
    expect(onSelect).toHaveBeenLastCalledWith("b");
    const svg = screen.getByRole("group", { name: "Network graph" });
    fireEvent.pointerDown(svg, { clientX: 5, clientY: 5, pointerId: 1 });
    fireEvent.pointerUp(svg, { clientX: 5, clientY: 5, pointerId: 1 });
    expect(onSelect).toHaveBeenLastCalledWith(null);
    fireEvent.doubleClick(node("a"));
    expect(onOpen).toHaveBeenCalledWith("a");
    node("c").focus();
    await userEvent.setup().keyboard("{Enter}");
    expect(onSelect).toHaveBeenLastCalledWith("c");
    fireEvent.keyDown(svg, { key: "Escape" });
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it("lights up a node's neighbours and fades the rest, on selection and on hover", () => {
    const { rerender } = render(<ForceGraph nodes={nodes} edges={edges} selectedId="a" />);
    const related = () => [...document.querySelectorAll("[data-related]")].map((g) => g.getAttribute("data-node")).sort();
    expect(related()).toEqual(["a", "b", "c"]);
    expect([...document.querySelectorAll("[data-edge][data-lit]")].map((e) => e.getAttribute("data-edge")).sort()).toEqual(["a>b", "a>c"]);
    expect(node("z").getAttribute("style")).toContain("opacity: 0.2");
    rerender(<ForceGraph nodes={nodes} edges={edges} />);
    expect(related()).toEqual([]);
    fireEvent.pointerEnter(node("g"));
    expect(related()).toEqual(["c", "g"]);
    fireEvent.pointerLeave(node("g"));
    expect(related()).toEqual([]);
  });

  it("highlights search matches and fades the others, showing their labels", () => {
    render(<ForceGraph nodes={nodes} edges={edges} query="energy" showLabels={false} />);
    expect([...document.querySelectorAll("[data-match]")].map((g) => g.getAttribute("data-node")).sort()).toEqual(["a", "b"]);
    expect(screen.getAllByText(/energy/i).length).toBeGreaterThan(0);
    expect(node("z").getAttribute("style")).toContain("opacity: 0.2");
  });

  it("shows labels unless switched off, but always for the selected node", () => {
    const { container, rerender } = render(<ForceGraph nodes={nodes} edges={edges} />);
    expect(container.querySelectorAll("text")).toHaveLength(5);
    rerender(<ForceGraph nodes={nodes} edges={edges} showLabels={false} />);
    expect(container.querySelectorAll("text")).toHaveLength(0);
    rerender(<ForceGraph nodes={nodes} edges={edges} showLabels={false} selectedId="b" />);
    expect(container.querySelectorAll("text")).toHaveLength(1);
  });

  it("zooms with the buttons and the wheel, and fits the graph again", () => {
    render(<ForceGraph nodes={nodes} edges={edges} />);
    const k0 = scaleOf();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(scaleOf()).toBeGreaterThan(k0);
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(scaleOf()).toBeLessThan(k0);
    fireEvent.wheel(screen.getByRole("group", { name: "Network graph" }), { deltaY: -400, clientX: 450, clientY: 260 });
    expect(scaleOf()).toBeGreaterThan(k0 * 0.8);
    fireEvent.click(screen.getByRole("button", { name: "Fit the whole graph" }));
    expect(scaleOf()).toBeCloseTo(k0, 5);
  });

  it("pans when the background is dragged, and drags a node without selecting it", () => {
    const onSelect = vi.fn();
    render(<ForceGraph nodes={nodes} edges={edges} onSelect={onSelect} />);
    const svg = screen.getByRole("group", { name: "Network graph" });
    const v0 = view();
    fireEvent.pointerDown(svg, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(svg, { clientX: 160, clientY: 130, pointerId: 1 });
    fireEvent.pointerUp(svg, { clientX: 160, clientY: 130, pointerId: 1 });
    expect(view()).not.toBe(v0);
    expect(onSelect).not.toHaveBeenCalled(); // a drag is not a click

    const before = at("b");
    fireEvent.pointerDown(node("b"), { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(svg, { clientX: 180, clientY: 140, pointerId: 1 });
    fireEvent.pointerUp(svg, { clientX: 180, clientY: 140, pointerId: 1 });
    expect(at("b")).not.toBe(before);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("gives each group its own colour by position in the group list, so filtering does not recolour", () => {
    /** The colour as the browser normalises it, so "hsl(...)" and the computed "rgb(...)" compare equal. */
    const norm = (c: string) => {
      const el = document.createElement("div");
      el.style.color = c;
      return el.style.color;
    };
    const fill = (id: string) => (document.querySelector(`[data-node="${id}"] circle`) as SVGCircleElement).style.fill;
    const { rerender } = render(<ForceGraph nodes={nodes} edges={edges} groups={["d1", "d2"]} />);
    expect(fill("a")).toBe(norm(groupColor(0)));
    expect(fill("c")).toBe(norm(groupColor(1)));
    expect(groupColor(0)).not.toBe(groupColor(1));
    expect(fill("g")).toBe("transparent"); // ghosts are hollow
    rerender(<ForceGraph nodes={nodes.filter((n) => n.group !== "d1")} edges={[{ source: "g", target: "c" }]} groups={["d1", "d2"]} />);
    expect(fill("c")).toBe(norm(groupColor(1)));
  });

  it("says when there is nothing to draw", () => {
    render(<ForceGraph nodes={[]} edges={[]} />);
    expect(screen.getByText("Nothing to show.")).toBeTruthy();
  });
});
