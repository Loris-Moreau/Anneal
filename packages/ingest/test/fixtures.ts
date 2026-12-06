/** Builds small documents of every format in memory, so the readers are tested on real container structure. */
import { strToU8, zipSync } from "fflate";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const zip = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));

/** A .docx. Paragraph entries are text, or [styleId, text]; a table is { table: rows }. */
export function docx(items: (string | [string, string] | { table: string[][] })[], title?: string): Uint8Array {
  const body = items.map((it) => {
    if (typeof it === "string") return `<w:p><w:r><w:t>${esc(it)}</w:t></w:r></w:p>`;
    if (Array.isArray(it)) return `<w:p><w:pPr><w:pStyle w:val="${it[0]}"/></w:pPr><w:r><w:t>${esc(it[1])}</w:t></w:r></w:p>`;
    return `<w:tbl>${it.table.map((r) => `<w:tr>${r.map((c) => `<w:tc><w:p><w:r><w:t>${esc(c)}</w:t></w:r></w:p></w:tc>`).join("")}</w:tr>`).join("")}</w:tbl>`;
  }).join("");
  return zip({
    "[Content_Types].xml": '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    "word/document.xml": `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
    "word/styles.xml": '<?xml version="1.0"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:styleId="Heading2"><w:name w:val="heading 2"/></w:style><w:style w:styleId="Titre1"><w:name w:val="heading 1"/></w:style></w:styles>',
    ...(title ? { "docProps/core.xml": `<?xml version="1.0"?><cp:coreProperties xmlns:cp="x" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title></cp:coreProperties>` } : {}),
  });
}

const ODF_NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0"';

/** An .odt. Entries: ["h", level, text], ["p", text], ["li", text], ["table", rows], ["raw", xml]. */
type OdtItem = ["h", number, string] | ["p" | "li" | "raw", string] | ["table", string[][]];
export function odt(items: OdtItem[], title?: string): Uint8Array {
  const body = items.map((it) => {
    if (it[0] === "h") return `<text:h text:outline-level="${it[1]}">${esc(it[2])}</text:h>`;
    if (it[0] === "p") return `<text:p>${esc(it[1])}</text:p>`;
    if (it[0] === "li") return `<text:list><text:list-item><text:p>${esc(it[1])}</text:p></text:list-item></text:list>`;
    if (it[0] === "raw") return it[1];
    return `<table:table>${(it[1] as string[][]).map((r) => `<table:table-row>${r.map((c) => `<table:table-cell><text:p>${esc(c)}</text:p></table:table-cell>`).join("")}</table:table-row>`).join("")}</table:table>`;
  }).join("");
  return zip({
    mimetype: "application/vnd.oasis.opendocument.text",
    "content.xml": `<?xml version="1.0"?><office:document-content ${ODF_NS}><office:body><office:text>${body}</office:text></office:body></office:document-content>`,
    ...(title ? { "meta.xml": `<?xml version="1.0"?><office:document-meta ${ODF_NS} xmlns:dc="http://purl.org/dc/elements/1.1/"><office:meta><dc:title>${esc(title)}</dc:title></office:meta></office:document-meta>` } : {}),
  });
}

/** An .odp: each slide has a title and body lines. */
export function odp(slides: { title?: string; lines: string[] }[]): Uint8Array {
  const pages = slides.map((s, i) => `<draw:page draw:name="page${i + 1}">${s.title ? `<draw:frame presentation:class="title"><draw:text-box><text:p>${esc(s.title)}</text:p></draw:text-box></draw:frame>` : ""}<draw:frame presentation:class="outline"><draw:text-box>${s.lines.map((l) => `<text:p>${esc(l)}</text:p>`).join("")}</draw:text-box></draw:frame></draw:page>`).join("");
  return zip({ mimetype: "application/vnd.oasis.opendocument.presentation", "content.xml": `<?xml version="1.0"?><office:document-content ${ODF_NS}><office:body><office:presentation>${pages}</office:presentation></office:body></office:document-content>` });
}

/** A .pptx: slides with a title, body paragraphs, optional notes. Slides are written out of order to test sorting. */
export function pptx(slides: { title?: string; lines: string[]; notes?: string; slideNumber?: string }[]): Uint8Array {
  const A = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
  const sp = (ph: string | null, lines: string[]) => `<p:sp><p:nvSpPr><p:nvPr>${ph ? `<p:ph type="${ph}"/>` : ""}</p:nvPr></p:nvSpPr><p:txBody>${lines.map((l) => `<a:p><a:r><a:t>${esc(l)}</a:t></a:r></a:p>`).join("")}</p:txBody></p:sp>`;
  const files: Record<string, string> = {};
  slides.forEach((s, i) => {
    const n = i + 1;
    files[`ppt/slides/slide${n}.xml`] = `<?xml version="1.0"?><p:sld ${A}><p:cSld><p:spTree>${s.title ? sp("title", [s.title]) : ""}${sp(null, s.lines)}${s.slideNumber ? sp("sldNum", [s.slideNumber]) : ""}</p:spTree></p:cSld></p:sld>`;
    if (s.notes) {
      files[`ppt/slides/_rels/slide${n}.xml.rels`] = `<?xml version="1.0"?><Relationships xmlns="r"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${n}.xml"/></Relationships>`;
      files[`ppt/notesSlides/notesSlide${n}.xml`] = `<?xml version="1.0"?><p:notes ${A}><p:cSld><p:spTree>${sp(null, [s.notes])}</p:spTree></p:cSld></p:notes>`;
    }
  });
  return zip(files);
}

/** An .epub with chapters (each an XHTML body) listed in the given spine order. */
export function epub(chapters: { id: string; body: string }[], title = "Book"): Uint8Array {
  const files: Record<string, string> = {
    mimetype: "application/epub+zip",
    "META-INF/container.xml": '<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>',
    "OEBPS/content.opf": `<?xml version="1.0"?><package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>${esc(title)}</dc:title></metadata><manifest><item id="nav" href="nav.xhtml" properties="nav"/>${chapters.map((c) => `<item id="${c.id}" href="text/${c.id}.xhtml"/>`).join("")}</manifest><spine><itemref idref="nav"/>${[...chapters].reverse().reverse().map((c) => `<itemref idref="${c.id}"/>`).join("")}</spine></package>`,
    "OEBPS/nav.xhtml": "<html><body><nav><p>Contents</p></nav></body></html>",
  };
  for (const c of chapters) files[`OEBPS/text/${c.id}.xhtml`] = `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body>${c.body}</body></html>`;
  return zip(files);
}

/** A text PDF. Each line has text, font size and optional explicit y. Lines are placed top to bottom with 1.4 line spacing unless `gap` is given. */
export function pdf(pages: { lines: { text: string; size?: number; gap?: number }[] }[]): Uint8Array {
  const objs: string[] = [];
  const add = (s: string) => objs.push(s) && objs.length;
  const catalog = add("");
  const pagesObj = add("");
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const kids: number[] = [];
  for (const page of pages) {
    let y = 760;
    const ops = page.lines.map((l) => {
      const size = l.size ?? 11;
      y -= l.gap ?? size * 1.4;
      return `BT /F1 ${size} Tf 72 ${y.toFixed(1)} Td (${l.text.replace(/[\\()]/g, "\\$&")}) Tj ET`;
    }).join("\n");
    const content = add(`<< /Length ${ops.length} >>\nstream\n${ops}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return strToU8(out);
}

export const bytes = (s: string) => strToU8(s);
