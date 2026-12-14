/**
 * xml.ts: reading zip containers and XML parts, for the Office, OpenDocument and EPUB readers.
 */
import { unzipSync } from "fflate";
import { DOMParser, parseHTML } from "linkedom";
import { IngestError } from "./types";

/** Files of a zip archive by path. */
export type ZipFiles = Record<string, Uint8Array>;

/** Limits on what a zip may unpack to, so a tiny hostile file cannot fill memory ("zip bomb"). */
export interface ZipLimits {
  maxEntries: number;
  /** Largest single member, uncompressed. */
  maxFileBytes: number;
  /** All members together, uncompressed. */
  maxTotalBytes: number;
}

/** Generous for real documents (a 100 MB deck of slides unpacks to a few hundred MB), far below what would hurt. */
export const DEFAULT_ZIP_LIMITS: ZipLimits = { maxEntries: 10_000, maxFileBytes: 200 * 1024 * 1024, maxTotalBytes: 500 * 1024 * 1024 };

/**
 * Opens a zip archive. The declared sizes of the members are checked before anything is unpacked.
 * @throws IngestError if the bytes are not a zip (damaged or password-protected) or the archive would unpack to too much
 */
export function openZip(bytes: Uint8Array, limits: ZipLimits = DEFAULT_ZIP_LIMITS): ZipFiles {
  let entries = 0;
  let total = 0;
  try {
    return unzipSync(bytes, {
      filter(file) {
        entries++;
        total += file.originalSize;
        if (entries > limits.maxEntries || file.originalSize > limits.maxFileBytes || total > limits.maxTotalBytes) throw new IngestError("the file unpacks to far more data than a document should hold");
        return true;
      },
    });
  } catch (e) {
    if (e instanceof IngestError) throw e;
    throw new IngestError("the file is damaged, encrypted, or not the format its name says");
  }
}

/** The text of an archive member, or null when it is missing. */
export function member(files: ZipFiles, path: string): string | null {
  const f = files[path];
  return f ? new TextDecoder("utf-8").decode(f) : null;
}

/** Parses an XML part. Entities and namespaces are handled by the parser; tag names keep their prefix ("w:p"). */
export function parseXml(text: string): Document {
  return new DOMParser().parseFromString(text, "text/xml") as unknown as Document;
}

/** Parses an HTML or XHTML document. */
export function parseHtml(text: string): Document {
  return parseHTML(text).document as unknown as Document;
}

/** Child elements of a node (no text nodes). */
export function elementChildren(node: Element): Element[] {
  return Array.from(node.childNodes).filter((n): n is Element => n.nodeType === 1);
}

/** All descendant elements with this tag name, in document order. */
export function all(node: Document | Element, tag: string): Element[] {
  return Array.from(node.getElementsByTagName(tag));
}

/** An attribute value, or undefined. */
export function attr(el: Element | undefined, name: string): string | undefined {
  return el?.getAttribute(name) ?? undefined;
}
