/**
 * providers.ts: the model providers the app knows, and a factory that builds the right client for a configuration.
 *
 * Most providers speak the OpenAI chat protocol, so they share one client and differ only by base URL. Anthropic has
 * its own adapter. Model ids are deliberately not listed here: they change often, so the user copies a current one
 * from the provider's console.
 */
import { createAnthropicClient } from "./anthropic";
import { createChatClient, type ChatClient } from "./client";
import type { LlmConfig } from "./config";

/** Which protocol a provider speaks. */
export type ProviderKind = "openai" | "anthropic";

/** A provider the settings page offers. */
export interface ProviderPreset {
  id: string;
  label: string;
  kind: ProviderKind;
  /** Base URL used when the user leaves the field empty. Empty for "other", where the user must give one. */
  baseUrl: string;
  /** False for servers that run on your own machine. */
  needsKey: boolean;
  /** Where to create an API key. */
  keyUrl?: string;
}

/** The known providers, in the order the settings page lists them. */
export const PROVIDERS: readonly ProviderPreset[] = [
  { id: "gemini", label: "Google AI Studio (Gemini)", kind: "openai", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/", needsKey: true, keyUrl: "https://aistudio.google.com/apikey" },
  { id: "anthropic", label: "Anthropic (Claude)", kind: "anthropic", baseUrl: "https://api.anthropic.com", needsKey: true, keyUrl: "https://console.anthropic.com/settings/keys" },
  { id: "openai", label: "OpenAI", kind: "openai", baseUrl: "https://api.openai.com/v1", needsKey: true, keyUrl: "https://platform.openai.com/api-keys" },
  { id: "groq", label: "Groq", kind: "openai", baseUrl: "https://api.groq.com/openai/v1", needsKey: true, keyUrl: "https://console.groq.com/keys" },
  { id: "mistral", label: "Mistral", kind: "openai", baseUrl: "https://api.mistral.ai/v1", needsKey: true, keyUrl: "https://console.mistral.ai/api-keys" },
  { id: "openrouter", label: "OpenRouter", kind: "openai", baseUrl: "https://openrouter.ai/api/v1", needsKey: true, keyUrl: "https://openrouter.ai/keys" },
  { id: "ollama", label: "Ollama (on this computer)", kind: "openai", baseUrl: "http://localhost:11434/v1", needsKey: false },
  { id: "lmstudio", label: "LM Studio (on this computer)", kind: "openai", baseUrl: "http://localhost:1234/v1", needsKey: false },
  { id: "custom", label: "Other OpenAI-compatible server", kind: "openai", baseUrl: "", needsKey: true },
];

/** The provider with this id, or undefined. */
export const providerById = (id: string | undefined): ProviderPreset | undefined => PROVIDERS.find((p) => p.id === id);

/** Extra settings for the factory that are not part of the saved configuration (tests, web pages). */
export interface ClientExtras {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Anthropic only: allow calls from a web page. */
  browser?: boolean;
}

/**
 * Builds the client for a configuration: the Anthropic adapter for provider "anthropic", the OpenAI-compatible client
 * for everything else. A configuration without a provider is treated as OpenAI-compatible, as before providers existed.
 */
export function createClientFromConfig(c: LlmConfig, x: ClientExtras = {}): ChatClient {
  const common = { model: c.model, rpm: c.rpm, ...(c.temperature !== undefined ? { temperature: c.temperature } : {}), ...(x.fetch ? { fetch: x.fetch } : {}), ...(x.sleep ? { sleep: x.sleep } : {}) };
  if (providerById(c.provider)?.kind === "anthropic") {
    return createAnthropicClient({ ...common, apiKey: c.apiKey ?? "", ...(c.baseUrl ? { baseUrl: c.baseUrl } : {}), ...(x.browser ? { browser: true } : {}) });
  }
  return createChatClient({ ...common, baseUrl: c.baseUrl, jsonMode: c.jsonMode, ...(c.apiKey ? { apiKey: c.apiKey } : {}), ...(c.reasoningEffort ? { reasoningEffort: c.reasoningEffort } : {}) });
}
