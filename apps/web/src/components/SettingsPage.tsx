/** SettingsPage.tsx: study limits, the deck repository, the optional LLM judge, and backups. */
import { useState } from "react";
import { PROVIDERS, providerById } from "@anneal/llm";
import { parseBackup } from "@anneal/store";
import { getKey, loadSettings, saveSettings, setKey, type Settings } from "../lib/settings";
import { useApp } from "../context";
import { downloadText, messageOf, useAsync } from "../lib/hooks";

/** Loads the settings, then shows the form. */
export function SettingsPage({ onChanged }: { onChanged: () => void }) {
  const { store } = useApp();
  const initial = useAsync(async () => ({ settings: await loadSettings(store), key: await getKey(store) }), [store]);
  if (initial.loading) return <p className="muted">Loading…</p>;
  if (!initial.data) return <p role="alert" className="error">{initial.error}</p>;
  return <Form initial={initial.data.settings} hasKey={!!initial.data.key} onChanged={onChanged} />;
}

/** The settings form, with its own state for each field. */
function Form({ initial, hasKey, onChanged }: { initial: Settings; hasKey: boolean; onChanged: () => void }) {
  const { store } = useApp();
  const [newPerDay, setNewPerDay] = useState(String(initial.study.newPerDay));
  const [retention, setRetention] = useState(String(initial.study.retention));
  const [owner, setOwner] = useState(initial.repo.owner);
  const [repo, setRepo] = useState(initial.repo.repo);
  const [provider, setProvider] = useState(initial.llm.provider);
  const [baseUrl, setBaseUrl] = useState(initial.llm.baseUrl);
  const [model, setModel] = useState(initial.llm.model);
  const [useJudge, setUseJudge] = useState(initial.llm.useJudge);
  const [key, setKeyText] = useState("");
  const [keySet, setKeySet] = useState(hasKey);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"merge" | "replace">("merge");

  async function save() {
    setError(null);
    setMessage(null);
    try {
      await saveSettings(store, { study: { newPerDay: Number(newPerDay), retention: Number(retention) }, repo: { owner, repo }, llm: { provider, baseUrl, model, useJudge } });
      if (key.trim()) {
        await setKey(store, key);
        setKeySet(true);
        setKeyText("");
      }
      setMessage("Saved.");
      onChanged();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  async function removeKey() {
    await setKey(store, "");
    setKeySet(false);
    setMessage("Key removed.");
  }

  async function exportData() {
    downloadText(`anneal-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(await store.exportBackup()));
    setMessage("Backup downloaded. It contains your decks, progress and settings, but not your API key.");
  }

  async function importData(file: File | undefined) {
    if (!file) return;
    setError(null);
    try {
      const r = await store.importBackup(parseBackup(JSON.parse(await file.text())), mode);
      setMessage(`Restored ${r.decks} deck(s), ${r.states} card state(s) and ${r.reviews} new review(s).`);
      onChanged();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  async function keepData() {
    const ok = await navigator.storage?.persist?.();
    setMessage(ok ? "The browser will keep your data." : "The browser did not promise to keep your data. Download a backup now and then.");
  }

  return (
    <>
      <h2>Settings</h2>
      <div className="form">
        <h3>Study</h3>
        <label>
          New cards per day
          <input value={newPerDay} inputMode="numeric" onChange={(e) => setNewPerDay(e.target.value)} />
        </label>
        <label>
          Target retention (0.70 to 0.99): higher means more reviews
          <input value={retention} inputMode="decimal" onChange={(e) => setRetention(e.target.value)} />
        </label>

        <h3>Deck repository</h3>
        <div className="row-inputs">
          <label>
            GitHub owner
            <input value={owner} onChange={(e) => setOwner(e.target.value)} />
          </label>
          <label>
            Repository
            <input value={repo} onChange={(e) => setRepo(e.target.value)} />
          </label>
        </div>

        <h3>Answer checking with a model (optional)</h3>
        <p className="muted small">The model is asked only about typed answers that string matching cannot settle. Your key is stored in this browser and sent only to the provider. Use a key with a spending limit.</p>
        <label className="inline">
          <input type="checkbox" checked={useJudge} onChange={(e) => setUseJudge(e.target.checked)} /> Let a model judge my typed answers
        </label>
        <label>
          Provider
          <select value={provider} onChange={(e) => setProvider(e.target.value)}>
            {PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        {providerById(provider)?.keyUrl && <p className="small muted">Create a key at {providerById(provider)!.keyUrl}</p>}
        <label>
          Base URL (empty = the provider's standard address)
          <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={providerById(provider)?.baseUrl || "https://your-server/v1"} />
        </label>
        <label>
          Model id
          <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="copy a current id from your provider" />
        </label>
        <label>
          API key
          <input type="password" autoComplete="off" value={key} onChange={(e) => setKeyText(e.target.value)} placeholder={keySet ? "a key is stored: type to replace it" : "paste your key"} />
        </label>
        <div className="actions">
          <button onClick={save}>Save</button>
          {keySet && <button onClick={removeKey}>Remove stored key</button>}
        </div>

        <h3>Your data</h3>
        <div className="actions">
          <button onClick={exportData}>Download a backup</button>
          <button onClick={keepData}>Ask the browser to keep my data</button>
        </div>
        <label>
          Restore from a backup file
          <select value={mode} onChange={(e) => setMode(e.target.value as "merge" | "replace")}>
            <option value="merge">Merge with what is here (newer progress wins)</option>
            <option value="replace">Replace everything here</option>
          </select>
        </label>
        <input type="file" accept=".json" aria-label="Backup file" onChange={(e) => void importData(e.target.files?.[0])} />
      </div>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" className="error">{error}</p>}
    </>
  );
}
