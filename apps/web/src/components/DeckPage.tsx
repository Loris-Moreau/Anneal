/** DeckPage.tsx: one deck: its numbers, its concept graph, and the way to study or remove it. */
import { useMemo, useState } from "react";
import { ConceptGraph, type NodeTone } from "@anneal/ui";
import { deckStats, makeScheduler } from "../lib/learn";
import { loadSettings } from "../lib/settings";
import { useApp } from "../context";
import { messageOf, useAsync } from "../lib/hooks";

/** Props of the deck page: the deck id and navigation. */
interface Props {
  id: string;
  onBack: () => void;
  onStudy: () => void;
  onRemoved: () => void;
}

/** Shows the deck with its graph coloured by how well each concept is known. */
export function DeckPage({ id, onBack, onStudy, onRemoved }: Props) {
  const { store, now } = useApp();
  const data = useAsync(async () => {
    const rec = await store.getDeck(id);
    if (!rec) throw new Error("This deck is no longer on this device.");
    return { rec, states: await store.getStates(id), settings: await loadSettings(store) };
  }, [store, id]);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const view = useMemo(() => {
    if (!data.data) return null;
    const { rec, states, settings } = data.data;
    const sched = makeScheduler(settings.study.retention);
    const t = now();
    const per = new Map<string, { total: number; learned: number }>();
    for (const c of rec.deck.cards) {
      const p = per.get(c.conceptId) ?? { total: 0, learned: 0 };
      p.total++;
      const st = states.get(c.id);
      if (st && sched.isStable(st, t)) p.learned++;
      per.set(c.conceptId, p);
    }
    const captions: Record<string, string> = {};
    const tones: Record<string, NodeTone> = {};
    for (const c of rec.deck.concepts) {
      const p = per.get(c.id) ?? { total: 0, learned: 0 };
      captions[c.id] = `${p.learned}/${p.total} learned`;
      tones[c.id] = p.total > 0 && p.learned === p.total ? "good" : p.learned > 0 ? "info" : "neutral";
    }
    return { rec, stats: deckStats(rec.deck, states, t, settings.study), captions, tones };
  }, [data.data, now]);

  async function remove() {
    if (!view || !window.confirm(`Remove "${view.rec.deck.meta.title}" and your progress in it from this device?`)) return;
    try {
      await store.deleteDeck(id);
      onRemoved();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  if (data.loading) return <p className="muted">Loading…</p>;
  if (data.error || !view) return <p role="alert" className="error">{data.error}</p>;
  const { rec, stats } = view;
  const concept = rec.deck.concepts.find((c) => c.id === selected);
  return (
    <>
      <button className="link" onClick={onBack}>
        ← My decks
      </button>
      <h2>{rec.deck.meta.title}</h2>
      <p className="muted small">
        {stats.total} cards · {stats.due} due · {stats.unseen} new · {stats.learned} well learned · {rec.deck.meta.license} · from {rec.origin.ref}
      </p>
      <div className="actions">
        <button onClick={onStudy}>Study</button>
        <button onClick={remove}>Remove from this device</button>
      </div>
      {error && <p role="alert" className="error">{error}</p>}
      <h3>Concepts</h3>
      <p className="muted small">A concept's new cards unlock when the concepts it needs are well learned.</p>
      <ConceptGraph nodes={rec.deck.concepts} selectedId={selected} onSelect={setSelected} captions={view.captions} tones={view.tones} />
      {concept && (
        <p>
          <strong>{concept.title}</strong>: needs {concept.prerequisites.length ? concept.prerequisites.map((p) => rec.deck.concepts.find((c) => c.id === p)?.title ?? p).join(", ") : "nothing"}.
        </p>
      )}
    </>
  );
}
