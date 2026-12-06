/**
 * Calibration.tsx: label answers by hand, then measure and tune the rubric scorer on them.
 *
 * The scorer decides, per key point, whether an answer covers it. Its thresholds are only trustworthy when measured
 * against human judgement, so this page has three parts: label answers (from your practice, or answers you write
 * yourself), look at the labeled set, and run a calibration that recommends thresholds you can apply.
 */
import { useState } from "react";
import type { CalibrationRun, LabelCandidate, LabelSet, WorkbenchApi } from "@anneal/workbench/shared";
import { messageOf, useAsync } from "../hooks";
import { Badge, ErrorBanner, Loading, Tabs } from "../ui";

/** The tabs of the calibration page. */
type Tab = "label" | "dataset" | "run";

/** Smallest labeled set a run accepts (the service enforces the same number). */
const MIN_LABELS = 10;

/** The Calibration page. */
export function Calibration({ api }: { api: WorkbenchApi }) {
  const [tab, setTab] = useState<Tab>("label");
  const labels = useAsync(() => api.listLabels(), [api]);
  const [set, setSet] = useState<LabelSet | null>(null);
  const current = set ?? labels.data;
  return (
    <>
      <h2>Calibration</h2>
      <p className="muted small">
        {current ? `${current.items.length} labeled answers.` : "Loading…"} Label answers, then run the calibration to find thresholds for the scorer. About 60 labeled answers across several questions give usable thresholds.
      </p>
      <Tabs<Tab>
        tabs={[
          { id: "label", label: "Label answers" },
          { id: "dataset", label: `Labeled set (${current?.items.length ?? 0})` },
          { id: "run", label: "Run calibration" },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === "label" && <LabelTab api={api} onSaved={setSet} />}
      {tab === "dataset" && (current ? <DatasetTab api={api} set={current} onChanged={setSet} /> : <Loading what="labels" />)}
      {tab === "run" && <RunTab api={api} size={current?.items.length ?? 0} />}
    </>
  );
}

/** What the form labels: a candidate from practice, or an answer the user is writing. */
interface Subject {
  key: string;
  deckId: string;
  cardId: string;
  prompt: string;
  reference: string;
  rubric: string[];
  answer: string;
  attemptId?: string;
}

/** One answer with a checkbox per key point. */
function LabelForm({ subject, onSave, onSkip }: { subject: Subject; onSave: (covered: boolean[]) => Promise<void>; onSkip?: () => void }) {
  const [covered, setCovered] = useState<boolean[]>(() => subject.rubric.map(() => false));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await onSave(covered);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }
  return (
    <section className="labelform" aria-label="Label this answer">
      <h4>Question</h4>
      <p>{subject.prompt}</p>
      <h4>Reference answer</h4>
      <p>{subject.reference}</p>
      <h4>The answer to judge</h4>
      <blockquote className="answerbox">{subject.answer}</blockquote>
      <h4>Does the answer cover each key point?</h4>
      <ul className="checklist">
        {subject.rubric.map((k, i) => (
          <li key={k}>
            <label>
              <input type="checkbox" checked={covered[i]} onChange={(e) => setCovered((c) => c.map((v, j) => (j === i ? e.target.checked : v)))} /> {k}
            </label>
          </li>
        ))}
      </ul>
      {error && <ErrorBanner message={error} />}
      <div className="actions">
        <button disabled={busy} onClick={save}>
          Save label
        </button>
        {onSkip && (
          <button disabled={busy} onClick={onSkip}>
            Skip
          </button>
        )}
      </div>
    </section>
  );
}

