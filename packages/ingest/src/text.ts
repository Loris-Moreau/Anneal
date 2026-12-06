/**
 * text.ts: text cleanup shared by the readers, and the step that turns blocks into sections.
 */
import type { Block, DocSection } from "./types";

/** Collapses runs of whitespace (including non-breaking spaces and zero-width characters) into single spaces. */
export function squash(s: string): string {
  return s.replace(/[\u00a0\u2007\u202f]/g, " ").replace(/[\u200b\u200c\u200d\ufeff\u00ad]/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Groups blocks into sections: each heading starts a new section; paragraphs before the first heading form a section
 * with an empty heading. Empty sections are dropped. Page ranges come from the blocks' page numbers.
 */
export function blocksToSections(blocks: readonly Block[]): DocSection[] {
  const out: DocSection[] = [];
  let cur: DocSection | null = null;
  const touch = (s: DocSection, page?: number) => {
    if (page === undefined) return;
    s.pages = s.pages ? [Math.min(s.pages[0], page), Math.max(s.pages[1], page)] : [page, page];
  };
  for (const b of blocks) {
    if (b.kind === "heading") {
      const text = squash(b.text);
      if (!text) continue;
      cur = { heading: text, level: Math.max(1, Math.min(6, b.level)), paragraphs: [] };
      touch(cur, b.page);
      out.push(cur);
    } else {
      const text = squash(b.text);
      if (!text) continue;
      if (!cur) {
        cur = { heading: "", level: 1, paragraphs: [] };
        out.push(cur);
      }
      cur.paragraphs.push(text);
      touch(cur, b.page);
    }
  }
  return out.filter((s) => s.paragraphs.length > 0 || s.heading !== "");
}

/**
 * Splits plain text into blocks. Blank lines separate paragraphs. A short line without closing punctuation that stands
 * alone is a heading when it looks like one: "Chapter 3", "2.1 Methods", an all-capitals line, or Markdown "## Title".
 * Lines inside a paragraph are joined with spaces.
 */
export function textToBlocks(src: string, opts: { markdown?: boolean } = {}): Block[] {
  const blocks: Block[] = [];
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  let para: string[] = [];
  let fenced = false;
  const flush = () => {
    if (para.length) blocks.push({ kind: "para", text: para.join(" ") });
    para = [];
  };
  const headingLevel = (line: string, alone: boolean): number | null => {
    const t = line.trim();
    if (opts.markdown) {
      const m = /^(#{1,6})\s+(.+?)\s*#*$/.exec(t);
      if (m) return m[1]!.length;
    }
    if (!alone || t.length === 0 || t.length > 80 || /[.,;:!?]$/.test(t)) return null;
    if (/^(chapter|part|section|appendix|unit|lesson)\s+[\w.-]+/i.test(t)) return 1;
    const num = /^(\d+(?:\.\d+){0,3})\.?\s+\p{L}/u.exec(t);
    if (num) return Math.min(4, num[1]!.split(".").length);
    if (t.length >= 4 && /\p{L}/u.test(t) && t === t.toUpperCase() && t.split(/\s+/).length <= 10) return 1;
    return null;
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    if (opts.markdown && /^\s*(```|~~~)/.test(raw)) {
      flush();
      fenced = !fenced;
      continue;
    }
    if (fenced) continue; // code is not study material
    if (raw.trim() === "") {
      flush();
      continue;
    }
    const alone = (i === 0 || lines[i - 1]!.trim() === "") && (i === lines.length - 1 || lines[i + 1]!.trim() === "");
    const level = headingLevel(raw, alone || !!opts.markdown);
    if (level !== null) {
      flush();
      blocks.push({ kind: "heading", level, text: raw.trim().replace(/^#{1,6}\s+/, "").replace(/\s*#+$/, "") });
      continue;
    }
    let line = raw.trim();
    if (opts.markdown) {
      const item = /^([-*+]|\d+[.)])\s+/.test(line);
      line = line.replace(/^([-*+]|\d+[.)])\s+/, "").replace(/[*_`]{1,3}([^*_`]+)[*_`]{1,3}/g, "$1").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1");
      if (item) {
        flush(); // every list item stands alone
        blocks.push({ kind: "para", text: line });
        continue;
      }
    }
    para.push(line);
  }
  flush();
  return blocks;
}
