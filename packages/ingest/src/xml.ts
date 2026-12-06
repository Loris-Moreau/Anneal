/**
 * xml.ts: reading zip containers and XML parts, for the Office, OpenDocument and EPUB readers.
 */
import { unzipSync } from "fflate";
import { DOMParser, parseHTML } from "linkedom";
import { IngestError } from "./types";

/** Files of a zip archive by path. */
export type ZipFiles = Record<string, Uint8Array>;

/** Opens a zip archive. @throws IngestError if the bytes are not a zip (a damaged or password-protected file) */
export function openZip(bytes: Uint8Array): ZipFiles {
  try {
    return unzipSync(bytes);
  } catch {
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