/** Labeling: the queue from practice, and a form to write your own answers. */
function LabelTab({ api, onSaved }: { api: WorkbenchApi; onSaved: (s: LabelSet) => void }) {
  const queue = useAsync(() => api.listLabelCandidates(), [api]);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [own, setOwn] = useState<Subject | null>(null);
  const next: LabelCandidate | undefined = queue.data?.find((c) => !skipped.has(c.id));

  const decks = useAsync(() => api.listDecks(), [api]);
  const [deckId, setDeckId] = useState("");
  const deck = useAsync(() => (deckId ? api.loadDeck(deckId) : Promise.resolve(null)), [api, deckId]);
  const [cardId, setCardId] = useState("");
  const [text, setText] = useState("");
  const card = deck.data?.deck.cards.find((c) => c.id === cardId);

  return (
    <>
      <h3>From your practice</h3>
      {queue.loading && <Loading what="answers" />}
      {queue.error && <ErrorBanner message={queue.error} />}
      {!queue.loading && !next && <p className="muted">No practice answers to label. Practise explanation cards in a deck's Practice tab, or write answers below.</p>}
      {next && (
        <LabelForm
          key={next.id}
          subject={{ key: next.id, deckId: next.deckId, cardId: next.cardId, prompt: next.prompt, reference: next.reference, rubric: next.rubric, answer: next.answer, attemptId: next.id.split("/")[2]! }}
          onSkip={() => setSkipped((s) => new Set(s).add(next.id))}
          onSave={async (covered) => {
            onSaved(await api.saveLabel({ deckId: next.deckId, cardId: next.cardId, answer: next.answer, covered, attemptId: next.id.split("/")[2]! }));
            queue.reload();
          }}
        />
      )}

      <h3>Write an answer yourself</h3>
      <p className="muted small">Good calibration data includes answers that are partly right or wrong in realistic ways. Write a few for each question.</p>
      <div className="form">
        <label>
          Deck
          <select value={deckId} onChange={(e) => { setDeckId(e.target.value); setCardId(""); setOwn(null); }}>
            <option value="">Choose a deck…</option>
            {decks.data?.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title}
              </option>
            ))}
          </select>
        </label>
        {deckId && (
          <label>
            Explanation card
            <select value={cardId} onChange={(e) => { setCardId(e.target.value); setOwn(null); }}>
              <option value="">Choose a card…</option>
              {deck.data?.deck.cards.filter((c) => c.rubric.length > 0).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.prompt.slice(0, 80)}
                </option>
              ))}
            </select>
          </label>
        )}
        {card && (
          <>
            <label>
              Your answer to write
              <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
            </label>
            <div className="actions">
              <button disabled={!text.trim()} onClick={() => setOwn({ key: `${card.id}:${text}`, deckId, cardId: card.id, prompt: card.prompt, reference: card.answer, rubric: card.rubric, answer: text.trim() })}>
                Label this answer
              </button>
            </div>
          </>
        )}
      </div>
      {own && (
        <LabelForm
          key={own.key}
          subject={own}
          onSave={async (covered) => {
            onSaved(await api.saveLabel({ deckId: own.deckId, cardId: own.cardId, answer: own.answer, covered }));
            setOwn(null);
            setText("");
          }}
        />
      )}
    </>
  );
}

