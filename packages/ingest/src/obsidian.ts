/**
 * obsidian.ts: turning an Obsidian note into plain Markdown that the reader understands.
 *
 * Obsidian adds syntax on top of Markdown: front matter, [[wiki links]], ![[embeds]], ==highlights==, callouts, %%comments%%,
 * #tags and block ids. None of it is study material, so it is reduced to the words a reader would see.
 */

/** A cleaned note. */
export interface CleanedNote {
  text: string;
  /** The `title:` of the front matter, if there is one. */
  title?: string;
}

/** Splits off YAML front matter (between "---" lines at the very top). */
function frontMatter(src: string): { body: string; title?: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(src);
  if (!m) return { body: src };
  const t = /^title:\s*(.+?)\s*$/m.exec(m[1]!)?.[1]?.replace(/^["']|["']$/g, "");
  return { body: src.slice(m[0].length), ...(t ? { title: t } : {}) };
}

/** Text a wiki link shows: its alias if it has one, else the note name (with the heading it points at, if any). */
function linkText(target: string): string {
  const [ref = "", alias] = target.split("|");
  if (alias?.trim()) return alias.trim();
  const [note = "", heading] = ref.split("#");
  const h = heading && !heading.startsWith("^") ? heading.trim() : "";
  return [note.trim(), h].filter(Boolean).join(": ");
}

/**
 * Cleans a note. Front matter and comments are removed; links, highlights and callouts keep their words; embeds,
 * tags-only lines and block ids disappear; task-list boxes lose their box.
 */
export function cleanObsidian(src: string): CleanedNote {
  const { body, title } = frontMatter(src.replace(/\r\n?/g, "\n"));
  let t = body
    .replace(/%%[\s\S]*?%%/g, "") // comments
    .replace(/!\[\[[^\]]*\]\]/g, "") // embeds
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1") // images keep their alt text
    .replace(/\[\[([^\]]+)\]\]/g, (_m, target: string) => linkText(target))
    .replace(/==([^=\n]+)==/g, "$1") // highlights
    .replace(/\[\^[^\]]+\](?!:)/g, "") // footnote references
    .replace(/[ \t]+\^[A-Za-z0-9-]+[ \t]*$/gm, ""); // block ids at the end of a line
  t = t
    .split("\n")
    .map((line) => {
      const callout = /^>\s*\[!([\w-]+)\][+-]?\s*(.*)$/.exec(line);
      if (callout) return callout[2]!.trim() || callout[1]!.charAt(0).toUpperCase() + callout[1]!.slice(1);
      return line.replace(/^>\s?/, "").replace(/^(\s*[-*+]\s+)\[[ xX]\]\s+/, "$1");
    })
    .filter((line) => !/^\s*(#[\p{L}\p{N}_/-]+\s*)+$/u.test(line)) // lines holding only tags
    .join("\n")
    .replace(/(^|\s)#([\p{L}\p{N}_/-]*\p{L}[\p{L}\p{N}_/-]*)/gu, "$1$2"); // inline tags keep their word
  return { text: t, ...(title ? { title } : {}) };
}
