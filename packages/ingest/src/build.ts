/**
 * build.ts: from documents to a deck skeleton: concepts with their source text, ready for card writing.
 *
 * Documents are cut into concepts by their own structure: a heading and the text under it, with tiny sections merged
 * into their neighbours and huge ones split at paragraph boundaries. One deck can be built from several documents:
 * each document's concepts keep their document in the id and in the locator, so every card says where it came from.
 * No cards are written here (that needs the model); the result carries the passage of each concept for that step.
 */
import { DeckSchema, sha256Hex, type Concept, type Deck } from "@anneal/core";
import type { DocSection, SourceDocument } from "./types";

/** Settings of the deck build. */
export interface BuildOptions {
  /** Deck title. */
  title: string;
  /** License of the content. Documents you do not own should stay local-only. */
  license: string;
  /** Keep the deck out of the public repository. Defaults to true: your documents are not yours to publish by default. */
  localOnly?: boolean;
  language?: string;
  /** Concepts are at most about this many words. */
  maxChunkWords?: number;
  /** Sections shorter than this are merged with the next one. */
  minChunkWords?: number;
  /** "none": no prerequisite edges (use the model to infer them); "sequence": each concept requires the one before it in the same document. */
  prerequisites?: "none" | "sequence";
}

/** What the build reports. */
export interface DocBuildReport {
  documents: { name: string; format: string; title: string; sections: number; words: number; pages?: number; concepts: number; warnings: string[] }[];
  concepts: number;
  words: number;
  warnings: string[];
}

/** The deck skeleton and the text each concept was cut from. */
export interface BuiltDocDeck {
  deck: Deck;
  /** Source text per concept id, with headings as "## " lines. This is what the model reads. */
  passages: Map<string, string>;
  /** Where each concept's text is in its file ("report.pdf, pages 3 to 5", "notes.docx, Methods"). */
  locators: Map<string, string>;
  /** The first words of each concept, for the prerequisite step. */
  summaries: Map<string, string>;
  report: DocBuildReport;
}

/** Lowercase ASCII slug: letters and digits separated by hyphens. */
export function slug(s: string, max = 40): string {
  return s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/, "") || "x";
}

/** Number of words in paragraphs. */
const wordCount = (paras: readonly string[]): number => paras.join(" ").split(/\s+/).filter(Boolean).length;

/** A section with the headings above it, so a chunk can be named "Chapter 2 > Cells". */
interface Unit extends DocSection {
  path: string[];
  /** True for the first piece of a section that was split. */
  first: boolean;
  part?: number;
}

/** Adds each section's heading path, and splits sections longer than `max` words at paragraph boundaries. */
function units(sections: readonly DocSection[], max: number): Unit[] {
  const stack: { level: number; heading: string }[] = [];
  const out: Unit[] = [];
  for (const s of sections) {
    while (stack.length && stack.at(-1)!.level >= s.level) stack.pop();
    if (s.heading) stack.push({ level: s.level, heading: s.heading });
    const path = stack.map((h) => h.heading);
    if (wordCount(s.paragraphs) <= max) {
      out.push({ ...s, path, first: true });
      continue;
    }
    let part: string[] = [];
    let n = 0;
    let k = 0;
    const flush = () => {
      if (part.length) out.push({ ...s, paragraphs: part, path, first: k === 0, part: ++k });
      part = [];
      n = 0;
    };
    for (const p of s.paragraphs) {
      const w = wordCount([p]);
      if (n + w > max && n > 0) flush();
      part.push(p);
      n += w;
    }
    flush();
  }
  return out;
}

/** "3", "3 to 5". */
const range = (p: [number, number]) => (p[0] === p[1] ? `${p[0]}` : `${p[0]} to ${p[1]}`);

/**
 * Builds the deck skeleton from one or more documents.
 * @throws if no document yields any concept
 */
