/**
 * Study.tsx: a study session.
 *
 * Shows each card's prompt only. You can type an answer and have it checked (string match, then the LLM judge if you set
 * one up), or just reveal the answer. Either way you finish by rating the card Again, Hard, Good or Easy, and that rating
 * schedules the next review. The suggested rating is highlighted but never forced. A card rated Again returns once more
 * at the end of the session.
 */
import { useEffect, useRef, useState } from "react";
import { gradeAnswer, type Card, type CardState, type Grade } from "@anneal/core";
import type { DeckRecord } from "@anneal/store";
import { gradedBy, makeScheduler, sessionFor, suggestedRating } from "../lib/learn";
import { makeJudge } from "../lib/judge";
import { getKey, loadSettings, type Settings } from "../lib/settings";
import { useApp } from "../context";
import { messageOf } from "../lib/hooks";

/** The four ratings: number and label. Again 1, Hard 2, Good 3, Easy 4. */
const RATINGS = [[1, "Again"], [2, "Hard"], [3, "Good"], [4, "Easy"]] as const;
/** Display text of each verdict. */
const VERDICT: Record<string, string> = { correct: "Correct", partial: "Partly correct", incorrect: "Incorrect", uncertain: "Not settled" };

/** Everything a session needs once the deck has loaded: the deck, the settings, and the cards to study. */
interface Loaded {
  rec: DeckRecord;
  settings: Settings;
  queue: Card[];
}

/** A study session over one deck. */
export function Study({ id, onDone }: { id: string; onDone: () => void }) {
  const { store, now, fetch } = useApp();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [index, setIndex] = useState(0);
  const [queue, setQueue] = useState<Card[]>([]);
  const [answer, setAnswer] = useState("");
  const [grade, setGrade] = useState<Grade | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState(0);
  const states = useRef(new Map<string, CardState>());
  const requeued = useRef(new Set<string>());
  const judge = useRef<ReturnType<typeof makeJudge>>(null);

  useEffect(() => {
    let current = true;
    (async () => {
      const rec = await store.getDeck(id);
      if (!rec) throw new Error("This deck is no longer on this device.");
      const settings = await loadSettings(store);
      states.current = await store.getStates(id);
      judge.current = makeJudge(settings.llm, await getKey(store), fetch);
      const cards = sessionFor(rec.deck, states.current, now(), settings.study).cards;
      if (current) {
        setLoaded({ rec, settings, queue: cards });
        setQueue(cards);
      }
    })().catch((e: unknown) => current && setError(messageOf(e)));
    return () => {
      current = false;
    };
  }, [store, id, now, fetch]);

  const card = queue[index];
  const suggested = grade ? suggestedRating(grade) : null;
  const next = () => {
    setAnswer("");
    setGrade(null);
    setRevealed(false);
    setError(null);
    setIndex((i) => i + 1);
  };

  async function check() {
    if (!card) return;
    setBusy(true);
    setError(null);
    try {
      setGrade(await gradeAnswer(card, answer, judge.current ? { judge: judge.current } : {}, { allowLlm: !!judge.current }));
      setRevealed(true);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function rate(rating: 1 | 2 | 3 | 4) {
    if (!card || !loaded) return;
    setBusy(true);
    setError(null);
    try {
      const sched = makeScheduler(loaded.settings.study.retention);
      const t = now();
      const before = states.current.get(card.id) ?? sched.newState(card.id, t);
      const { state, log } = sched.review(before, rating, t, { gradedBy: gradedBy(grade, rating, suggested) });
      await store.recordReview(id, state, log); // state and log are saved together
      states.current.set(card.id, state);
      setReviewed((n) => n + 1);
      if (rating === 1 && !requeued.current.has(card.id)) {
        requeued.current.add(card.id);
        setQueue((q) => [...q, card]);
      }
      next();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  if (!loaded) return error ? <p role="alert" className="error">{error}</p> : <p className="muted">Loading…</p>;
  if (!card)
    return (
      <section aria-label="Session complete">
        <h2>{loaded.rec.deck.meta.title}</h2>
        <p>{reviewed === 0 ? "Nothing to study right now." : `Session complete: ${reviewed} review${reviewed === 1 ? "" : "s"}.`}</p>
        <button onClick={onDone}>Back</button>
      </section>
    );
  return (
    <section aria-label="Study">
      <p className="muted small">
        {loaded.rec.deck.meta.title} · card {Math.min(index + 1, queue.length)} of {queue.length}
      </p>
      <p className="question">{card.prompt}</p>
      <textarea aria-label="Your answer" rows={3} value={answer} disabled={revealed} placeholder="Type your answer (optional)" onChange={(e) => setAnswer(e.target.value)} />
      {!revealed && (
        <div className="actions">
          <button disabled={!answer.trim() || busy} onClick={check}>
            {busy ? "Checking…" : "Check my answer"}
          </button>
          <button disabled={busy} onClick={() => setRevealed(true)}>
            Show the answer
          </button>
        </div>
      )}
      {error && <p role="alert" className="error">{error}</p>}
      {revealed && (
        <div className="result">
          {grade && (
            <p>
              <strong>{VERDICT[grade.verdict]}</strong>
              {grade.tier > 0 && <span className="muted small"> · decided by {["", "string match", "rubric scorer", "LLM judge"][grade.tier]}</span>}
              {grade.explanation && <span className="small"> · {grade.explanation}</span>}
            </p>
          )}
          {grade?.missing?.length ? <ul className="small">{grade.missing.map((m) => <li key={m}>Missing: {m}</li>)}</ul> : null}
          <h4>Answer</h4>
          <p>{card.answer}</p>
          {card.rubric.length > 0 && (
            <ol className="small">
              {card.rubric.map((k) => (
                <li key={k}>{k}</li>
              ))}
            </ol>
          )}
          <p className="muted small">How well did you remember it?</p>
          <div className="actions">
            {RATINGS.map(([r, label]) => (
              <button key={r} disabled={busy} className={r === suggested ? "suggested" : undefined} onClick={() => rate(r)}>
                {label}
                {r === suggested ? " (suggested)" : ""}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
