/** Decks.tsx: the decks on this device, with what is due in each. */
import { deckStats, type DeckStats } from "../lib/learn";
import { loadSettings } from "../lib/settings";
import { useApp } from "../context";
import { useAsync } from "../lib/hooks";

/** Props of the deck list: navigation, and a key that forces a reload. */
interface Props {
  onOpen: (id: string) => void;
  onStudy: (id: string) => void;
  onAdd: () => void;
  /** Changing this reloads the list. */
  refreshKey: number;
}

/** One row per deck: due reviews, unseen cards and well-learned cards, with Study and Open. */
export function Decks({ onOpen, onStudy, onAdd, refreshKey }: Props) {
  const { store, now } = useApp();
  const rows = useAsync(async () => {
    const settings = await loadSettings(store);
    return Promise.all((await store.listDecks()).map(async (r) => ({ rec: r, stats: deckStats(r.deck, await store.getStates(r.deck.meta.id), now(), settings.study) as DeckStats })));
  }, [store, refreshKey]);

  if (rows.loading) return <p className="muted">Loading…</p>;
  if (rows.error) return <p role="alert" className="error">{rows.error}</p>;
  if (!rows.data?.length)
    return (
      <p className="muted">
        No decks yet.{" "}
        <button className="link" onClick={onAdd}>
          Add some
        </button>
        .
      </p>
    );
  return (
    <ul className="decks" aria-label="Your decks">
      {rows.data.map(({ rec, stats }) => (
        <li key={rec.deck.meta.id}>
          <div>
            <button className="link title" onClick={() => onOpen(rec.deck.meta.id)}>
              {rec.deck.meta.title}
            </button>
            <div className="muted small">
              {stats.total} cards · {stats.due} due · {stats.unseen} new · {stats.learned} well learned
            </div>
          </div>
          <button disabled={stats.due + Math.min(stats.unseen, 1) === 0} onClick={() => onStudy(rec.deck.meta.id)}>
            Study{stats.due > 0 ? ` (${stats.due} due)` : ""}
          </button>
        </li>
      ))}
    </ul>
  );
}
