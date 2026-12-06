/**
 * readers-office.ts: Word (.docx), PowerPoint (.pptx), OpenDocument text and presentations (.odt, .odp), and EPUB.
 *
 * All of these are zip files of XML parts. Each reader walks the XML in reading order and emits blocks.
 */
import { htmlToBlocks } from "./readers-html";
import { squash } from "./text";
import { IngestError, type Block } from "./types";
import { all, attr, elementChildren, member, parseXml, type ZipFiles } from "./xml";

/** Text of a node, joining its descendants' text nodes. */
const textOf = (n: Element): string => n.textContent ?? "";

/* ------------------------------------------------------------------ Word ----------- */

/** Heading level of a Word paragraph from its style or outline level, or null. */
function wordHeading(p: Element, styleNames: Map<string, string>): number | null {
  const style = attr(all(p, "w:pStyle")[0], "w:val");
  const name = ((style && styleNames.get(style)) ?? style ?? "").toLowerCase();
  const m = /^(?:heading|titre|überschrift|ueberschrift|encabezado|título)\s*(\d)$/.exec(name.replace(/\s+/g, " ").trim()) ?? /^heading(\d)$/.exec(name);
  if (m) return Number(m[1]);
  if (name === "title") return 1;
  const outline = attr(all(p, "w:outlineLvl")[0], "w:val");
  if (outline !== undefined && Number(outline) < 9) return Number(outline) + 1;
  return null;
}

/** Reads a .docx file: headings by style, paragraphs, and table rows as "a | b | c". */
export function readDocx(files: ZipFiles): { blocks: Block[]; title: string } {
  const main = member(files, "word/document.xml");
  if (!main) throw new IngestError("this .docx has no document body");
  const styles = member(files, "word/styles.xml");
  const styleNames = new Map<string, string>();
  if (styles) for (const s of all(parseXml(styles), "w:style")) styleNames.set(attr(s, "w:styleId") ?? "", attr(all(s, "w:name")[0], "w:val") ?? "");
  const para = (p: Element) => all(p, "w:t").map(textOf).join("");
  const blocks: Block[] = [];
  const body = all(parseXml(main), "w:body")[0];
  if (!body) throw new IngestError("this .docx has no document body");
  const walk = (parent: Element) => {
    for (const el of elementChildren(parent)) {
      if (el.tagName === "w:p") {
        const text = para(el);
        const level = wordHeading(el, styleNames);
        blocks.push(level !== null ? { kind: "heading", level, text } : { kind: "para", text });
      } else if (el.tagName === "w:tbl") {
        for (const row of all(el, "w:tr")) {
          const cells = elementChildren(row).filter((c) => c.tagName === "w:tc").map((c) => squash(all(c, "w:p").map(para).join(" "))).filter(Boolean);
          if (cells.length) blocks.push({ kind: "para", text: cells.join(" | ") });
        }
      } else if (el.tagName === "w:sdt" || el.tagName === "w:sdtContent" || el.tagName === "w:body") walk(el);
    }
  };
  walk(body);
  const core = member(files, "docProps/core.xml");
  return { blocks, title: core ? squash(textOf(all(parseXml(core), "dc:title")[0] ?? ({ textContent: "" } as Element))) : "" };
}

/* ------------------------------------------------------------------ OpenDocument --- */

/** Text of an ODF paragraph: spaces, tabs and line breaks become spaces; footnotes are left out. */
function odfText(el: Element): string {
  let out = "";
  for (const n of Array.from(el.childNodes)) {
    if (n.nodeType === 3) out += n.textContent ?? "";
    else if (n.nodeType === 1) {
      const e = n as Element;
      if (e.tagName === "text:s") out += " ".repeat(Number(attr(e, "text:c") ?? 1));
      else if (e.tagName === "text:tab" || e.tagName === "text:line-break") out += " ";
      else if (e.tagName === "text:note" || e.tagName === "text:note-citation" || e.tagName === "text:note-body") continue;
      else out += odfText(e);
    }
  }
  return out;
}

/** Reads an .odt file: headings with their outline level, paragraphs, list items, and table rows. */
export function readOdt(files: ZipFiles): { blocks: Block[]; title: string } {
  const content = member(files, "content.xml");
  if (!content) throw new IngestError("this .odt has no content");
  const blocks: Block[] = [];
  const text = all(parseXml(content), "office:text")[0];
  if (!text) throw new IngestError("this .odt has no text body");
  const walk = (parent: Element) => {
    for (const el of elementChildren(parent)) {
      switch (el.tagName) {
        case "text:h":
          blocks.push({ kind: "heading", level: Number(attr(el, "text:outline-level") ?? 1), text: odfText(el) });
          break;
        case "text:p":
          blocks.push({ kind: "para", text: odfText(el) });
          break;
        case "table:table":
          for (const row of all(el, "table:table-row")) {
            const cells = all(row, "table:table-cell").map((c) => squash(all(c, "text:p").map(odfText).join(" "))).filter(Boolean);
            if (cells.length) blocks.push({ kind: "para", text: cells.join(" | ") });
          }
          break;
        case "text:table-of-content":
        case "text:alphabetical-index":
        case "text:illustration-index":
          break;
        default:
          walk(el); // lists, list items, sections
      }
    }
  };
  walk(text);
  const meta = member(files, "meta.xml");
  return { blocks, title: meta ? squash(textOf(all(parseXml(meta), "dc:title")[0] ?? ({ textContent: "" } as Element))) : "" };
}

