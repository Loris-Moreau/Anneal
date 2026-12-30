/** ObsidianExport.tsx: the button that writes a deck into your Obsidian vault, and what it reports. */
import { useState } from "react";
import type { ObsidianExport as Result, WorkbenchApi } from "@anneal/workbench/shared";
import { messageOf } from "../hooks";
import { ErrorBanner } from "../ui";

/** Props of the export button: the API, the deck, and which copy of it to export. */
interface Props {
  api: WorkbenchApi;
  deckId: string;
  /** Which copy to export: the published deck, or the approved cards of a draft. */
  source: "published" | "draft";
}

/** Exports on click and shows the outcome: counts, notes that were left alone, and any error (for example no vault set). */
export function ObsidianExport({ api, deckId, source }: Props) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await api.exportToObsidian(deckId, source));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button disabled={busy} onClick={run} title="Writes notes with [[links]] and flashcards into the vault set in Settings">
        {busy ? "Exporting…" : "Export to Obsidian"}
      </button>
      {error && <ErrorBanner message={error} />}
      {result && (
        <p role="status" className="small">
          Wrote {result.notes} notes to {result.folder}: {result.created} new, {result.updated} updated, {result.removed} removed.
          {result.skipped.length > 0 && <> Left alone: {result.skipped.map((s) => s.name).join(", ")} (a note of yours has that name).</>}
        </p>
      )}
    </>
  );
}
