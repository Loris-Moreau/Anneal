/**
 * anthropic.ts: a chat client for Anthropic's Messages API (Claude models).
 *
 * Anthropic is not OpenAI-compatible: different URL, headers, request and reply shapes. This adapter exposes the same
 * ChatClient interface as the OpenAI-compatible client, so the rest of the code does not care which one it holds.
 * Structured output works by forcing a tool call whose input schema is the wanted JSON schema; the tool's input is
 * returned as the reply text. If the API rejects the tool schema, the client falls back to asking for JSON in the prompt.
 */
import { CancelledError, LlmHttpError, RETRYABLE, retryDelayMs, type ChatClient, type CompleteInput, type CompleteResult, type JsonMode } from "./client";

/** Settings of the Anthropic client. */
export interface AnthropicOptions {
  model: string;
  apiKey: string;
  /** Defaults to https://api.anthropic.com. */
  baseUrl?: string;
  /** Required by the API; a generous default so structured answers are not cut off. */
  maxTokens?: number;
  rpm?: number;
  maxRetries?: number;
  temperature?: number;
  /** Adds the header Anthropic requires for calls made from a web page (the key is then visible to that page). */
  browser?: boolean;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  jitter?: () => number;
}

/** The API version this adapter was written against. */
export const ANTHROPIC_VERSION = "2023-06-01";

/** The parts of a Messages API reply that the client reads. */
interface Reply {
  content?: { type: string; text?: string; input?: unknown }[];
  usage?: { input_tokens?: number; output_tokens?: number };
}

/** Creates a client for the Messages API. Paces requests, retries rate limits and overload with backoff, and stops at once when aborted. */
export function createAnthropicClient(o: AnthropicOptions): ChatClient {
  const f = o.fetch ?? fetch;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = o.now ?? Date.now;
  const jitter = o.jitter ?? Math.random;
  const url = `${(o.baseUrl ?? "https://api.anthropic.com").replace(/\/+$/, "")}/v1/messages`;
  const interval = o.rpm && o.rpm > 0 ? 60_000 / o.rpm : 0;
  const maxRetries = o.maxRetries ?? 4;
  let last = -Infinity;
  let mode: JsonMode = "schema";
  const stats: ChatClient["stats"] = { calls: 0, retries: 0, promptTokens: 0, completionTokens: 0, mode };

  const bodyFor = (i: CompleteInput, m: JsonMode) => {
    const tool = m === "schema" && i.schema ? (i.schemaName ?? "output").replace(/[^A-Za-z0-9_-]/g, "_") : null;
    return {
      model: o.model,
      max_tokens: o.maxTokens ?? 4096,
      ...(o.temperature !== undefined ? { temperature: o.temperature } : {}),
      system: tool || !i.schema ? i.system : `${i.system}\nReply with a single JSON object that matches the schema, and nothing else.`,
      messages: [{ role: "user", content: i.user }],
      ...(tool ? { tools: [{ name: tool, description: "Return the result.", input_schema: i.schema }], tool_choice: { type: "tool", name: tool } } : {}),
    };
  };

  return {
    model: o.model,
    stats,
    async complete(input): Promise<CompleteResult> {
      for (let attempt = 0; ; attempt++) {
        if (input.signal?.aborted) throw new CancelledError();
        if (interval) {
          const wait = last + interval - now();
          if (wait > 0) await sleep(wait);
          last = now();
        }
        let res: Response;
        try {
          res = await f(url, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-api-key": o.apiKey,
              "anthropic-version": ANTHROPIC_VERSION,
              ...(o.browser ? { "anthropic-dangerous-direct-browser-access": "true" } : {}),
            },
            body: JSON.stringify(bodyFor(input, mode)),
            ...(input.signal ? { signal: input.signal } : {}),
          });
        } catch (e) {
          if (input.signal?.aborted) throw new CancelledError();
          throw e;
        }
        if (res.ok) {
          const json = (await res.json()) as Reply;
          const blocks = json.content ?? [];
          const tool = blocks.find((b) => b.type === "tool_use");
          const text = tool ? JSON.stringify(tool.input) : blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
          if (!text) throw new Error("LLM returned an empty response");
          const usage = { promptTokens: json.usage?.input_tokens ?? 0, completionTokens: json.usage?.output_tokens ?? 0 };
          stats.calls++;
          stats.promptTokens += usage.promptTokens;
          stats.completionTokens += usage.completionTokens;
          stats.mode = tool ? "schema" : "none";
          return { text, usage, mode: stats.mode };
        }
        const body = await res.text().catch(() => "");
        if (res.status === 400 && mode === "schema" && input.schema && /tool|input_schema|schema/i.test(body)) {
          mode = "none"; // the tool schema was refused: ask for JSON in the prompt instead
          continue;
        }
        if (RETRYABLE.has(res.status) && attempt < maxRetries) {
          stats.retries++;
          await sleep(retryDelayMs(res, attempt, jitter));
          continue;
        }
        throw new LlmHttpError(res.status, body);
      }
    },
  };
}
