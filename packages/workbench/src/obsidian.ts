/**
 * obsidian.ts: connecting to an Obsidian vault.
 *
 * Export writes a deck into the vault as ordinary notes: one per concept with [[links]] to the concepts it needs (so
 * Obsidian's own graph shows the deck), the cards in the format the Spaced Repetition plugin reads, and an index note.
 * Everything goes under one folder, `Anneal/<deck>`, and every note carries `anneal: true` in its front matter. Anneal
 * never overwrites or deletes a note without that marker, so your own notes are safe even if names collide.
 * Import lists the vault's notes so the user can pick some to build a deck from (see ingest, which understands the syntax).
 */
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { Card, Concept, Deck } from "@anneal/core";
import { ghostLabel, type DocumentFile } from "./shared";

/** Folder in the vault that holds everything Anneal writes. */
export const EXPORT_FOLDER = "Anneal";

/** What an export did. */
export interface ExportResult {
  /** The folder the notes were written to. */
  folder: string;
  /** Notes in the deck, including the index. */
  notes: number;
  created: number;
  updated: number;
  /** Earlier notes of this deck that no longer belong to it and were removed. */
  removed: number;
  /** Notes that were not written, with the reason (for example a note of yours has the same name). */
  skipped: { name: string; reason: string }[];
}

/** True if `dir` is an Obsidian vault: it has an `.obsidian` folder. */
export async function isObsidianVault(dir: string | null): Promise<boolean> {
  if (!dir) return false;
  try {
    return (await stat(join(dir, ".obsidian"))).isDirectory();
  } catch {
    return false;
  }
}

