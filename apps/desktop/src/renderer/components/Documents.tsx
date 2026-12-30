/**
 * Documents.tsx: build a deck from your own documents (PDF, Word, OpenDocument, PowerPoint, EPUB, HTML, RTF, Markdown, text).
 *
 * Pick one or more files, see what they would become (concepts, where each comes from, the size of the card-writing
 * step), then generate a draft. Several documents make one deck. Private decks stay on this computer.
 */
import { useState } from "react";
import { OPEN_LICENSES } from "@anneal/core";
import type { DocumentFile, DocumentOptions, DocumentPreview, PrerequisiteMode, WorkbenchApi } from "@anneal/workbench/shared";
import type { AnnealBridge } from "../../shared/bridge";
import { formatBytes, plural } from "../format";
import { messageOf } from "../hooks";
import { useJob } from "../job";
import { Badge, ErrorBanner } from "../ui";
import { JobPanel } from "./JobPanel";

/** Props of the documents page: the API, the bridge (events and file picker), and navigation. */
interface Props {
  api: WorkbenchApi;
  bridge: Pick<AnnealBridge, "onEvent" | "pickFiles">;
  onOpenDraft: (id: string) => void;
  onOpenSettings: () => void;
}

/** Most notes drawn in the picker at once; the filter narrows a large vault. */
const MAX_SHOWN = 300;

/** The notes that match the filter (case-insensitive, on the path), at most MAX_SHOWN. */
const shownNotes = (notes: readonly DocumentFile[], filter: string): DocumentFile[] => notes.filter((n) => n.name.toLowerCase().includes(filter.trim().toLowerCase())).slice(0, MAX_SHOWN);

