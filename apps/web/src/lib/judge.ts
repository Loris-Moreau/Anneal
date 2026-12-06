/**
 * judge.ts: the optional LLM judge, called straight from the browser with the learner's own key.
 */
import type { LlmJudge } from "@anneal/core";
import { createClientFromConfig, createLlmJudge, llmConfigFromEnv } from "@anneal/llm";
import type { LlmSettings } from "./settings";

/**
 * Builds a judge from the settings, or null when the judge is switched off or not configured. A configuration problem
 * (no model, no key) returns null rather than throwing, so studying never depends on the model.
 * @param fetch replaceable in tests
 */
export function makeJudge(s: LlmSettings, apiKey: string, fetch?: typeof globalThis.fetch): LlmJudge | null {
  if (!s.useJudge) return null;
  try {
    const config = llmConfigFromEnv({
      ANNEAL_LLM_PROVIDER: s.provider, ANNEAL_LLM_BASE_URL: s.baseUrl || undefined, ANNEAL_LLM_MODEL: s.model, ANNEAL_LLM_API_KEY: apiKey || undefined, ANNEAL_LLM_RPM: "30",
    });
    return createLlmJudge(createClientFromConfig(config, { browser: true, ...(fetch ? { fetch } : {}) }));
  } catch {
    return null;
  }
}
