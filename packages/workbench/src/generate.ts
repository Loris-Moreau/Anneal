/**
 * generate.ts: producing a draft deck from a Wikipedia page.
 *
 * The pipeline is the same one the CLI runs: fetch the page, build the deterministic deck (@anneal/wiki), optionally
 * add LLM cards (@anneal/llm), and save the result as a draft. Nothing here touches the deck repo.
 * The Generator keeps the last fetched pages in memory so "Plan" followed by "Generate" fetches only once.
 */
import { CancelledError, enrichDeck, inferPrerequisites, type ChatClient, type EnrichReport } from "@anneal/llm";
import { fileCache } from "@anneal/llm/node";
import { buildDocumentDeck, IngestError, readDocument, type SourceDocument } from "@anneal/ingest";
import { basename } from "node:path";
import { buildDeck, conceptPassage, parsePage, type FetchedPage, type ParsedPage } from "@anneal/wiki";
import { join } from "node:path";
import { DraftStore } from "./drafts";
import { decksFolder, readDeckFiles, repoHasDecksFolder } from "./library";
import type { ConceptPlan, DocumentOptions, DocumentPreview, DraftReports, DraftSummary, GenerateOptions, GenerationPlan, JobEvent } from "./shared";

/** A job event before the service stamps it with the job id. */
export type GeneratorEvent = JobEvent extends infer E ? (E extends unknown ? Omit<E, "jobId"> : never) : never;

/** Everything the generator needs from the outside world, so tests can replace all of it. */
export interface GeneratorContext {
  /** Fetches a Wikipedia page (HTML + revision). */
  fetchPage(title: string): Promise<FetchedPage>;
  /** Creates the model client from the current settings. Rejects with a helpful message if the LLM is not configured. */
  createClient(): Promise<ChatClient>;
  /** Folder for cached model output, so re-running a page costs nothing. */
  llmCacheDir: string;
  drafts: DraftStore;
  /** The deck repo folder, or null when unset. Used only to tell whether a deck is already published. */
  repo(): Promise<string | null>;
  /** Defaults for max concepts and cards per concept when the options do not specify them. */
  defaults(): Promise<{ maxConcepts: number; cardsPerConcept: number }>;
  /** Clock for the page cache, replaceable in tests. */
  now?(): number;
  /** Reads a picked document. */
  readFile?(path: string): Promise<Uint8Array>;
  /** True for paths the user picked in the file dialog. Documents outside that set are never read. */
  isApproved?(path: string): boolean;
}

/** Default number of concepts sent to the model for a document deck (books are long). */
const DOC_DEFAULT_MAX_CONCEPTS = 40;

/** Maps the license choice to deck metadata: "private" stays on this computer. */
const licenseFields = (license: string) => (license === "private" ? { license: "all-rights-reserved", localOnly: true } : { license, localOnly: false });

/** Most pages kept for reuse at once. A page and its card candidates can be large, so the oldest is dropped beyond this. */
const MAX_CACHED_PAGES = 8;

/** How long a fetched page is reused for planning and generating. */
const PAGE_TTL_MS = 10 * 60 * 1000;

/** A fetched, parsed and deterministically built page, ready for planning or running. */
interface Prepared {
  page: ParsedPage;
  built: ReturnType<typeof buildDeck>;
}

/** Fetches, parses and builds pages; plans and runs generation. */
export class Generator {
  private cache = new Map<string, { at: number; value: Prepared }>();

  constructor(private readonly ctx: GeneratorContext) {}

  /** Fetch + parse + deterministic build, reusing a recent result for the same page and build options. */
  private async prepare(o: GenerateOptions): Promise<Prepared> {
    const key = JSON.stringify([o.title.trim().toLowerCase(), !!o.includeHistory, !!o.includeProofs]);
    const now = this.ctx.now?.() ?? Date.now();
    const hit = this.cache.get(key);
    if (hit && now - hit.at < PAGE_TTL_MS) return hit.value;
    const fetched = await this.ctx.fetchPage(o.title.trim());
    const page = parsePage(fetched.html, { title: fetched.title, ...(fetched.revision ? { revision: fetched.revision } : {}) });
    const built = buildDeck(page, { includeHistory: !!o.includeHistory, includeProofs: !!o.includeProofs });
    const value = { page, built };
    this.cache.set(key, { at: now, value });
    while (this.cache.size > MAX_CACHED_PAGES) this.cache.delete(this.cache.keys().next().value!); // oldest first
    return value;
  }

