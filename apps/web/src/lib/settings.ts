/**
 * settings.ts: the learner's settings, kept in the store.
 *
 * Study settings and the deck repository are ordinary settings. The model provider's API key is stored under a name that
 * starts with "secret.", which backups never include. In a browser the key is readable by this page's own code, so use a
 * key with a spending limit and no other permissions.
 */
import type { LearnerStore } from "@anneal/store";
import { SECRET_PREFIX } from "@anneal/store";
import type { StudySettings } from "./learn";
import { DEFAULT_STUDY } from "./learn";

/** Where decks are downloaded from. */
export interface RepoSettings {
  owner: string;
  repo: string;
}

/** The model used to judge typed answers. */
export interface LlmSettings {
  provider: string;
  baseUrl: string;
  model: string;
  /** Ask the model to judge answers that string matching cannot settle. */
  useJudge: boolean;
}

/** All settings. The API key is separate (see `getKey`). */
export interface Settings {
  study: StudySettings;
  repo: RepoSettings;
  llm: LlmSettings;
}

/** Defaults for a first start. */
export const DEFAULT_SETTINGS: Settings = {
  study: DEFAULT_STUDY,
  repo: { owner: "Loris-Moreau", repo: "Anneal-Decks" },
  llm: { provider: "gemini", baseUrl: "", model: "", useJudge: false },
};

/** Name of the API key in the store. The "secret." prefix keeps it out of backups. */
const KEY = `${SECRET_PREFIX}llmKey`;

/** Reads every setting, filling in defaults for anything missing or damaged. */
export async function loadSettings(store: LearnerStore): Promise<Settings> {
  const [study, repo, llm] = await Promise.all([store.getSetting<Partial<StudySettings>>("study"), store.getSetting<Partial<RepoSettings>>("repo"), store.getSetting<Partial<LlmSettings>>("llm")]);
  const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === "number" && v >= lo && v <= hi ? v : d);
  return {
    study: { newPerDay: Math.round(num(study?.newPerDay, DEFAULT_STUDY.newPerDay, 0, 500)), retention: num(study?.retention, DEFAULT_STUDY.retention, 0.7, 0.99) },
    repo: { owner: typeof repo?.owner === "string" && repo.owner ? repo.owner : DEFAULT_SETTINGS.repo.owner, repo: typeof repo?.repo === "string" && repo.repo ? repo.repo : DEFAULT_SETTINGS.repo.repo },
    llm: { ...DEFAULT_SETTINGS.llm, ...(llm ?? {}) },
  };
}

/** Saves all settings. @throws if a value is out of range */
export async function saveSettings(store: LearnerStore, s: Settings): Promise<void> {
  if (!(s.study.newPerDay >= 0 && s.study.newPerDay <= 500)) throw new Error("New cards per day must be from 0 to 500.");
  if (!(s.study.retention >= 0.7 && s.study.retention <= 0.99)) throw new Error("Target retention must be from 0.70 to 0.99.");
  if (!s.repo.owner.trim() || !s.repo.repo.trim()) throw new Error("Give the owner and name of the deck repository.");
  await store.setSetting("study", s.study);
  await store.setSetting("repo", { owner: s.repo.owner.trim(), repo: s.repo.repo.trim() });
  await store.setSetting("llm", s.llm);
}

/** The stored API key, or an empty string. */
export async function getKey(store: LearnerStore): Promise<string> {
  return (await store.getSetting<string>(KEY)) ?? "";
}

/** Stores (or, with an empty string, removes) the API key. */
export async function setKey(store: LearnerStore, key: string): Promise<void> {
  await store.setSetting(KEY, key.trim());
}