/** The labeled set: its make-up, each item with a delete button, and an export. */
function DatasetTab({ api, set, onChanged }: { api: WorkbenchApi; set: LabelSet; onChanged: (s: LabelSet) => void }) {
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(await api.exportLabels());
      setMessage("Copied. Save it as a .jsonl file to use it with `anneal calibrate`.");
    } catch (e) {
      setError(messageOf(e));
    }
  }
  return (
    <>
      <p>
        Answers covering all key points: <strong>{set.truth.all}</strong> · some: <strong>{set.truth.some}</strong> · none: <strong>{set.truth.none}</strong>
      </p>
      <div className="actions">
        <button disabled={set.items.length === 0} onClick={copy}>
          Copy as JSON lines
        </button>
      </div>
      {message && <p role="status">{message}</p>}
      {error && <ErrorBanner message={error} />}
      {set.items.length === 0 ? (
        <p className="muted">Nothing labeled yet.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Question</th>
              <th>Answer</th>
              <th>Covered</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {set.items.map((i) => (
              <tr key={i.id}>
                <td>{i.prompt.slice(0, 70)}</td>
                <td className="small">{i.answer.slice(0, 90)}</td>
                <td>
                  <Badge tone={i.covered.every(Boolean) ? "good" : i.covered.some(Boolean) ? "warn" : "bad"}>
                    {i.covered.filter(Boolean).length}/{i.covered.length}
                  </Badge>
                </td>
                <td>
                  <button className="link" aria-label={`Delete label: ${i.answer.slice(0, 30)}`} onClick={async () => onChanged(await api.deleteLabel(i.id))}>
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

/** Formats a share from 0 to 1 as a percentage with one decimal. */
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

/** Running a calibration and applying its thresholds. */
function RunTab({ api, size }: { api: WorkbenchApi; size: number }) {
  const [scorer, setScorer] = useState<"lexical" | "local">("lexical");
  const [limits, setLimits] = useState({ maxFalseAccept: "0.02", maxFalseReject: "0.1", maxMisgrade: "0.1", minCoverage: "0.05" });
  const [run, setRun] = useState<CalibrationRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);

  async function go() {
    setBusy(true);
    setError(null);
    setRun(null);
    setApplied(false);
    try {
      setRun(await api.runCalibration(scorer, Object.fromEntries(Object.entries(limits).map(([k, v]) => [k, Number(v)]))));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    if (!run?.best) return;
    try {
      await api.applyCalibration({ covered: run.best.covered, missed: run.best.missed, contradiction: run.best.contradiction, confirmOnly: run.best.confirmOnly });
      setApplied(true);
    } catch (e) {
      setError(messageOf(e));
    }
  }
  return (
    <>
      <div className="form">
        <label>
          Scorer to measure
          <select value={scorer} onChange={(e) => setScorer(e.target.value as "lexical" | "local")}>
            <option value="lexical">Word overlap (no models; works in the packaged app)</option>
            <option value="local">Local models (only when started from source)</option>
          </select>
        </label>
        <div className="row-inputs">
          {(
            [["maxFalseAccept", "Most unearned credit"], ["maxFalseReject", "Most wrongly downgraded"], ["maxMisgrade", "Most misgraded"], ["minCoverage", "Least settled locally"]] as const
          ).map(([k, label]) => (
            <label key={k}>
              {label} (0 to 1)
              <input value={limits[k]} inputMode="decimal" onChange={(e) => setLimits((l) => ({ ...l, [k]: e.target.value }))} />
            </label>
          ))}
        </div>
        <div className="actions">
          <button disabled={busy || size < MIN_LABELS} onClick={go}>
            {busy ? "Measuring…" : "Run calibration"}
          </button>
          {size < MIN_LABELS && <span className="muted small">Label at least {MIN_LABELS} answers first.</span>}
        </div>
      </div>
      {error && <ErrorBanner message={error} />}
      {run && (
        <section aria-label="Calibration result">
          <h3>Result ({run.datasetSize} answers, {run.scorer === "lexical" ? "word overlap" : "local models"})</h3>
          {run.warnings.length > 0 && (
            <ul className="issues" aria-label="Warnings">
              {run.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          {run.best ? (
            <>
              <p>
                Recommended: covered at {run.best.covered}, contradiction at {run.best.contradiction}, {run.best.confirmOnly ? "confirm-only" : `missed below ${run.best.missed}`}. Settles {pct(run.best.settled)} of answers; unearned credit {pct(run.best.falseAccept)}, wrongly downgraded {pct(run.best.falseReject)}, misgraded {pct(run.best.misgrade)}.
              </p>
              <div className="actions">
                <button disabled={applied} onClick={apply}>
                  Use these thresholds
                </button>
                {applied && <span role="status">Applied. {run.scorer === "lexical" ? "Switch on the word-overlap check in Settings to use it." : "They apply when local models are on."}</span>}
              </div>
            </>
          ) : (
            <p className="note">No setting met the limits. Keep rating answers yourself, or label more answers.</p>
          )}
          <details>
            <summary>Full report</summary>
            <pre className="prompt">{run.report}</pre>
          </details>
        </section>
      )}
    </>
  );
}
