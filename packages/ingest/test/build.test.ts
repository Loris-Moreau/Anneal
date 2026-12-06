import { describe, expect, it } from "vitest";
import { buildDocumentDeck, slug, type DocFormat, type DocSection, type SourceDocument } from "../src";

const words = (n: number, w = "word") => Array.from({ length: n }, (_, i) => `${w}${i}`).join(" ");
const doc = (name: string, sections: Partial<DocSection>[], format: DocFormat = "docx"): SourceDocument => ({
  name, format, title: name.replace(/\.[^.]+$/, ""), sha256: "a".repeat(64), warnings: [],
  sections: sections.map((s) => ({ heading: "", level: 1, paragraphs: [words(30)], ...s })),
});
const opts = { title: "My Deck", license: "all-rights-reserved" };

describe("buildDocumentDeck", () => {
  it("makes one concept per substantial section, merges tiny ones forward, and names concepts by their heading path", () => {
    const d = doc("bio.docx", [
      { heading: "Cells", level: 1, paragraphs: [words(200)] },
      { heading: "Membrane", level: 2, paragraphs: [words(200)] },
      { heading: "Aside", level: 3, paragraphs: [words(20)] },
      { heading: "Energy", level: 1, paragraphs: [words(10)] },
      { heading: "Mitochondria", level: 2, paragraphs: [words(200)] },
    ]);
    const b = buildDocumentDeck([d], opts);
    expect(b.deck.concepts.map((c) => c.title)).toEqual(["Cells", "Cells › Membrane …", "Energy …"]);
    // "Aside" (20 words) joined Membrane; "Energy" (10 words) merged with the next section instead of standing alone.
    const [energy] = [...b.passages].filter(([id]) => id.includes("energy"));
    expect(energy![1]).toMatch(/^## Energy\n/);
    expect(energy![1]).toContain("## Mitochondria");
    expect(b.deck.cards).toEqual([]);
    expect(b.report).toMatchObject({ concepts: 3, words: 630, documents: [{ name: "bio.docx", concepts: 3, sections: 5 }] });
  });

  it("splits a very long section at paragraph boundaries into numbered parts", () => {
    const b = buildDocumentDeck([doc("long.txt", [{ heading: "Chapter", paragraphs: [words(400), words(400), words(400), words(400)] }], "txt")], { ...opts, maxChunkWords: 900 });
    expect(b.deck.concepts.map((c) => c.title)).toEqual(["Chapter (part 1)", "Chapter (part 2)"]);
    for (const p of b.passages.values()) expect(p.split(/\s+/).length).toBeLessThanOrEqual(900 + 3);
  });

  it("builds one deck from several documents, keeping each document's concepts and locators apart", () => {
    const b = buildDocumentDeck([
      doc("a.docx", [{ heading: "Alpha", paragraphs: [words(200)] }]),
      doc("a.docx", [{ heading: "Alpha", paragraphs: [words(200, "x")] }]), // same file name twice
      doc("slides.pptx", [{ heading: "Intro", level: 1, paragraphs: [words(200, "s")], pages: [1, 3] }], "pptx"),
      doc("paper.pdf", [{ heading: "Methods", paragraphs: [words(200, "p")], pages: [4, 4] }], "pdf"),
    ], opts);
    const ids = b.deck.concepts.map((c) => c.id);
    expect(new Set(ids).size).toBe(4);
    expect(ids.map((i) => i.split("#")[0])).toEqual(["doc:a", "doc:a-2", "doc:slides", "doc:paper"]);
    expect(new Set(b.deck.concepts.map((c) => c.title)).size).toBe(4); // titles stay unique
    expect([...b.locators.values()]).toEqual(["a.docx, Alpha", "a.docx, Alpha", "slides.pptx, slides 1 to 3", "paper.pdf, pages 4"]);
    expect(b.deck.meta).toMatchObject({ id: "doc-my-deck", source: { kind: "other", ref: "a.docx, a.docx, slides.pptx, paper.pdf" } });
    expect(b.deck.meta.sources).toEqual([
      { name: "a.docx", format: "docx", sha256: "a".repeat(64) }, { name: "a.docx", format: "docx", sha256: "a".repeat(64) },
      { name: "slides.pptx", format: "pptx", sha256: "a".repeat(64) }, { name: "paper.pdf", format: "pdf", sha256: "a".repeat(64) },
    ]);
  });

  it("marks a deck made only of PDFs as pdf, and decks as local-only unless told otherwise", () => {
    const pdfOnly = buildDocumentDeck([doc("b.pdf", [{ heading: "H", paragraphs: [words(150)] }], "pdf")], opts);
    expect(pdfOnly.deck.meta.source.kind).toBe("pdf");
    expect(pdfOnly.deck.meta.localOnly).toBe(true);
    expect(buildDocumentDeck([doc("c.docx", [{ heading: "H", paragraphs: [words(150)] }])], { ...opts, localOnly: false, license: "CC-BY-4.0" }).deck.meta).toMatchObject({ localOnly: false, license: "CC-BY-4.0" });
  });

  it("chains concepts in reading order within each document only when asked", () => {
    const docs = [
      doc("a.docx", [{ heading: "One", paragraphs: [words(200)] }, { heading: "Two", paragraphs: [words(200)] }, { heading: "Three", paragraphs: [words(200)] }]),
      doc("b.docx", [{ heading: "Four", paragraphs: [words(200, "b")] }]),
    ];
    expect(buildDocumentDeck(docs, opts).deck.concepts.every((c) => c.prerequisites.length === 0)).toBe(true);
    const seq = buildDocumentDeck(docs, { ...opts, prerequisites: "sequence" }).deck.concepts;
    expect(seq.map((c) => c.prerequisites.length)).toEqual([0, 1, 1, 0]);
    expect(seq[1]!.prerequisites).toEqual([seq[0]!.id]);
    expect(seq[3]!.prerequisites).toEqual([]); // the second document does not depend on the first
  });

  it("gives the same ids for the same text, and changes only the id of the concept whose text changed", () => {
    const make = (two: string) => buildDocumentDeck([doc("a.docx", [{ heading: "One", paragraphs: [words(200)] }, { heading: "Two", paragraphs: [two] }])], opts).deck.concepts.map((c) => c.id);
    const [a1, a2] = make(words(200, "y"));
    const [b1, b2] = make(words(200, "y"));
    const [c1, c2] = make(words(200, "z"));
    expect([a1, a2]).toEqual([b1, b2]);
    expect(c1).toBe(a1);
    expect(c2).not.toBe(a2);
  });

  it("names text without headings after the document and says slides for presentations", () => {
    const b = buildDocumentDeck([doc("plain.txt", [{ heading: "", paragraphs: [words(150)] }], "txt")], opts);
    expect(b.deck.concepts[0]!.title).toBe("plain (part 1)");
    expect([...b.locators.values()][0]).toBe("plain.txt");
  });

  it("refuses to build from nothing and slugs titles safely", () => {
    expect(() => buildDocumentDeck([], opts)).toThrow(/no text/);
    expect(slug("Ünïcode & Spaces!! ")).toBe("unicode-spaces");
    expect(slug("***")).toBe("x");
  });
});
