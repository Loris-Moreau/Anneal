/** AddDecks.tsx: get decks from the deck repository, or from files on this device. */
import { useState } from "react";
import { searchIndex } from "@anneal/core";
import { downloadDeck, deckFromFiles, loadIndex, type LoadedIndex } from "../lib/repo";
import { loadSettings } from "../lib/settings";
import { useApp } from "../context";
import { messageOf } from "../lib/hooks";

/** The two ways to add decks. */
type Tab = "repo" | "files";

/** Two ways to add decks. Adding a deck that is already here updates its content and keeps your progress. */
export function AddDecks({ onChanged }: { onChanged: () => void }) {
  const { store, now, fetch } = useApp();
  const [tab, setTab] = useState<Tab>("repo");
  const [loaded, setLoaded] = useState<LoadedIndex | null>(null);
  const [query, setQuery] = useState("");
  const [owned, setOwned] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refreshOwned() {
    setOwned(Object.fromEntries((await store.listDecks()).map((r) => [r.deck.meta.id, r.deck.meta.sha256])));
  }

  async function loadList() {
    setBusy("list");
    setError(null);
    try {
      const { repo } = await loadSettings(store);
      setLoaded(await loadIndex(repo, fetch as never));
      await refreshOwned();
    } catch (e) {
      setError(`Could not load the deck list: ${messageOf(e)}`);
    } finally {
      setBusy(null);
    }
  }

  async function add(id: string) {
    if (!loaded) return;
    setBusy(id);
    setError(null);
    setMessage(null);
    try {
      const { repo } = await loadSettings(store);
      const entry = loaded.index.decks.find((d) => d.id === id)!;
      const rec = await downloadDeck(repo, loaded.ref, entry, fetch as never, now());
      await store.putDeck(rec);
      await refreshOwned();
      setMessage(`Added "${rec.deck.meta.title}".`);
      onChanged();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }

  async function fromFiles(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    setMessage(null);
    try {
      const rec = deckFromFiles(await Promise.all([...files].map(async (f) => ({ name: f.name, text: await f.text() }))), now());
      await store.putDeck(rec);
      setMessage(`Added "${rec.deck.meta.title}".`);
      onChanged();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  const shown = loaded ? (query.trim() ? searchIndex(loaded.index, query) : loaded.index.decks) : [];
  return (
    <>
      <h2>Add decks</h2>
      <div role="tablist" className="tabs">
        {(["repo", "files"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "tab tab-active" : "tab"} onClick={() => setTab(t)}>
            {t === "repo" ? "From the deck repository" : "From files"}
          </button>
        ))}
      </div>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {tab === "repo" && (
        <>
          <div className="actions">
            <button disabled={busy === "list"} onClick={loadList}>
              {loaded ? "Reload the list" : "Load the list"}
            </button>
            {loaded && <input aria-label="Search decks" placeholder="Search by title, topic or id" value={query} onChange={(e) => setQuery(e.target.value)} />}
          </div>
          {loaded && shown.length === 0 && <p className="muted">No deck matches.</p>}
          <ul className="decks" aria-label="Available decks">
            {shown.map((d) => (
              <li key={d.id}>
                <div>
                  <strong>{d.title}</strong>
                  <div className="muted small">
                    {d.cardCount} cards · {d.license} · {d.id}
                  </div>
                </div>
                <button disabled={busy === d.id} onClick={() => add(d.id)}>
                  {owned[d.id] === undefined && !(d.id in owned) ? "Add" : owned[d.id] === d.sha256 ? "Re-download" : "Update"}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {tab === "files" && (
        <>
          <p className="muted small">Choose the three files of a deck folder together: meta.json, deck.jsonl and graph.json.</p>
          <input type="file" multiple aria-label="Deck files" accept=".json,.jsonl" onChange={(e) => void fromFiles(e.target.files)} />
        </>
      )}
    </>
  );
}
