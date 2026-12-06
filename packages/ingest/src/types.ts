/**
 * types.ts: the common shape every document reader produces.
 *
 * Whatever the file format, a reader returns a SourceDocument: a title and a list of sections, each with a heading
 * and plain-text paragraphs. Everything after reading (chunking into concepts, writing cards) works on that shape
 * only, so adding a format means writing one reader.
 */

/** File formats the readers understand. */
export type DocFormat = "pdf" | "docx" | "odt" | "pptx" | "odp" | "epub" | "html" | "rtf" | "md" | "txt";

/** A run of text under one heading. */
export interface DocSection {
  /** Heading text; empty for text before the first heading. */
  heading: string;
  /** 1 is a chapter or slide title, 2 a section, and so on. */
  level: number;
  /** Plain-text paragraphs in reading order. Tables contribute one paragraph per row. */
  paragraphs: string[];
  /** First and last page (PDF) or slide number (PowerPoint, Impress) the section covers. */
  pages?: [number, number];
}

/** One input file after reading. */
export interface SourceDocument {
  /** File name as given. */
  name: string;
  format: DocFormat;
  /** The document's own title, else the first heading, else the file name without extension. */
  title: string;
  sections: DocSection[];
  /** SHA-256 of the file's bytes: recorded in the deck so its sources can be identified later. */
  sha256: string;
  /** Number of pages (PDF) or slides (presentations), when the format has them. */
  pageCount?: number;
  /** Things worth telling the user: removed headers and footers, skipped parts, uncertain structure. */
  warnings: string[];
}

/** A block of text before grouping into sections. Readers emit these; blocksToSections groups them. */
export type Block = { kind: "heading"; level: number; text: string; page?: number } | { kind: "para"; text: string; page?: number };

/** Thrown for input the readers cannot use: an unsupported type, a damaged file, or a file with no text. */
export class IngestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IngestError";
  }
}

/** Largest input file accepted, to keep memory bounded. */
export const MAX_FILE_BYTES = 100 * 1024 * 1024;
