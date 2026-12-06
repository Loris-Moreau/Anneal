/**
 * readers-pdf.ts: text and structure from PDF files.
 *
 * A PDF stores positioned text fragments, not paragraphs. This reader rebuilds lines from the fragments, removes running
 * headers, footers and page numbers, joins hyphenated words, groups lines into paragraphs by their spacing, and finds
 * headings by font size (text clearly larger than the body text, on its own line). It works well for single-column
 * books and papers. Known limits: multi-column layouts are read across the columns, and scanned PDFs have no text
 * to read (there is no OCR).
 */
import { getDocumentProxy, getMeta } from "unpdf";
import { squash } from "./text";
import { IngestError, type Block } from "./types";

/** One fragment of text as pdf.js reports it. */
interface Item {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

/** A line of text rebuilt from fragments. */
interface Line {
  page: number;
  y: number;
  x: number;
  /** Right edge, to measure the line's width. */
  right: number;
  size: number;
  text: string;
}

/** Median of numbers, weighted by repeating each by its weight. */
function weightedMedian(pairs: { v: number; w: number }[]): number {
  const sorted = [...pairs].sort((a, b) => a.v - b.v);
  const total = sorted.reduce((n, p) => n + p.w, 0);
  let acc = 0;
  for (const p of sorted) {
    acc += p.w;
    if (acc >= total / 2) return p.v;
  }
  return 0;
}

/** Groups the fragments of one page into lines in reading order (top to bottom, left to right). */
function pageLines(items: Item[], page: number): Line[] {
  const frags = items.filter((i) => i.str.trim() !== "").map((i) => ({ str: i.str, x: i.transform[4]!, y: i.transform[5]!, size: Math.abs(i.transform[3]!) || i.height || 1, width: i.width }));
  frags.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Line[] = [];
  let row: typeof frags = [];
  const flush = () => {
    if (!row.length) return;
    row.sort((a, b) => a.x - b.x);
    let text = "";
    let prevEnd = row[0]!.x;
    const weight = new Map<number, number>();
    for (const f of row) {
      const gap = f.x - prevEnd;
      if (text && gap > f.size * 0.2 && !text.endsWith(" ") && !f.str.startsWith(" ")) text += " ";
      text += f.str;
      prevEnd = f.x + f.width;
      const rounded = Math.round(f.size * 2) / 2;
      weight.set(rounded, (weight.get(rounded) ?? 0) + f.str.length);
    }
    const size = [...weight.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    lines.push({ page, y: row[0]!.y, x: row[0]!.x, right: prevEnd, size, text: squash(text) });
    row = [];
  };
  for (const f of frags) {
    if (row.length && Math.abs(f.y - row[0]!.y) > Math.max(2, f.size * 0.5)) flush();
    row.push(f);
  }
  flush();
  return lines.filter((l) => l.text !== "");
}

/** Normal form of a line for spotting repeated headers and footers: digits become "#". */
const furniture = (t: string) => t.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();

/**
 * Reads a PDF into blocks.
 * @throws IngestError when the file cannot be opened or has no text layer (a scan)
 */
export async function readPdf(bytes: Uint8Array): Promise<{ blocks: Block[]; title: string; pages: number; warnings: string[] }> {
  let pdf;
  try {
    pdf = await getDocumentProxy(bytes.slice());
  } catch (e) {
    throw new IngestError(/password/i.test(String(e)) ? "this PDF is password-protected" : "this PDF is damaged or not a PDF");
  }
  const warnings: string[] = [];
  const perPage: Line[][] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const tc = await (await pdf.getPage(p)).getTextContent();
    perPage.push(pageLines(tc.items.filter((i): i is typeof i & Item => "str" in i) as Item[], p));
  }
  const chars = perPage.flat().reduce((n, l) => n + l.text.length, 0);
  if (chars < 25 * pdf.numPages) throw new IngestError("this PDF has no text layer (it looks scanned); OCR is not supported");

  // Running headers, footers and page numbers: the first and last line of a page that repeat on many pages, and bare numbers.
  const edge = new Map<string, number>();
  for (const lines of perPage) for (const l of [lines[0], lines.at(-1)]) if (l) edge.set(furniture(l.text), (edge.get(furniture(l.text)) ?? 0) + 1);
  const repeated = new Set([...edge].filter(([, n]) => n >= Math.max(3, pdf.numPages * 0.4)).map(([t]) => t));
  let removed = 0;
  const pages = perPage.map((lines) =>
    lines.filter((l, i) => {
      const edgeLine = i === 0 || i === lines.length - 1;
      const drop = (edgeLine && repeated.has(furniture(l.text))) || /^(page\s+)?\d{1,4}(\s+of\s+\d+)?$/i.test(l.text) || /^[-–—\s]*\d{1,4}[-–—\s]*$/.test(l.text);
      if (drop) removed++;
      return !drop;
    }),
  );
  if (removed > 0) warnings.push(`removed ${removed} header, footer or page-number lines`);

  const all = pages.flat();
  const body = weightedMedian(all.map((l) => ({ v: l.size, w: l.text.length })));
  const isHeading = (l: Line) => l.size >= body * 1.15 && l.text.length <= 120 && !/[.,;]$/.test(l.text) && /\p{L}/u.test(l.text);
  const sizes = [...new Set(all.filter(isHeading).map((l) => l.size))].sort((a, b) => b - a);
  const levelOf = (size: number) => Math.min(4, sizes.indexOf(size) + 1);
  const widest = weightedMedian(all.map((l) => ({ v: l.right - l.x, w: 1 })));

  const blocks: Block[] = [];
  let cur: { text: string; page: number } | null = null;
  let prev: Line | null = null;
  const endPara = () => {
    if (cur) blocks.push({ kind: "para", text: cur.text, page: cur.page });
    cur = null;
  };
  for (const l of all) {
    if (isHeading(l)) {
      endPara();
      const last = blocks.at(-1);
      // A title that wraps onto a second line of the same size is one heading.
      if (last?.kind === "heading" && prev && prev.page === l.page && prev.size === l.size && prev.y - l.y < l.size * 1.8) last.text += " " + l.text;
      else blocks.push({ kind: "heading", level: levelOf(l.size), text: l.text, page: l.page });
      prev = l;
      continue;
    }
    const gapBreak = prev && prev.page === l.page && prev.y - l.y > Math.max(prev.size, l.size) * 1.6;
    const shortEnd = prev && prev.right - prev.x < widest * 0.7 && /[.!?:]$/.test(prev.text);
    if (cur && (gapBreak || shortEnd)) endPara();
    if (!cur) cur = { text: l.text, page: l.page };
    else if (/\p{L}-$/u.test(cur.text) && /^\p{Ll}/u.test(l.text)) cur.text = cur.text.slice(0, -1) + l.text;
    else cur.text += " " + l.text;
    prev = l;
  }
  endPara();

  let title = "";
  try {
    title = squash(String(((await getMeta(pdf)).info as Record<string, unknown> | undefined)?.["Title"] ?? ""));
  } catch {
    /* no metadata */
  }
  return { blocks, title, pages: pdf.numPages, warnings };
}