/** The "From documents" page. */
export function Documents({ api, bridge, onOpenDraft, onOpenSettings }: Props) {
  const [files, setFiles] = useState<DocumentFile[]>([]);
  const [title, setTitle] = useState("");
  const [license, setLicense] = useState("private");
  const [llm, setLlm] = useState(true);
  const [prerequisites, setPrerequisites] = useState<PrerequisiteMode>("model");
  const [maxConcepts, setMaxConcepts] = useState("");
  const [cardsPerConcept, setCardsPerConcept] = useState("");
  const [chunkWords, setChunkWords] = useState("");
  const [preview, setPreview] = useState<DocumentPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { job, running, start, cancel } = useJob(api, bridge);
  const [vaultNotes, setVaultNotes] = useState<DocumentFile[] | null>(null);
  const [filter, setFilter] = useState("");
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());

  const options = (): DocumentOptions => ({
    files: files.map((f) => f.path), title: title.trim(), license, llm,
    // "model" needs the model: without it, fall back to reading order.
    prerequisites: !llm && prerequisites === "model" ? "sequence" : prerequisites,
    ...(maxConcepts ? { maxConcepts: Number(maxConcepts) } : {}),
    ...(cardsPerConcept ? { cardsPerConcept: Number(cardsPerConcept) } : {}),
    ...(chunkWords ? { maxChunkWords: Number(chunkWords) } : {}),
  });

  async function add() {
    try {
      const picked = await bridge.pickFiles();
      if (picked.length === 0) return;
      setFiles((cur) => [...cur, ...picked.filter((p) => !cur.some((c) => c.path === p.path))]);
      setTitle((t) => t || picked[0]!.name.replace(/\.[^.]+$/, ""));
      setPreview(null);
    } catch (e) {
      setError(messageOf(e));
    }
  }

  /** Lists the notes of the Obsidian vault set in Settings, for picking. */
  async function openVault() {
    setError(null);
    try {
      setVaultNotes(await api.listVaultNotes());
      setChosen(new Set());
      setFilter("");
    } catch (e) {
      setError(messageOf(e));
    }
  }

  /** Adds the chosen notes to the document list. */
  function addChosen() {
    const picked = (vaultNotes ?? []).filter((n) => chosen.has(n.path));
    setFiles((cur) => [...cur, ...picked.filter((p) => !cur.some((c) => c.path === p.path))]);
    setTitle((t) => t || "Notes from my vault");
    setPreview(null);
    setVaultNotes(null);
  }

  async function makePreview() {
    setPreviewing(true);
    setPreview(null);
    setError(null);
    try {
      setPreview(await api.previewDocuments(options()));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setPreviewing(false);
    }
  }

  const ready = files.length > 0 && title.trim() !== "";
  return (
    <>
      <h2>Deck from documents</h2>
      <div className="form">
        <div className="actions">
          <button onClick={add}>Add documents…</button>
          <button onClick={openVault}>Add Obsidian notes…</button>
          <span className="muted small">PDF, Word (.docx), OpenDocument (.odt, .odp), PowerPoint (.pptx), EPUB, HTML, RTF, Markdown, text. Several files make one deck.</span>
        </div>
        {vaultNotes && (
          <section className="vaultpicker" aria-label="Obsidian notes">
            <div className="actions">
              <input aria-label="Filter notes" placeholder={`Filter ${vaultNotes.length} notes`} value={filter} onChange={(e) => setFilter(e.target.value)} />
              <button onClick={() => setChosen(new Set([...chosen, ...shownNotes(vaultNotes, filter).map((n) => n.path)]))}>Select shown</button>
              <button disabled={chosen.size === 0} onClick={addChosen}>
                Add selected ({chosen.size})
              </button>
              <button className="link" onClick={() => setVaultNotes(null)}>
                Close
              </button>
            </div>
            <ul className="filelist" aria-label="Vault notes">
              {shownNotes(vaultNotes, filter).map((n) => (
                <li key={n.path}>
                  <label>
                    <input type="checkbox" checked={chosen.has(n.path)} onChange={(e) => setChosen((c) => (e.target.checked ? new Set(c).add(n.path) : new Set([...c].filter((x) => x !== n.path))))} /> {n.name}{" "}
                    <span className="muted small">{formatBytes(n.bytes)}</span>
                  </label>
                </li>
              ))}
            </ul>
            {vaultNotes.length === 0 && <p className="muted">No Markdown notes found in the vault.</p>}
          </section>
        )}
        {files.length > 0 && (
          <ul className="filelist" aria-label="Documents">
            {files.map((f) => (
              <li key={f.path}>
                {f.name} <span className="muted small">{formatBytes(f.bytes)}</span>{" "}
                <button
                  className="link"
                  aria-label={`Remove ${f.name}`}
                  onClick={() => {
                    setFiles((cur) => cur.filter((c) => c.path !== f.path));
                    setPreview(null);
                  }}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <label>
          Deck title
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="For example: Cell biology course" />
        </label>
        <label>
          Who may use this content
          <select value={license} onChange={(e) => setLicense(e.target.value)}>
            <option value="private">Private: stays on this computer, cannot be published</option>
            {OPEN_LICENSES.map((l) => (
              <option key={l} value={l}>
                Open license: {l}
              </option>
            ))}
          </select>
        </label>
        <label className="inline">
          <input type="checkbox" checked={llm} onChange={(e) => setLlm(e.target.checked)} /> Write understanding cards with the model (uses your API quota)
        </label>
        <label>
          Concept links
          <select value={!llm && prerequisites === "model" ? "sequence" : prerequisites} onChange={(e) => setPrerequisites(e.target.value as PrerequisiteMode)}>
            <option value="model" disabled={!llm}>
              Let the model propose them (one extra call)
            </option>
            <option value="sequence">Each concept needs the one before it in the same file</option>
            <option value="none">None</option>
          </select>
        </label>
        <div className="row-inputs">
          <label>
            Max concepts
            <input aria-label="Max concepts" inputMode="numeric" value={maxConcepts} placeholder="40" onChange={(e) => setMaxConcepts(e.target.value.replace(/\D/g, ""))} />
          </label>
          <label>
            Cards per concept
            <input aria-label="Cards per concept" inputMode="numeric" value={cardsPerConcept} placeholder="from settings" onChange={(e) => setCardsPerConcept(e.target.value.replace(/\D/g, ""))} />
          </label>
          <label>
            Words per concept
            <input aria-label="Words per concept" inputMode="numeric" value={chunkWords} placeholder="900" onChange={(e) => setChunkWords(e.target.value.replace(/\D/g, ""))} />
          </label>
        </div>
        <div className="actions">
          <button disabled={!ready || previewing || running} onClick={makePreview}>
            {previewing ? "Reading…" : "Preview (no cost)"}
          </button>
          <button disabled={!ready || running} onClick={() => start(() => api.startDocumentGeneration(options()))}>
            Generate deck
          </button>
          {running && (
            <button disabled={!job.jobId} onClick={() => void cancel()}>
              Cancel
            </button>
          )}
        </div>
      </div>

      {error && <ErrorBanner message={error} />}
      {preview && <PreviewView preview={preview} />}
      <JobPanel job={job} onOpenDraft={onOpenDraft} onOpenSettings={onOpenSettings} />
    </>
  );
}

/** What the documents would become. */
function PreviewView({ preview: p }: { preview: DocumentPreview }) {
  return (
    <section aria-label="Preview">
      <h3>
        {plural(p.documents.length, "document")}, {plural(p.concepts.length, "concept")}, {p.words} words
      </h3>
      {p.errors.length > 0 && (
        <ul className="issues" aria-label="Files that could not be read">
          {p.errors.map((e) => (
            <li key={e.message}>{e.message}</li>
          ))}
        </ul>
      )}
      <table className="table">
        <thead>
          <tr>
            <th>File</th>
            <th>Format</th>
            <th>Sections</th>
            <th>Words</th>
            <th>Pages</th>
            <th>Concepts</th>
          </tr>
        </thead>
        <tbody>
          {p.documents.map((d, i) => (
            <tr key={`${d.name}-${i}`}>
              <td>
                {d.name}
                {d.warnings.map((w) => (
                  <div key={w} className="muted small">
                    {w}
                  </div>
                ))}
              </td>
              <td>{d.format}</td>
              <td>{d.sections}</td>
              <td>{d.words}</td>
              <td>{d.pages ?? "—"}</td>
              <td>{d.concepts}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {p.warnings.length > 0 && (
        <ul className="small muted" aria-label="Notes">
          {p.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <h4>Concepts</h4>
      <table className="table">
        <thead>
          <tr>
            <th>Concept</th>
            <th>From</th>
            <th>Words</th>
            <th>Tokens</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {p.concepts.map((c) => (
            <tr key={c.id}>
              <td>{c.title}</td>
              <td className="small">{c.locator}</td>
              <td>{c.words}</td>
              <td>{c.tokens || "—"}</td>
              <td>{c.note ?? c.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {p.llm ? (
        <>
          <p>
            Writing cards: {plural(p.llm.calls, "call")}, about {p.llm.estimatedInputTokens} input tokens.
          </p>
          {p.llm.firstPrompt && (
            <details>
              <summary>First prompt that would be sent</summary>
              <pre className="prompt">{p.llm.firstPrompt.system + "\n\n" + p.llm.firstPrompt.user}</pre>
            </details>
          )}
        </>
      ) : (
        <p className="muted">Model cards are off: the result is a concept skeleton without cards.</p>
      )}
      {p.draftExists && <p className="note">A draft with this title exists. Generating replaces its cards but keeps your decisions for cards that did not change.</p>}
      <Badge tone="info">nothing was sent anywhere</Badge>
    </section>
  );
}
