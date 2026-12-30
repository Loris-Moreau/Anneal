/**
 * read.ts: the entry point: file name and bytes in, a SourceDocument out.
 */
import { cleanObsidian } from "./obsidian";
import { htmlToBlocks, rtfToText } from "./readers-html";
import { readDocx, readEpub, readOdp, readOdt, readPptx } from "./readers-office";
import { readPdf } from "./readers-pdf";
import { blocksToSections, squash, textToBlocks } from "./text";
import { IngestError, MAX_FILE_BYTES, type Block, type DocFormat, type SourceDocument } from "./types";
import { member, openZip, type ZipFiles } from "./xml";

/** Extensions mapped to formats. */
const EXT: Record<string, DocFormat> = {
  pdf: "pdf", docx: "docx", odt: "odt", pptx: "pptx", odp: "odp", epub: "epub",
  html: "html", htm: "html", xhtml: "html", rtf: "rtf", md: "md", markdown: "md", txt: "txt", text: "txt",
};

/** The extensions the readers accept, for file pickers and messages. */
export const SUPPORTED_EXTENSIONS: readonly string[] = Object.keys(EXT);

/** Old binary Office formats cannot be read; the message tells the user what to do. */
const LEGACY: Record<string, string> = { doc: ".docx", ppt: ".pptx", xls: ".xlsx", xlsx: "a PDF or text export", ods: "a PDF or text export" };

/** The lowercase extension of a file name, without the dot. */
const extOf = (name: string) => /\.([A-Za-z0-9]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";

/** SHA-256 of bytes as hex, using the platform's Web Crypto (Node and browsers). */
async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes.slice());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Decodes text bytes: UTF-8 (with or without BOM), UTF-16 with BOM, else Windows-1252. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\ufeff/, "");
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Decides the format from the extension, checking the content where the extension is missing or wrong. */
export function detectFormat(name: string, bytes: Uint8Array): DocFormat | null {
  const head = String.fromCharCode(...bytes.subarray(0, 8));
  if (head.startsWith("%PDF")) return "pdf";
  if (head.startsWith("{\\rtf")) return "rtf";
  const ext = extOf(name);
  if (head.startsWith("PK") && !EXT[ext]) {
    try {
      const files: ZipFiles = openZip(bytes);
      const mime = member(files, "mimetype") ?? "";
      if (mime.includes("opendocument.text")) return "odt";
      if (mime.includes("opendocument.presentation")) return "odp";
      if (mime.includes("epub")) return "epub";
      if (files["word/document.xml"]) return "docx";
      if (Object.keys(files).some((p) => p.startsWith("ppt/slides/"))) return "pptx";
    } catch {
      return null;
    }
  }
  return EXT[ext] ?? null;
}

/**
 * Reads one file.
 * @throws IngestError for an unsupported or damaged file, a file over the size limit, or a file with no text
 */
export async function readDocument(name: string, bytes: Uint8Array): Promise<SourceDocument> {
  if (bytes.length > MAX_FILE_BYTES) throw new IngestError(`${name} is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB`);
  if (bytes.length === 0) throw new IngestError(`${name} is empty`);
  const format = detectFormat(name, bytes);
  if (!format) {
    const legacy = LEGACY[extOf(name)];
    throw new IngestError(legacy ? `${name}: this old format cannot be read; save it as ${legacy} and try again` : `${name}: unsupported file type. Supported: ${SUPPORTED_EXTENSIONS.join(", ")}`);
  }
  let blocks: Block[] = [];
  let title = "";
  let pageCount: number | undefined;
  const warnings: string[] = [];
  try {
    switch (format) {
      case "pdf": {
        const r = await readPdf(bytes);
        ({ blocks, title } = r);
        pageCount = r.pages;
        warnings.push(...r.warnings);
        break;
      }
      case "docx": ({ blocks, title } = readDocx(openZip(bytes))); break;
      case "odt": ({ blocks, title } = readOdt(openZip(bytes))); break;
      case "pptx": {
        const r = readPptx(openZip(bytes));
        ({ blocks, title } = r);
        pageCount = r.slides;
        break;
      }
      case "odp": {
        const r = readOdp(openZip(bytes));
        ({ blocks, title } = r);
        pageCount = r.slides;
        break;
      }
      case "epub": ({ blocks, title } = readEpub(openZip(bytes))); break;
      case "html": ({ blocks, title } = htmlToBlocks(decodeText(bytes))); break;
      case "rtf": blocks = textToBlocks(rtfToText(decodeText(bytes))); break;
      case "md": {
        const note = cleanObsidian(decodeText(bytes));
        blocks = textToBlocks(note.text, { markdown: true });
        title = note.title ?? "";
        break;
      }
      case "txt": {
        if (bytes.subarray(0, 4096).includes(0) && !(bytes[0] === 0xff || bytes[0] === 0xfe)) throw new IngestError(`${name} looks like a binary file, not text`);
        blocks = textToBlocks(decodeText(bytes));
        break;
      }
    }
  } catch (e) {
    if (e instanceof IngestError) throw new IngestError(e.message.startsWith(name) ? e.message : `${name}: ${e.message}`);
    throw new IngestError(`${name}: could not be read (${e instanceof Error ? e.message : String(e)})`);
  }
  const sections = blocksToSections(blocks);
  if (sections.length === 0) throw new IngestError(`${name}: no text found`);
  const fallback = name.replace(/\.[^.]+$/, "");
  const firstHeading = sections.find((s) => s.heading && s.level === 1)?.heading;
  return {
    name, format, sections, sha256: await sha256Bytes(bytes), warnings,
    title: squash(title) || (format === "pdf" || format === "docx" || format === "odt" ? firstHeading : undefined) || fallback,
    ...(pageCount !== undefined ? { pageCount } : {}),
  };
}
