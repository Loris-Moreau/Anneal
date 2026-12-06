/** Fixtures for the web app tests: a small deck, a store, and a way to render a screen with services. */
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { DeckSchema, serializeDeck, type Deck } from "@anneal/core";
import { MemoryStore, type DeckRecord } from "@anneal/store";
import { AppProvider, type AppServices } from "../src/context";

/** Concept "a" (two cloze cards, one explanation card) and concept "b" that needs "a". */
export const deck = (): Deck =>
  DeckSchema.parse({
    meta: { id: "bio", title: "Biology", source: { kind: "wikipedia", ref: "Biology", revision: "7" }, license: "CC-BY-SA-4.0", pipelineVersion: "t" },
    concepts: [{ id: "a", title: "Cells", prerequisites: [] }, { id: "b", title: "Organs", prerequisites: ["a"] }],
    cards: [
      { id: "a1", conceptId: "a", type: "cloze", prompt: "The powerhouse of the cell is the [...].", answer: "mitochondria", aliases: ["mitochondrion"] },
      { id: "a2", conceptId: "a", type: "cloze", prompt: "The cell's control centre is the [...].", answer: "nucleus" },
      { id: "a3", conceptId: "a", type: "why_how", prompt: "Why does folding the inner membrane help?", answer: "It raises the surface area.", rubric: ["The membrane is folded.", "Folding raises the surface area."] },
      { id: "b1", conceptId: "b", type: "cloze", prompt: "The organ that pumps blood is the [...].", answer: "heart" },
    ],
  });

export const record = (d: Deck = deck()): DeckRecord => ({ deck: d, addedAt: "2026-01-01T00:00:00.000Z", origin: { kind: "registry", ref: "o/r@v1" } });
/** The three deck files as picked from a folder. */
export const deckFiles = (d: Deck = deck()) => Object.entries(serializeDeck(d)).map(([name, text]) => new File([text], name, { type: "application/json" }));

/** A fixed "now" in the middle of a day. */
export const NOW = new Date("2026-03-10T12:00:00");

export function services(over: Partial<AppServices> = {}): AppServices & { store: MemoryStore } {
  return { store: new MemoryStore(), now: () => NOW, ...over } as never;
}

/** Renders a screen inside the app services. */
export function renderWith(ui: ReactElement, s: AppServices = services()) {
  return { ...render(<AppProvider services={s}>{ui}</AppProvider>), services: s };
}