export function buildDocumentDeck(docs: readonly SourceDocument[], opts: BuildOptions): BuiltDocDeck {
  const max = opts.maxChunkWords ?? 900;
  const min = opts.minChunkWords ?? 120;
  const concepts: Concept[] = [];
  const passages = new Map<string, string>();
  const locators = new Map<string, string>();
  const summaries = new Map<string, string>();
  const usedSlugs = new Set<string>();
  const usedTitles = new Set<string>();
  const report: DocBuildReport = { documents: [], concepts: 0, words: 0, warnings: [] };

  for (const doc of docs) {
    let docSlug = slug(doc.name.replace(/\.[^.]+$/, ""), 24);
    for (let i = 2; usedSlugs.has(docSlug); i++) docSlug = `${slug(doc.name.replace(/\.[^.]+$/, ""), 20)}-${i}`;
    usedSlugs.add(docSlug);
    const docWords = doc.sections.reduce((n, s) => n + wordCount(s.paragraphs), 0);
    let cur: Unit[] = [];
    let curWords = 0;
    let made = 0;
    let previousId: string | null = null;

    const flush = () => {
      if (cur.length === 0) return;
      const passage = cur.map((u) => (u.heading ? `## ${u.heading}\n${u.paragraphs.join("\n\n")}` : u.paragraphs.join("\n\n"))).join("\n\n");
      const first = cur[0]!;
      let title = first.path.length ? first.path.slice(-2).join(" › ") : `${doc.title} (part ${made + 1})`;
      if (first.part) title += ` (part ${first.part})`;
      else if (cur.some((u) => u.path.join("/") !== first.path.join("/"))) title += " …"; // several sections merged
      title = title.length > 90 ? `${title.slice(0, 89)}…` : title;
      for (let i = 2; usedTitles.has(title); i++) title = `${title.replace(/ \(\d+\)$/, "")} (${i})`;
      usedTitles.add(title);
      const id = `doc:${docSlug}#${slug(title, 30)}-${sha256Hex(passage.slice(0, 300)).slice(0, 6)}`;
      const pages = cur.flatMap((u) => (u.pages ? [u.pages] : []));
      const span: [number, number] | null = pages.length ? [Math.min(...pages.map((p) => p[0])), Math.max(...pages.map((p) => p[1]))] : null;
      const unit = doc.format === "pptx" || doc.format === "odp" ? "slides" : "pages";
      locators.set(id, span ? `${doc.name}, ${unit} ${range(span)}` : first.heading ? `${doc.name}, ${first.heading}` : doc.name);
      passages.set(id, passage);
      summaries.set(id, passage.replace(/^## .*$/gm, "").split(/\s+/).filter(Boolean).slice(0, 40).join(" "));
      concepts.push({ id, title, prerequisites: opts.prerequisites === "sequence" && previousId ? [previousId] : [] });
      previousId = id;
      made++;
      cur = [];
      curWords = 0;
    };

    for (const u of units(doc.sections, max)) {
      const w = wordCount(u.paragraphs);
      const major = u.first && u.heading !== "" && u.level <= 2;
      if (cur.length && ((major && curWords >= min) || curWords + w > max)) flush();
      cur.push(u);
      curWords += w;
    }
    flush();

    report.documents.push({ name: doc.name, format: doc.format, title: doc.title, sections: doc.sections.length, words: docWords, concepts: made, warnings: doc.warnings, ...(doc.pageCount !== undefined ? { pages: doc.pageCount } : {}) });
    report.words += docWords;
  }
  if (concepts.length === 0) throw new Error("the documents contain no text to build concepts from");
  report.concepts = concepts.length;
  if (concepts.length > 60) report.warnings.push(`${concepts.length} concepts: writing cards for all of them will take many model calls; consider a smaller maximum or fewer documents`);

  const deck = DeckSchema.parse({
    meta: {
      id: `doc-${slug(opts.title, 50)}`,
      title: opts.title.trim(),
      source: { kind: docs.every((d) => d.format === "pdf") ? "pdf" : "other", ref: docs.map((d) => d.name).join(", ") },
      license: opts.license,
      localOnly: opts.localOnly ?? true,
      language: opts.language ?? "en",
      pipelineVersion: "ingest-0.1",
      sources: docs.map((d) => ({ name: d.name, format: d.format, sha256: d.sha256, ...(d.pageCount !== undefined ? { pages: d.pageCount } : {}) })),
    },
    concepts,
    cards: [],
  });
  return { deck, passages, locators, summaries, report };
}