  /** Options for enrichDeck shared by the plan and the run, so the plan describes exactly what the run will do. */
  private async enrichOptions(o: GenerateOptions, p: Prepared) {
    const d = await this.ctx.defaults();
    return {
      pageTitle: p.page.title,
      passagesFor: (id: string) => conceptPassage(p.page, id, { includeHistory: !!o.includeHistory, includeProofs: !!o.includeProofs }),
      cardsPerConcept: o.cardsPerConcept ?? d.cardsPerConcept,
      maxConcepts: o.maxConcepts ?? d.maxConcepts,
    };
  }

  /**
   * Describes what generating would do: how many deterministic cards, and (with the LLM) which concepts would be
   * sent, with token estimates and the first prompt. Calls no model and writes nothing.
   */
  async plan(o: GenerateOptions): Promise<GenerationPlan> {
    const p = await this.prepare(o);
    const { deck, report } = p.built;
    const id = deck.meta.id;
    const repo = await this.ctx.repo();
    let published = false;
    if (repo && (await repoHasDecksFolder(repo))) {
      try {
        await readDeckFiles(join(decksFolder(repo), id));
        published = true;
      } catch {
        published = false;
      }
    }
    const plan: GenerationPlan = {
      title: p.page.title,
      ...(p.page.revision ? { revision: p.page.revision } : {}),
      deterministic: { cards: deck.cards.length, concepts: deck.concepts.length, counts: { ...report.counts }, warnings: report.warnings, rejectedSentences: report.rejected.length },
      draftExists: (await this.ctx.drafts.load(id)) !== null,
      published,
    };
    if (o.llm) {
      const { report: er } = await enrichDeck(deck, null, await this.enrichOptions(o, p));
      const concepts: ConceptPlan[] = er.concepts.map((c) => ({
        id: c.id, passageWords: c.passageWords, estimatedTokens: c.estimatedTokens, status: c.status, ...(c.note ? { note: c.note } : {}),
      }));
      plan.llm = {
        calls: er.prompts.length,
        estimatedInputTokens: er.concepts.reduce((n, c) => n + c.estimatedTokens, 0),
        concepts,
        ...(er.prompts[0] ? { firstPrompt: er.prompts[0] } : {}),
      };
    }
    return plan;
  }

  /**
   * Runs a generation and saves the result as a draft, reporting progress through `emit`.
   * Finished LLM concepts stay in the cache if the run is cancelled, so running again continues cheaply.
   * @throws CancelledError when `signal` aborts; any other error from fetching, the model client, or saving
   */
  async run(o: GenerateOptions, emit: (e: GeneratorEvent) => void, signal: AbortSignal): Promise<DraftSummary> {
    const stop = () => {
      if (signal.aborted) throw new CancelledError();
    };
    emit({ type: "stage", stage: "fetch", message: `Fetching "${o.title.trim()}" from Wikipedia` });
    const p = await this.prepare(o);
    stop();
    emit({ type: "stage", stage: "build", message: `${p.built.deck.cards.length} deterministic cards in ${p.built.deck.concepts.length} concepts` });

    let deck = p.built.deck;
    let enrich: EnrichReport | undefined;
    if (o.llm) {
      emit({ type: "stage", stage: "llm", message: "Writing understanding cards with the model" });
      const client = await this.ctx.createClient();
      const out = await enrichDeck(deck, client, {
        ...(await this.enrichOptions(o, p)),
        cache: fileCache(this.ctx.llmCacheDir),
        signal,
        onProgress: (message) => emit({ type: "log", message }),
      });
      deck = out.deck;
      enrich = out.report;
    }
    stop();

    emit({ type: "stage", stage: "save", message: "Saving the draft" });
    const reports: DraftReports = {
      counts: { ...p.built.report.counts },
      warnings: p.built.report.warnings,
      rejectedSentences: p.built.report.rejected.length,
      ...(enrich
        ? {
            llm: {
              added: enrich.added, calls: enrich.calls, promptTokens: enrich.promptTokens, completionTokens: enrich.completionTokens,
              concepts: enrich.concepts.map((c) => ({ id: c.id, status: c.status, added: c.added, rejected: c.rejected.length, ...(c.note ? { note: c.note } : {}) })),
            },
          }
        : {}),
    };
    const draft = await this.ctx.drafts.create(deck, reports);
    emit({ type: "done", draftId: draft.id });
    return this.ctx.drafts.summarize(draft);
  }

