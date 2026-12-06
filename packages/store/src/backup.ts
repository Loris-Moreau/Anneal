/**
 * backup.ts: validating and merging backups. Pure functions shared by every store.
 */
import { z } from "zod";
import { CardStateSchema, DeckSchema, ReviewLogSchema, type CardState } from "@anneal/core";
import { SECRET_PREFIX, type Backup, type ReviewRecord } from "./types";

/** Validates a backup file: decks, card states, reviews and settings. */
const BackupSchema = z.object({
  version: z.literal(1),
  exportedAt: z.string(),
  decks: z.array(z.object({ deck: DeckSchema, addedAt: z.string(), origin: z.object({ kind: z.enum(["registry", "file"]), ref: z.string() }) })),
  states: z.array(z.object({ deckId: z.string(), state: CardStateSchema })),
  reviews: z.array(ReviewLogSchema.extend({ deckId: z.string() })),
  settings: z.record(z.string(), z.unknown()),
});

/**
 * Checks that data is a backup, and returns it without secret settings.
 * @throws with the first problem found if it is not a valid backup
 */
export function parseBackup(data: unknown): Backup {
  const r = BackupSchema.safeParse(data);
  if (!r.success) throw new Error(`this is not an Anneal backup: ${r.error.issues[0]?.path.join(".") || "root"}: ${r.error.issues[0]?.message ?? "invalid"}`);
  return { ...(r.data as Backup), settings: Object.fromEntries(Object.entries(r.data.settings).filter(([k]) => !k.startsWith(SECRET_PREFIX))) };
}

/** Whichever card state was reviewed more recently; a state that was never reviewed loses to one that was. */
export function newerState(a: CardState, b: CardState): CardState {
  return (b.lastReview ?? "") > (a.lastReview ?? "") ? b : a;
}

/** Key that identifies a review, so importing the same backup twice does not duplicate it. */
export const reviewKey = (r: Pick<ReviewRecord, "deckId" | "cardId" | "reviewedAt">): string => `${r.deckId}|${r.cardId}|${r.reviewedAt}`;
