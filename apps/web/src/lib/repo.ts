/**
 * repo.ts: getting decks onto this device: from the deck repository on GitHub (through the jsDelivr CDN) or from files.
 */
import { fetchDeck, fetchIndex, parseDeckFiles, resolveLatestTag, type DeckIndex, type Fetch, type IndexEntry } from "@anneal/core";
import type { DeckRecord } from "@anneal/store";
import type { RepoSettings } from "./settings";

/** The deck index of the repository, and the release it was read from. */
export interface LoadedIndex {
  index: DeckIndex;
  /** The tag the index was read at. Decks are downloaded at the same tag, so index and files always agree. */
  ref: string;
}

/**
 * Reads the repository's index at its latest release. If the release lookup fails (GitHub allows 60 anonymous requests per
 * hour), the main branch is used instead, which the CDN may serve up to 12 hours late.
 */
export async function loadIndex(repo: RepoSettings, f?: Fetch): Promise<LoadedIndex> {
  let ref = "main";
  try {
    ref = await resolveLatestTag(repo, f);
  } catch {
    /* fall back to main */
  }
  return { index: await fetchIndex({ ...repo, ref }, f), ref };
}

/** Downloads one deck at the given release and checks it against the index's hash. */
export async function downloadDeck(repo: RepoSettings, ref: string, entry: IndexEntry, f?: Fetch, now = new Date()): Promise<DeckRecord> {
  const deck = await fetchDeck({ ...repo, ref }, entry, f);
  return { deck, addedAt: now.toISOString(), origin: { kind: "registry", ref: `${repo.owner}/${repo.repo}@${ref}` } };
}

/** A file the learner picked: its name and text. */
export interface PickedFile {
  name: string;
  text: string;
}

/**
 * Builds a deck from the three files of a deck folder (meta.json, deck.jsonl, graph.json), however they are named in
 * the picker's folder. The hash inside meta.json is checked, so a damaged or edited deck is refused.
 * @throws with the names of missing files, or the parse error
 */
export function deckFromFiles(files: readonly PickedFile[], now = new Date()): DeckRecord {
  const by = new Map(files.map((f) => [f.name.split(/[\\/]/).pop()!, f.text]));
  const missing = ["meta.json", "deck.jsonl", "graph.json"].filter((n) => !by.has(n));
  if (missing.length) throw new Error(`A deck needs meta.json, deck.jsonl and graph.json. Missing: ${missing.join(", ")}.`);
  const deck = parseDeckFiles({ "meta.json": by.get("meta.json")!, "deck.jsonl": by.get("deck.jsonl")!, "graph.json": by.get("graph.json")! });
  return { deck, addedAt: now.toISOString(), origin: { kind: "file", ref: deck.meta.source.ref } };
}