  /** Reads the picked files. Unreadable files are reported, not fatal, unless none can be read. */
  private async loadDocuments(paths: readonly string[]): Promise<{ docs: SourceDocument[]; errors: { name: string; message: string }[] }> {
    const docs: SourceDocument[] = [];
    const errors: { name: string; message: string }[] = [];
    for (const path of paths) {
      const name = basename(path);
      try {
        if (this.ctx.isApproved && !this.ctx.isApproved(path)) throw new IngestError(`${name}: this file was not chosen with the file picker`);
        docs.push(await readDocument(name, await (this.ctx.readFile ?? defaultRead)(path)));
      } catch (e) {
        errors.push({ name, message: e instanceof IngestError ? e.message : `${name}: ${e instanceof Error ? e.message : String(e)}` });
      }
    }
    if (docs.length === 0) throw new Error(errors.length ? errors.map((e) => e.message).join("\n") : "Choose at least one document.");
    return { docs, errors };
  }

  /** Reads the documents, cuts them into concepts, and (with the model on) sizes the card-writing step. Calls no model. */
  async previewDocuments(o: DocumentOptions): Promise<DocumentPreview> {
    if (!o.title.trim()) throw new Error("Give the deck a title.");
    const { docs, errors } = await this.loadDocuments(o.files);
    const built = buildDocumentDeck(docs, { title: o.title, ...licenseFields(o.license), prerequisites: o.prerequisites === "sequence" ? "sequence" : "none", ...(o.maxChunkWords ? { maxChunkWords: o.maxChunkWords } : {}) });
    const d = await this.ctx.defaults();
    const sized = o.llm
      ? (
          await enrichDeck(built.deck, null, {
            pageTitle: o.title, passagesFor: (id) => built.passages.get(id) ?? null, locatorFor: (id) => built.locators.get(id) ?? o.title,
            cardsPerConcept: o.cardsPerConcept ?? d.cardsPerConcept, maxConcepts: o.maxConcepts ?? DOC_DEFAULT_MAX_CONCEPTS,
          })
        ).report
      : null;
    const plan = new Map(sized?.concepts.map((c) => [c.id, c]));
    return {
      documents: built.report.documents,
      errors,
      concepts: built.deck.concepts.map((c) => ({
        id: c.id, title: c.title, locator: built.locators.get(c.id) ?? "", words: built.passages.get(c.id)?.split(/\s+/).length ?? 0,
        tokens: plan.get(c.id)?.estimatedTokens ?? 0, status: plan.get(c.id)?.status ?? (o.llm ? "planned" : "no cards"), ...(plan.get(c.id)?.note ? { note: plan.get(c.id)!.note! } : {}),
      })),
      words: built.report.words,
      warnings: [...built.report.warnings, ...docs.flatMap((x) => x.warnings.map((w) => `${x.name}: ${w}`))],
      ...(sized ? { llm: { calls: sized.prompts.length, estimatedInputTokens: sized.concepts.reduce((n, c) => n + c.estimatedTokens, 0), ...(sized.prompts[0] ? { firstPrompt: sized.prompts[0] } : {}) } } : {}),
      draftExists: (await this.ctx.drafts.load(built.deck.meta.id)) !== null,
    };
  }

