/**
 * readers-html.ts: HTML pages and RTF files.
 */
import { squash } from "./text";
import type { Block } from "./types";
import { all, parseHtml } from "./xml";

/** Elements whose text is never study material. */
const SKIP = new Set(["script", "style", "nav", "footer", "header", "aside", "noscript", "svg", "form", "button", "head"]);
/** Elements that hold one paragraph of text. */
const BLOCK = new Set(["p", "li", "blockquote", "dd", "dt", "pre", "figcaption", "caption"]);

/** Reads an HTML (or XHTML) document into blocks and a title. Headings h1-h6 become headings; table rows become paragraphs. */
export function htmlToBlocks(html: string): { blocks: Block[]; title: string } {
  const doc = parseHtml(html);
  const title = squash(all(doc, "title")[0]?.textContent ?? "");
  const blocks: Block[] = [];
  const walk = (el: Element): void => {
    const tag = el.tagName.toLowerCase();
    if (SKIP.has(tag)) return;
    const h = /^h([1-6])$/.exec(tag);
    if (h) {
      blocks.push({ kind: "heading", level: Number(h[1]), text: el.textContent ?? "" });
      return;
    }
    if (tag === "tr") {
      const cells = Array.from(el.children).map((c) => squash(c.textContent ?? "")).filter(Boolean);
      if (cells.length) blocks.push({ kind: "para", text: cells.join(" | ") });
      return;
    }
    if (BLOCK.has(tag) && !Array.from(el.children).some((c) => /^(p|ul|ol|table|blockquote|h[1-6])$/i.test(c.tagName))) {
      blocks.push({ kind: "para", text: el.textContent ?? "" });
      return;
    }
    const kids = Array.from(el.childNodes);
    let loose = "";
    for (const k of kids) {
      if (k.nodeType === 3) loose += k.textContent ?? "";
      else if (k.nodeType === 1) {
        if (loose.trim()) blocks.push({ kind: "para", text: loose });
        loose = "";
        walk(k as Element);
      }
    }
    if (loose.trim()) blocks.push({ kind: "para", text: loose });
  };
  const body = all(doc, "body")[0] ?? doc.documentElement;
  walk(body as Element);
  return { blocks, title };
}

/**
 * Converts RTF to plain text: drops font and style tables and other hidden groups, turns \par into paragraph breaks,
 * decodes \'hh bytes (Windows-1252) and \uN characters. Formatting is ignored.
 */
export function rtfToText(src: string): string {
  const win1252 = new TextDecoder("windows-1252");
  const out: string[] = [];
  const stack: { skip: boolean; uc: number }[] = [];
  let skip = false;
  let uc = 1;
  const SKIP_DEST = new Set(["fonttbl", "colortbl", "stylesheet", "info", "pict", "header", "footer", "headerl", "headerr", "footerl", "footerr", "footnote", "themedata", "colorschememapping", "datastore", "latentstyles", "generator", "listtable", "listoverridetable", "rsidtbl"]);
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (c === "{") {
      stack.push({ skip, uc });
      if (src[i + 1] === "\\" && src[i + 2] === "*") skip = true;
    } else if (c === "}") {
      const s = stack.pop();
      if (s) ({ skip, uc } = s);
    } else if (c === "\\") {
      const n = src[i + 1] ?? "";
      if (n === "'") {
        if (!skip) out.push(win1252.decode(Uint8Array.of(parseInt(src.slice(i + 2, i + 4), 16))));
        i += 3;
      } else if (/[a-zA-Z]/.test(n)) {
        const m = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(src.slice(i, i + 40))!;
        const word = m[1]!;
        const arg = m[2] !== undefined ? Number(m[2]) : undefined;
        i += m[0].length - 1;
        if (SKIP_DEST.has(word)) skip = true;
        else if (word === "uc" && arg !== undefined) uc = arg;
        else if (!skip) {
          if (word === "par" || word === "sect" || word === "page") out.push("\n\n");
          else if (word === "line") out.push("\n");
          else if (word === "tab" || word === "emspace" || word === "enspace") out.push(" ");
          else if (word === "u" && arg !== undefined) {
            out.push(String.fromCharCode(arg < 0 ? arg + 65536 : arg));
            i += uc; // skip the ASCII fallback characters
          }
        }
      } else {
        if (!skip) {
          if (n === "~") out.push(" ");
          else if (n === "_") out.push("-");
          else if ("\\{}".includes(n)) out.push(n);
        }
        i += 1;
      }
    } else if (!skip && c !== "\n" && c !== "\r") out.push(c);
  }
  return out.join("");
}
