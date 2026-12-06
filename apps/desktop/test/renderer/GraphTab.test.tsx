// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { DeckBody } from "../../src/renderer/components/DeckBody";
import { GraphTab } from "../../src/renderer/components/GraphTab";
import { deck } from "./helpers";

const detail = () => within(screen.getByRole("region", { name: "Concept detail" }));

describe("GraphTab", () => {
  it("draws the deck's concepts with card counts and invites a selection", () => {
    render(<GraphTab deck={deck()} />);
    expect(screen.getByRole("button", { name: "Test, 2 cards" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Test: Part, 1 card" })).toBeTruthy();
    expect(detail().getByText(/Select a concept/)).toBeTruthy();
  });

  it("shows what a concept needs (marking outside ones), what needs it, and its questions", async () => {
    const user = userEvent.setup();
    render(<GraphTab deck={deck()} />);
    await user.click(screen.getByRole("button", { name: "Test, 2 cards" }));
    expect(detail().getByRole("heading", { name: "Test" })).toBeTruthy();
    expect(detail().getByText("Energy")).toBeTruthy();
    expect(detail().getByText("external")).toBeTruthy();
    expect(detail().getByText("Test: Part")).toBeTruthy();
    expect(detail().getByText("The powerhouse of the cell is the [...].")).toBeTruthy();
    expect(detail().queryByText("mitochondria")).toBeNull(); // questions only
    await user.click(screen.getByRole("button", { name: "Test: Part, 1 card" }));
    expect(detail().getByText("No other concept.")).toBeTruthy();
  });

  it("warns about a concept without cards", async () => {
    const d = deck();
    d.concepts.push({ id: "wiki:Empty", title: "Empty", prerequisites: [] });
    render(<GraphTab deck={d} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Empty, 0 cards" }));
    expect(detail().getByText(/cannot be studied yet/)).toBeTruthy();
  });

  it("is a tab of the deck body", async () => {
    render(<DeckBody deck={deck()} openExternal={() => {}} />);
    await userEvent.setup().click(screen.getByRole("tab", { name: "Graph" }));
    expect(screen.getByRole("group", { name: "Concept graph" })).toBeTruthy();
  });
});
