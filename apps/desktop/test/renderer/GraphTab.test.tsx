// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { DeckBody } from "../../src/renderer/components/DeckBody";
import { GraphTab } from "../../src/renderer/components/GraphTab";
import { deck } from "./helpers";

const detail = () => within(screen.getByRole("region", { name: "Concept detail" }));
const node = (id: string) => document.querySelector(`[data-node="${id}"]`) as SVGGElement;
const click = (id: string) => {
  fireEvent.pointerDown(node(id), { clientX: 1, clientY: 1, pointerId: 1 });
  fireEvent.pointerUp(node(id), { clientX: 1, clientY: 1, pointerId: 1 });
};

describe("GraphTab: network (the default)", () => {
  it("draws the deck's concepts and, hollow, the prerequisites it mentions but does not define", () => {
    render(<GraphTab deck={deck()} />);
    expect(document.querySelectorAll("[data-node]")).toHaveLength(3); // Test, Test: Part, and the outside concept "Energy"
    expect(node("wiki:Energy").hasAttribute("data-ghost")).toBe(true);
    expect(document.querySelectorAll("[data-edge]")).toHaveLength(2);
    expect(screen.getByRole("group", { name: "Network graph" })).toBeTruthy();
    expect(detail().getByText(/Select a concept/)).toBeTruthy();
  });

  it("shows what a concept needs (marking outside ones), what needs it, and its questions", () => {
    render(<GraphTab deck={deck()} />);
    click("wiki:Test");
    expect(detail().getByRole("heading", { name: "Test" })).toBeTruthy();
    expect(detail().getByText("Energy")).toBeTruthy();
    expect(detail().getByText("external")).toBeTruthy();
    expect(detail().getByText("Test: Part")).toBeTruthy();
    expect(detail().getByText("The powerhouse of the cell is the [...].")).toBeTruthy();
    expect(detail().queryByText("mitochondria")).toBeNull(); // questions only
    click("wiki:Test#Part");
    expect(detail().getByText("No other concept.")).toBeTruthy();
  });

  it("explains a hollow concept when it is selected", () => {
    render(<GraphTab deck={deck()} />);
    click("wiki:Energy");
    expect(detail().getByRole("heading", { name: "Energy" })).toBeTruthy();
    expect(detail().getByText(/does not define it/)).toBeTruthy();
  });
});

describe("GraphTab: layered", () => {
  it("switches to the learning-order view with card counts, and warns about a concept without cards", async () => {
    const d = deck();
    d.concepts.push({ id: "wiki:Empty", title: "Empty", prerequisites: [] });
    const user = userEvent.setup();
    render(<GraphTab deck={d} />);
    await user.click(screen.getByRole("button", { name: "Layered" }));
    expect(screen.getByRole("group", { name: "Concept graph" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Test, 2 cards" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Empty, 0 cards" }));
    expect(detail().getByText(/cannot be studied yet/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Network" }));
    expect(screen.getByRole("group", { name: "Network graph" })).toBeTruthy();
  });

  it("is a tab of the deck body", async () => {
    render(<DeckBody deck={deck()} openExternal={() => {}} />);
    await userEvent.setup().click(screen.getByRole("tab", { name: "Graph" }));
    expect(screen.getByRole("group", { name: "Network graph" })).toBeTruthy();
  });
});