/** A file or folder name that is safe on Windows, macOS and Linux, and in Obsidian links. */
export function safeName(title: string, fallback = "Untitled"): string {
  const n = title.replace(/:\s/g, " - ").replace(/[\\/:*?"<>|#^[\]]/g, "-").replace(/\s+/g, " ").replace(/^[.\s-]+|[.\s]+$/g, "").slice(0, 100).trim();
  return n || fallback;
}

/** Marker every note we write starts with. Used to recognise our notes later. */
const MARKER = "---\nanneal: true\n";

/** Front matter shared by all notes of a deck. Values are quoted so titles with colons stay valid YAML. */
function front(deck: Deck, extra: Record<string, string | boolean>): string {
  const q = (s: string) => JSON.stringify(s);
  return `${MARKER}anneal_deck: ${q(deck.meta.id)}\n${Object.entries(extra).map(([k, v]) => `${k}: ${typeof v === "boolean" ? v : q(v)}`).join("\n")}\nsource: ${q(deck.meta.source.ref)}\nlicense: ${q(deck.meta.license)}\ntags: [anneal]\n---\n`;
}

/** One card in the Spaced Repetition plugin's formats: a cloze as ==highlight==, short cards as question::answer, others multi-line. */
export function renderCard(card: Card): string {
  const flat = (s: string) => s.replace(/\s*\n\s*/g, " ").trim();
  if (card.type === "cloze" && /\[\.\.\.\]|_{3,}/.test(card.prompt)) return `${flat(card.prompt).replace(/\[\.\.\.\]|_{3,}/, `==${flat(card.answer)}==`)} #flashcard`;
  if (card.rubric.length === 0 && !/\n/.test(card.prompt + card.answer)) return `${flat(card.prompt)}::${flat(card.answer)} #flashcard`;
  const points = card.rubric.length ? `\n\nKey points:\n${card.rubric.map((k) => `- ${flat(k)}`).join("\n")}` : "";
  return `#flashcard\n${card.prompt.trim()}\n?\n${card.answer.trim()}${points}`;
}

/** Orders concepts so prerequisites come first (ties keep the deck's order); concepts in a cycle keep their place. */
function inOrder(concepts: readonly Concept[]): Concept[] {
  const ids = new Set(concepts.map((c) => c.id));
  const done = new Set<string>();
  const out: Concept[] = [];
  const visit = (c: Concept, path: Set<string>) => {
    if (done.has(c.id) || path.has(c.id)) return;
    path.add(c.id);
    for (const p of c.prerequisites) {
      const pc = concepts.find((x) => x.id === p);
      if (pc && ids.has(p)) visit(pc, path);
    }
    done.add(c.id);
    out.push(c);
  };
  for (const c of concepts) visit(c, new Set());
  return out;
}

/** The notes of a deck as [file name without extension, content] pairs, the index note first. */
export function renderDeckNotes(deck: Deck): [string, string][] {
  const used = new Set<string>();
  const unique = (base: string) => {
    let n = base;
    for (let i = 2; used.has(n.toLowerCase()); i++) n = `${base} ${i}`;
    used.add(n.toLowerCase());
    return n;
  };
  const hub = unique(safeName(deck.meta.title, "Deck"));
  const names = new Map<string, string>();
  const ordered = inOrder(deck.concepts);
  for (const c of ordered) names.set(c.id, unique(safeName(c.title, "Concept")));
  const link = (id: string, label?: string) => {
    const known = names.get(id);
    if (known) return `[[${known}|${label ?? deck.concepts.find((c) => c.id === id)!.title}]]`;
    const g = ghostLabel(id); // not in this deck: a plain link, which resolves to the note of that name in another deck if there is one
    return `[[${safeName(g)}]]`;
  };

  const notes: [string, string][] = [];
  notes.push([hub, `${front(deck, { anneal_hub: true })}# ${deck.meta.title}\n\n${deck.cards.length} cards in ${deck.concepts.length} concepts. Source: ${deck.meta.source.ref} (${deck.meta.license}).\n\n## Concepts\n\n${ordered.map((c) => `- ${link(c.id)}`).join("\n")}\n`]);
  for (const c of ordered) {
    const cards = deck.cards.filter((k) => k.conceptId === c.id);
    const needs = c.prerequisites.length ? `**Needs:** ${c.prerequisites.map((p) => link(p)).join(", ")}\n\n` : "";
    notes.push([names.get(c.id)!, `${front(deck, { anneal_concept: c.id })}# ${c.title}\n\n${needs}Part of [[${hub}]].\n\n## Cards\n\n${cards.length ? cards.map(renderCard).join("\n\n") : "_No cards yet._"}\n`]);
  }
  return notes;
}

/** True if the text starts with our marker. */
const isOurs = (text: string) => text.startsWith(MARKER);

/**
 * Writes a deck into the vault under `Anneal/<deck>`. Notes are created or updated; notes of this deck that are no
 * longer part of it are removed. A file without our marker is never touched.
 * @throws if `vault` is not an Obsidian vault
 */
export async function exportDeckToVault(vault: string, deck: Deck): Promise<ExportResult> {
  if (!(await isObsidianVault(vault))) throw new Error("This folder is not an Obsidian vault (it has no .obsidian folder). Choose your vault folder in Settings.");
  const folder = join(vault, EXPORT_FOLDER, safeName(deck.meta.title, deck.meta.id));
  await mkdir(folder, { recursive: true });
  const result: ExportResult = { folder, notes: 0, created: 0, updated: 0, removed: 0, skipped: [] };
  const written = new Set<string>();
  for (const [name, content] of renderDeckNotes(deck)) {
    const file = join(folder, `${name}.md`);
    result.notes++;
    let existing: string | null = null;
    try {
      existing = await readFile(file, "utf8");
    } catch {
      /* new note */
    }
    if (existing !== null && !isOurs(existing)) {
      result.skipped.push({ name, reason: "a note of yours has this name; it was left alone" });
      continue;
    }
    await writeFile(`${file}.tmp`, content);
    await rename(`${file}.tmp`, file);
    written.add(`${name}.md`);
    if (existing === null) result.created++;
    else if (existing !== content) result.updated++;
  }
  for (const f of await readdir(folder)) {
    if (!f.endsWith(".md") || written.has(f)) continue;
    const text = await readFile(join(folder, f), "utf8");
    if (isOurs(text) && text.includes(`anneal_deck: ${JSON.stringify(deck.meta.id)}`)) {
      await rm(join(folder, f));
      result.removed++;
    }
  }
  return result;
}

/** Most notes listed from a vault. Larger vaults are cut off here to keep the picker usable. */
export const MAX_VAULT_NOTES = 5000;

/** Lists the vault's Markdown notes (not hidden folders, not the folder Anneal writes to), sorted by path. */
export async function listVaultNotes(vault: string): Promise<DocumentFile[]> {
  if (!(await isObsidianVault(vault))) throw new Error("This folder is not an Obsidian vault (it has no .obsidian folder). Choose your vault folder in Settings.");
  const out: DocumentFile[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (out.length >= MAX_VAULT_NOTES) return;
      if (e.name.startsWith(".")) continue;
      const path = join(dir, e.name);
      if (e.isDirectory()) {
        if (dir === vault && e.name === EXPORT_FOLDER) continue; // our own notes are not source material
        await walk(path);
      } else if (e.isFile() && e.name.toLowerCase().endsWith(".md")) out.push({ path, name: relative(vault, path).split(sep).join("/"), bytes: (await stat(path)).size });
    }
  };
  await walk(vault);
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