  /**
   * Builds a draft from the documents: read, cut into concepts, optionally let the model propose prerequisites and
   * write cards, then save. Reports progress through `emit`.
   * @throws CancelledError when `signal` aborts; any other error from reading, the model client, or saving
   */
  async runDocuments(o: DocumentOptions, emit: (e: GeneratorEvent) => void, signal: AbortSignal): Promise<DraftSummary> {
    const stop = () => {
      if (signal.aborted) throw new CancelledError();
    };
    if (!o.title.trim()) throw new Error("Give the deck a title.");
    emit({ type: "stage", stage: "fetch", message: `Loading ${o.files.length} document(s)` });
    const { docs, errors } = await this.loadDocuments(o.files);
    for (const e of errors) emit({ type: "log", message: `Skipped: ${e.message}` });
    stop();
    const built = buildDocumentDeck(docs, { title: o.title, ...licenseFields(o.license), prerequisites: o.prerequisites === "sequence" ? "sequence" : "none", ...(o.maxChunkWords ? { maxChunkWords: o.maxChunkWords } : {}) });
    emit({ type: "stage", stage: "build", message: `${built.deck.concepts.length} concepts from ${docs.length} document(s), ${built.report.words} words` });

    let deck = built.deck;
    const warnings = [...built.report.warnings, ...errors.map((e) => `skipped: ${e.message}`), ...docs.flatMap((x) => x.warnings.map((w) => `${x.name}: ${w}`))];
    let enrich: EnrichReport | undefined;
    if (o.llm) {
      const client = await this.ctx.createClient();
      if (o.prerequisites === "model") {
        emit({ type: "stage", stage: "llm", message: "Asking the model how the concepts depend on each other" });
        try {
          const { edges, dropped } = await inferPrerequisites(client, deck.concepts.map((c) => ({ id: c.id, title: c.title, summary: built.summaries.get(c.id) ?? "" })), signal);
          deck = { ...deck, concepts: deck.concepts.map((c) => ({ ...c, prerequisites: edges.get(c.id) ?? [] })) };
          emit({ type: "log", message: `${[...edges.values()].reduce((n, v) => n + v.length, 0)} prerequisite edges${dropped ? ` (${dropped} invalid ones dropped)` : ""}` });
        } catch (e) {
          if (e instanceof CancelledError) throw e;
          warnings.push(`the model could not propose prerequisites: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      stop();
      emit({ type: "stage", stage: "llm", message: "Writing understanding cards with the model" });
      const d = await this.ctx.defaults();
      const out = await enrichDeck(deck, client, {
        pageTitle: o.title, passagesFor: (id) => built.passages.get(id) ?? null, locatorFor: (id) => built.locators.get(id) ?? o.title,
        cardsPerConcept: o.cardsPerConcept ?? d.cardsPerConcept, maxConcepts: o.maxConcepts ?? DOC_DEFAULT_MAX_CONCEPTS,
        cache: fileCache(this.ctx.llmCacheDir), signal, onProgress: (message) => emit({ type: "log", message }),
      });
      deck = out.deck;
      enrich = out.report;
    } else warnings.push("no cards were written: the model was switched off, so this draft is a concept skeleton");
    stop();

    emit({ type: "stage", stage: "save", message: "Saving the draft" });
    const reports: DraftReports = {
      counts: { documents: docs.length, concepts: deck.concepts.length, words: built.report.words },
      warnings, rejectedSentences: 0,
      ...(enrich ? { llm: { added: enrich.added, calls: enrich.calls, promptTokens: enrich.promptTokens, completionTokens: enrich.completionTokens, concepts: enrich.concepts.map((c) => ({ id: c.id, status: c.status, added: c.added, rejected: c.rejected.length, ...(c.note ? { note: c.note } : {}) })) } } : {}),
    };
    const draft = await this.ctx.drafts.create(deck, reports);
    emit({ type: "done", draftId: draft.id });
    return this.ctx.drafts.summarize(draft);
  }
}

/** Reads a file from disk. */
const defaultRead = async (path: string): Promise<Uint8Array> => new Uint8Array(await (await import("node:fs/promises")).readFile(path));
