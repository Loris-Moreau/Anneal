/**
 * learn.ts: the study logic, with no UI: which cards to show now, how a typed answer maps to a rating, and the numbers
 * shown for a deck. It sits on the core packages (scheduler, queue, grading), so the browser app, the desktop app and the
 * command line all schedule identically.
 */
import { buildQueue, createScheduler, type Card, type CardState, type Deck, type Grade, type ReviewLog, type Scheduler } from "@anneal/core";

/** Daily study limits and the retention the scheduler aims for. */
export interface StudySettings {
  /** New cards introduced per day. Reviews that are due are never limited. */
  newPerDay: number;
  /** Probability of remembering a card when it comes due, from 0.70 to 0.99. Higher means more reviews. */
  retention: number;
}

/** Defaults: 20 new cards a day at 90% retention. */
export const DEFAULT_STUDY: StudySettings = { newPerDay: 20, retention: 0.9 };

/** Builds the scheduler for a retention target. */
export const makeScheduler = (retention: number): Scheduler => createScheduler({ requestRetention: retention });

/** Midnight at the start of the day of `d`, in the learner's time zone. */
export const startOfDay = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** How many cards were seen for the first time today. They count against the daily limit of new cards. */
export function introducedToday(states: ReadonlyMap<string, CardState>, now: Date): number {
  const from = startOfDay(now).toISOString();
  let n = 0;
  for (const s of states.values()) if (s.reps === 1 && (s.lastReview ?? "") >= from) n++;
  return n;
}

/** The cards to study now, reviews first. */
export interface Session {
  cards: Card[];
  due: number;
  fresh: number;
  /** Concepts whose prerequisites are not known yet, so their new cards wait. */
  lockedConcepts: number;
}

/** Works out today's session: reviews that are due, then new cards from unlocked concepts up to the daily limit. */
export function sessionFor(deck: Deck, states: ReadonlyMap<string, CardState>, now: Date, s: StudySettings): Session {
  const q = buildQueue({
    concepts: deck.concepts, cards: deck.cards, states, scheduler: makeScheduler(s.retention), now,
    newLimit: Math.max(0, s.newPerDay - introducedToday(states, now)),
  });
  return { cards: [...q.due, ...q.fresh], due: q.due.length, fresh: q.fresh.length, lockedConcepts: q.lockedConcepts.length };
}

/** The numbers shown for a deck. */
export interface DeckStats {
  total: number;
  /** Cards never seen. */
  unseen: number;
  /** Cards seen and due now. */
  due: number;
  /** Cards that are well remembered (stable). */
  learned: number;
}

/** Counts a deck's cards by study state. */
export function deckStats(deck: Deck, states: ReadonlyMap<string, CardState>, now: Date, s: StudySettings): DeckStats {
  const sched = makeScheduler(s.retention);
  let unseen = 0;
  let due = 0;
  let learned = 0;
  for (const c of deck.cards) {
    const st = states.get(c.id);
    if (!st) unseen++;
    else {
      if (st.due <= now.toISOString()) due++;
      if (sched.isStable(st, now)) learned++;
    }
  }
  return { total: deck.cards.length, unseen, due, learned };
}

/** The rating the scorer suggests for a graded answer: Again, Hard or Good. Null when nothing could decide. Easy is always the learner's choice. */
export function suggestedRating(g: Pick<Grade, "verdict" | "needsSelfRating">): 1 | 2 | 3 | null {
  if (g.needsSelfRating) return null;
  return g.verdict === "correct" ? 3 : g.verdict === "partial" ? 2 : g.verdict === "incorrect" ? 1 : null;
}

/** Who gets the credit for a rating: the automatic grader if the learner accepted its suggestion, else "override"; "self" if no grader decided. */
export function gradedBy(g: Pick<Grade, "tier" | "needsSelfRating"> | null, rating: number, suggested: number | null): ReviewLog["gradedBy"] {
  if (!g || g.needsSelfRating || g.tier === 0) return "self";
  return rating === suggested ? (`tier${g.tier}` as ReviewLog["gradedBy"]) : "override";
}
