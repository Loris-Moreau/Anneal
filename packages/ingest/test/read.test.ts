import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { decodeText, detectFormat, IngestError, readDocument, SUPPORTED_EXTENSIONS } from "../src";
import { openZip } from "../src/xml";
import { bytes, docx, epub, odp, odt, pdf, pptx } from "./fixtures";

const read = (name: string, data: Uint8Array) => readDocument(name, data);
const heads = (d: Awaited<ReturnType<typeof read>>) => d.sections.map((s) => [s.level, s.heading, s.paragraphs.length]);

describe("text and Markdown", () => {
  it("finds chapters, numbered headings and all-caps headings, and joins wrapped lines", async () => {
    const txt = "Chapter 1\n\nCells are the basic unit of life.\nThey divide to grow.\n\n1.1 Membranes\n\nThe membrane controls what enters.\n\nSUMMARY\n\nA short recap of the chapter here.";
    const d = await read("notes.txt", bytes(txt));
    expect(heads(d)).toEqual([[1, "Chapter 1", 1], [2, "1.1 Membranes", 1], [1, "SUMMARY", 1]]);
    expect(d.sections[0]!.paragraphs[0]).toBe("Cells are the basic unit of life. They divide to grow.");
    expect(d.title).toBe("notes");
    expect(d.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it("does not mistake sentences for headings", async () => {
    const d = await read("a.txt", bytes("Intro\n\nThis is a sentence that ends with a period.\n\nAnother paragraph follows here."));
    expect(d.sections).toHaveLength(1);
    expect(d.sections[0]!.heading).toBe("");
    expect(d.sections[0]!.paragraphs).toHaveLength(3);
  });
  it("reads Markdown headings by level, strips emphasis and links, and skips code blocks", async () => {
    const md = "# Biology\n\nA **cell** is [small](http://x.org).\n\n## Parts\n\n- the nucleus\n- the *membrane*\n\n```\ncode here\n```\n";
    const d = await read("bio.md", bytes(md));
    expect(heads(d)).toEqual([[1, "Biology", 1], [2, "Parts", 2]]);
    expect(d.sections[0]!.paragraphs[0]).toBe("A cell is small.");
    expect(JSON.stringify(d.sections)).not.toContain("code here");
  });
  it("decodes UTF-8 with BOM, UTF-16 and Windows-1252", () => {
    expect(decodeText(Uint8Array.of(0xef, 0xbb, 0xbf, 0x68, 0x69))).toBe("hi");
    expect(decodeText(Uint8Array.of(0xff, 0xfe, 0x68, 0x00, 0x69, 0x00))).toBe("hi");
    expect(decodeText(Uint8Array.of(0x63, 0x61, 0x66, 0xe9))).toBe("café");
    expect(decodeText(strToU8("naïve"))).toBe("naïve");
  });
  it("rejects binary data named .txt and empty files", async () => {
    await expect(read("x.txt", Uint8Array.of(1, 2, 0, 3, 4))).rejects.toThrow(/binary/);
    await expect(read("x.txt", new Uint8Array())).rejects.toThrow(/empty/);
    await expect(read("x.txt", bytes("   \n\n  "))).rejects.toThrow(/no text/);
  });
});

describe("HTML and RTF", () => {
  it("keeps headings and paragraphs, turns table rows into lines, and drops navigation and scripts", async () => {
    const html = "<html><head><title>My Page</title><script>var a=1;</script></head><body><nav>Menu</nav><h1>Energy</h1><p>Energy is the capacity to do work.</p><h2>Units</h2><ul><li>Joule</li><li>Calorie</li></ul><table><tr><th>Unit</th><td>Symbol</td></tr><tr><td>Joule</td><td>J</td></tr></table><footer>(c) me</footer></body></html>";
    const d = await read("page.html", bytes(html));
    expect(d.title).toBe("My Page");
    expect(heads(d)).toEqual([[1, "Energy", 1], [2, "Units", 4]]);
    expect(d.sections[1]!.paragraphs).toEqual(["Joule", "Calorie", "Unit | Symbol", "Joule | J"]);
    expect(JSON.stringify(d)).not.toMatch(/Menu|var a|\(c\) me/);
  });
  it("converts RTF to paragraphs, decoding escapes and skipping tables of fonts", async () => {
    const rtf = "{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}{\\*\\generator Word;}\\pard Chapter 1\\par\\par Caf\\'e9 society is \\u8212? old.\\par}";
    const d = await read("a.rtf", bytes(rtf));
    expect(heads(d)).toEqual([[1, "Chapter 1", 1]]);
    expect(d.sections[0]!.paragraphs[0]).toBe("Café society is — old.");
    expect(JSON.stringify(d)).not.toMatch(/Arial|generator/);
  });
});

describe("Word and OpenDocument", () => {
  it("reads .docx headings by style (also under another language's style name), tables, and the title", async () => {
    const d = await read("report.docx", docx([["Heading1", "Cells"], "A cell is the unit of life.", ["Heading2", "Membrane"], "It is a barrier.", ["Titre1", "Nucleus"], { table: [["Part", "Role"], ["Nucleus", "Holds DNA"]] }], "Biology Notes"));
    expect(d.title).toBe("Biology Notes");
    expect(heads(d)).toEqual([[1, "Cells", 1], [2, "Membrane", 1], [1, "Nucleus", 2]]);
    expect(d.sections[2]!.paragraphs).toEqual(["Part | Role", "Nucleus | Holds DNA"]);
  });
  it("uses the first heading when a .docx has no title, and rejects a .docx without a body", async () => {
    expect((await read("x.docx", docx([["Heading1", "Only Heading"], "Some text here."]))).title).toBe("Only Heading");
    await expect(read("x.docx", bytes("not a zip"))).rejects.toThrow(/damaged|not the format/);
  });
  it("reads .odt headings with outline levels, lists, tables, spaces, and leaves out footnotes", async () => {
    const d = await read("a.odt", odt([["h", 1, "Chemistry"], ["raw", "<text:p>H<text:s text:c=\"2\"/>2O<text:note><text:note-body><text:p>FOOTNOTE</text:p></text:note-body></text:note> is water.</text:p>"], ["h", 2, "Bonds"], ["li", "Covalent"], ["table", [["Type", "Sharing"], ["Ionic", "No"]]]], "Chem"));
    expect(d.title).toBe("Chem");
    expect(heads(d)).toEqual([[1, "Chemistry", 1], [2, "Bonds", 3]]);
    expect(d.sections[0]!.paragraphs[0]).toBe("H 2O is water.");
    expect(JSON.stringify(d)).not.toContain("FOOTNOTE");
  });
});

describe("presentations", () => {
  it("reads .pptx slides in numeric order with titles, body, notes, and without slide numbers", async () => {
    const d = await read("deck.pptx", pptx([{ title: "Intro", lines: ["Point A", "Point B"], notes: "Say hello", slideNumber: "1" }, { lines: ["No title here"] }]));
    expect(d.pageCount).toBe(2);
    expect(heads(d)).toEqual([[1, "Intro", 3], [1, "Slide 2", 1]]);
    expect(d.sections[0]!.paragraphs).toEqual(["Point A", "Point B", "Say hello"]);
    expect(d.sections[0]!.pages).toEqual([1, 1]);
    expect(JSON.stringify(d)).not.toMatch(/"1"/);
  });
  it("reads .odp slides", async () => {
    const d = await read("deck.odp", odp([{ title: "Forces", lines: ["Gravity", "Friction"] }, { lines: ["Untitled"] }]));
    expect(d.pageCount).toBe(2);
    expect(heads(d)).toEqual([[1, "Forces", 2], [1, "page2", 1]]);
  });
});

describe("EPUB", () => {
  it("reads chapters in spine order through the HTML reader and skips the navigation page", async () => {
    const d = await read("book.epub", epub([{ id: "c1", body: "<h1>One</h1><p>First chapter text.</p>" }, { id: "c2", body: "<h1>Two</h1><p>Second chapter text.</p>" }], "My Book"));
    expect(d.title).toBe("My Book");
    expect(heads(d)).toEqual([[1, "One", 1], [1, "Two", 1]]);
    expect(JSON.stringify(d)).not.toContain("Contents");
  });
});

describe("PDF", () => {
  const body = (text: string, size = 11) => ({ text, size });
  it("finds headings by font size, joins lines into paragraphs, and records pages", async () => {
    const d = await read("paper.pdf", pdf([
      { lines: [{ text: "Cell Biology", size: 20 }, { text: "Introduction", size: 15 }, body("Cells are the smallest units of life and they"), body("come in many shapes and sizes everywhere."), { text: "Mitochondria are organelles that make energy.", gap: 30 }] },
      { lines: [{ text: "Membranes", size: 15 }, body("The membrane is a thin barrier around the cell.")] },
    ]));
    expect(d.pageCount).toBe(2);
    expect(heads(d)).toEqual([[1, "Cell Biology", 0], [2, "Introduction", 2], [2, "Membranes", 1]]);
    expect(d.sections[1]!.paragraphs[0]).toBe("Cells are the smallest units of life and they come in many shapes and sizes everywhere.");
    expect(d.sections[2]!.pages).toEqual([2, 2]);
    expect(d.title).toBe("Cell Biology");
  });
  it("removes repeated headers and footers and bare page numbers, and says so", async () => {
    const page = (n: number, text: string) => ({ lines: [body("Journal of Biology 2026"), body(`Paragraph ${n}: ${text} and more words follow here to fill the line.`, 11), body(`${n}`)] });
    const d = await read("j.pdf", pdf([page(1, "alpha"), page(2, "beta"), page(3, "gamma"), page(4, "delta")]));
    const text = JSON.stringify(d.sections);
    expect(text).not.toContain("Journal of Biology");
    expect(text).toContain("Paragraph 1: alpha");
    expect(d.warnings.join()).toMatch(/removed \d+ header, footer or page-number lines/);
  });
  it("joins words hyphenated across lines", async () => {
    const d = await read("h.pdf", pdf([{ lines: [body("The mitochon-"), body("dria produce most of the energy in the cell today.")] }]));
    expect(d.sections[0]!.paragraphs[0]).toContain("mitochondria produce");
  });
  it("explains a PDF with no text layer and one that is not a PDF", async () => {
    await expect(read("scan.pdf", pdf([{ lines: [] }]))).rejects.toThrow(/no text layer/);
    await expect(read("bad.pdf", bytes("%PDF-1.4 garbage"))).rejects.toThrow(/damaged|not a PDF/);
  });
});

describe("format detection and errors", () => {
  it("detects by content when the name has no useful extension, and by extension otherwise", () => {
    expect(detectFormat("mystery", pdf([{ lines: [{ text: "x" }] }]))).toBe("pdf");
    expect(detectFormat("mystery", docx(["x"]))).toBe("docx");
    expect(detectFormat("mystery.bin", odt([["p", "x"]]))).toBe("odt");
    expect(detectFormat("mystery", pptx([{ lines: ["x"] }]))).toBe("pptx");
    expect(detectFormat("x", epub([{ id: "a", body: "<p>x</p>" }]))).toBe("epub");
    expect(detectFormat("README.MD", bytes("# x"))).toBe("md");
    expect(detectFormat("a.unknown", bytes("hello"))).toBeNull();
  });
  it("tells you what to do with old binary Office files and unknown types", async () => {
    await expect(read("old.doc", Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0))).rejects.toThrow(/save it as \.docx/);
    await expect(read("old.ppt", Uint8Array.of(0xd0, 0xcf))).rejects.toThrow(/\.pptx/);
    await expect(read("x.xyz", bytes("hi"))).rejects.toThrow(new RegExp(`unsupported file type. Supported: .*pdf`));
    expect(SUPPORTED_EXTENSIONS).toEqual(expect.arrayContaining(["pdf", "docx", "odt", "pptx", "odp", "epub", "html", "rtf", "md", "txt"]));
  });
  it("names the file in every error", async () => {
    for (const [name, data] of [["broken.docx", bytes("zzz")], ["a.epub", bytes("zzz")]] as const) {
      await expect(read(name, data)).rejects.toThrow(new RegExp(name.replace(".", "\\.")));
      await expect(read(name, data)).rejects.toBeInstanceOf(IngestError);
    }
  });
});

describe("zip limits", () => {
  const zipOf = (files: Record<string, Uint8Array>) => zipSync(files);
  const small = { maxEntries: 3, maxFileBytes: 5_000, maxTotalBytes: 8_000 };

  it("refuses an archive that would unpack to too much, before unpacking it", () => {
    const bomb = zipOf({ "big.xml": new Uint8Array(6_000) }); // tiny when compressed, 6000 bytes when unpacked
    expect(bomb.length).toBeLessThan(200);
    expect(() => openZip(bomb, small)).toThrow(/far more data than a document should hold/);
    expect(() => openZip(zipOf({ a: new Uint8Array(4_000), b: new Uint8Array(4_000), c: new Uint8Array(4_000) }), small)).toThrow(/far more data/);
    expect(() => openZip(zipOf({ a: bytes("1"), b: bytes("2"), c: bytes("3"), d: bytes("4") }), small)).toThrow(/far more data/);
  });

  it("opens archives within the limits, and reports damaged ones as before", () => {
    expect(Object.keys(openZip(zipOf({ a: bytes("1"), b: bytes("2") }), small))).toEqual(["a", "b"]);
    expect(() => openZip(bytes("not a zip"))).toThrow(/damaged/);
  });

  it("is applied to real document readers", async () => {
    await expect(readDocument("x.docx", zipOf({ "word/document.xml": new Uint8Array(600 * 1024 * 1024) }))).rejects.toThrow(/far more data|damaged/);
  }, 60_000);
});