/** Reads an .odp file: one section per slide, titled by its title frame. */
export function readOdp(files: ZipFiles): { blocks: Block[]; title: string; slides: number } {
  const content = member(files, "content.xml");
  if (!content) throw new IngestError("this .odp has no content");
  const blocks: Block[] = [];
  const pages = all(parseXml(content), "draw:page");
  pages.forEach((page, i) => {
    const n = i + 1;
    let title = "";
    const body: string[] = [];
    for (const frame of all(page, "draw:frame")) {
      const cls = attr(frame, "presentation:class");
      const paras = all(frame, "text:p").map((p) => squash(odfText(p))).filter(Boolean);
      if (cls === "title" && !title) title = paras.join(" ");
      else body.push(...paras);
    }
    blocks.push({ kind: "heading", level: 1, text: title || attr(page, "draw:name") || `Slide ${n}`, page: n });
    for (const t of body) blocks.push({ kind: "para", text: t, page: n });
  });
  const meta = member(files, "meta.xml");
  return { blocks, slides: pages.length, title: meta ? squash(textOf(all(parseXml(meta), "dc:title")[0] ?? ({ textContent: "" } as Element))) : "" };
}

/* ------------------------------------------------------------------ PowerPoint ------ */

/** Paragraph texts of the shapes and tables of one slide or notes part. Slide-number and date placeholders are skipped. */
function pptxTexts(xml: Document): { title: string; paragraphs: string[] } {
  let title = "";
  const paragraphs: string[] = [];
  const para = (p: Element) => squash(all(p, "a:t").map(textOf).join(""));
  for (const shape of all(xml, "p:sp")) {
    const ph = attr(all(shape, "p:ph")[0], "type");
    if (ph === "sldNum" || ph === "dt" || ph === "ftr") continue;
    const texts = all(shape, "a:p").map(para).filter(Boolean);
    if ((ph === "title" || ph === "ctrTitle") && !title) title = texts.join(" ");
    else paragraphs.push(...texts);
  }
  for (const tbl of all(xml, "a:tbl")) {
    for (const row of all(tbl, "a:tr")) {
      const cells = all(row, "a:tc").map((c) => squash(all(c, "a:p").map(para).join(" "))).filter(Boolean);
      if (cells.length) paragraphs.push(cells.join(" | "));
    }
  }
  return { title, paragraphs };
}

/** Reads a .pptx file: one section per slide in slide order, with the speaker notes after the slide's text. */
export function readPptx(files: ZipFiles): { blocks: Block[]; title: string; slides: number } {
  const slidePaths = Object.keys(files).filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p)).sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]));
  if (slidePaths.length === 0) throw new IngestError("this .pptx has no slides");
  const blocks: Block[] = [];
  slidePaths.forEach((path, i) => {
    const n = i + 1;
    const slide = pptxTexts(parseXml(member(files, path)!));
    blocks.push({ kind: "heading", level: 1, text: slide.title || `Slide ${n}`, page: n });
    for (const t of slide.paragraphs) blocks.push({ kind: "para", text: t, page: n });
    const rels = member(files, path.replace("slides/", "slides/_rels/") + ".rels");
    const notesTarget = rels ? all(parseXml(rels), "Relationship").find((r) => /notesSlide$/.test(attr(r, "Type") ?? ""))?.getAttribute("Target") : undefined;
    const notesPath = notesTarget ? "ppt/" + notesTarget.replace(/^\.\.\//, "") : null;
    const notes = notesPath ? member(files, notesPath) : null;
    if (notes) for (const t of pptxTexts(parseXml(notes)).paragraphs) blocks.push({ kind: "para", text: t, page: n });
  });
  const core = member(files, "docProps/core.xml");
  return { blocks, slides: slidePaths.length, title: core ? squash(textOf(all(parseXml(core), "dc:title")[0] ?? ({ textContent: "" } as Element))) : "" };
}

/* ------------------------------------------------------------------ EPUB ------------ */

/** Resolves a manifest href against the folder of the package file. */
const joinPath = (dir: string, href: string): string => {
  const parts = (dir ? dir.split("/") : []).concat(decodeURIComponent(href.split("#")[0]!).split("/"));
  const out: string[] = [];
  for (const p of parts) {
    if (p === "..") out.pop();
    else if (p && p !== ".") out.push(p);
  }
  return out.join("/");
};

/** Reads an .epub file: the chapters in spine order, each through the HTML reader. */
export function readEpub(files: ZipFiles): { blocks: Block[]; title: string } {
  const container = member(files, "META-INF/container.xml");
  const opfPath = container ? attr(all(parseXml(container), "rootfile")[0], "full-path") : undefined;
  const opfText = opfPath ? member(files, opfPath) : null;
  if (!opfPath || !opfText) throw new IngestError("this .epub has no package file");
  const opf = parseXml(opfText);
  const dir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/")) : "";
  const manifest = new Map(all(opf, "item").map((i) => [attr(i, "id") ?? "", i]));
  const blocks: Block[] = [];
  for (const ref of all(opf, "itemref")) {
    const item = manifest.get(attr(ref, "idref") ?? "");
    if (!item || /\bnav\b/.test(attr(item, "properties") ?? "")) continue;
    const href = attr(item, "href");
    const html = href ? member(files, joinPath(dir, href)) : null;
    if (html) blocks.push(...htmlToBlocks(html).blocks);
  }
  return { blocks, title: squash(textOf(all(opf, "dc:title")[0] ?? ({ textContent: "" } as Element))) };
}
