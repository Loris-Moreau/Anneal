import { describe, expect, it } from "vitest";
import { cleanObsidian, readDocument } from "../src";
import { bytes } from "./fixtures";

const clean = (s: string) => cleanObsidian(s).text;

describe("cleanObsidian", () => {
  it("removes front matter and reads its title", () => {
    const r = cleanObsidian('---\ntitle: "Cell biology"\ntags: [a, b]\n---\n# Cells\n\nBody.');
    expect(r.title).toBe("Cell biology");
    expect(r.text).toBe("# Cells\n\nBody.");
    expect(cleanObsidian("---\nnot closed\n# Heading").text).toContain("not closed"); // an unclosed block is not front matter
    expect(cleanObsidian("no front matter").title).toBeUndefined();
  });

  it("keeps the words of wiki links, preferring the alias", () => {
    expect(clean("See [[Mitochondria]] and [[Cell membrane|the membrane]] and [[Energy#Units]] and [[Energy#^abc]] and [[#Local heading]].")).toBe("See Mitochondria and the membrane and Energy: Units and Energy and Local heading.");
  });

  it("drops embeds, comments, block ids and footnote references, but keeps image alt text and footnote text", () => {
    expect(clean("Before ![[diagram.png]] after. %%hidden\nacross lines%% Visible. A claim.[^1] ^block-id\n![A chart](x.png)\n\n[^1]: The footnote.")).toBe("Before  after.  Visible. A claim.\nA chart\n\n[^1]: The footnote.");
  });

  it("turns highlights, callouts and task boxes into plain text", () => {
    expect(clean("==Key idea== here.\n\n> [!note] A title\n> The callout body.\n\n> [!warning]\n> Careful.\n\n- [ ] open task\n- [x] done task")).toBe("Key idea here.\n\nA title\nThe callout body.\n\nWarning\nCareful.\n\n- open task\n- done task");
  });

  it("removes lines that hold only tags, keeps the word of an inline tag, and leaves headings alone", () => {
    expect(clean("#biology #cells\n\n# Heading\n\nLearning #biology today.\n\nIssue #12 is not a tag.")).toBe("\n# Heading\n\nLearning biology today.\n\nIssue #12 is not a tag.");
  });
});

describe("Markdown notes through the reader", () => {
  it("makes sections from headings, uses the front matter title, and ignores Obsidian-only syntax", async () => {
    const note = "---\ntitle: Energy notes\n---\n# Energy\n\n#physics\n\nEnergy is the [[Work|capacity to do work]]. ==Important==\n\n## Units\n\nThe joule is the unit. ![[chart.png]]\n\n```dataview\nTABLE x\n```\n";
    const d = await readDocument("energy.md", bytes(note));
    expect(d.title).toBe("Energy notes");
    expect(d.sections.map((s) => [s.level, s.heading, s.paragraphs])).toEqual([[1, "Energy", ["Energy is the capacity to do work. Important"]], [2, "Units", ["The joule is the unit."]]]);
  });
});
