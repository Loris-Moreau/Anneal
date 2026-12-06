import { describe, expect, it, vi } from "vitest";
import { ANTHROPIC_VERSION, CancelledError, createAnthropicClient, createClientFromConfig, llmConfigFromEnv, LlmHttpError, PROVIDERS, providerById } from "../src";

const reply = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  ({ ok: status < 400, status, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)), headers: { get: (k: string) => headers[k.toLowerCase()] ?? null } }) as unknown as Response;
const fetchSeq = (...rs: Response[]) => {
  const f = vi.fn();
  for (const r of rs) f.mockResolvedValueOnce(r);
  return f as unknown as typeof fetch & ReturnType<typeof vi.fn>;
};
const OK = (content: unknown[], usage = { input_tokens: 11, output_tokens: 7 }) => reply({ content, usage });
const schema = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false };
const base = { model: "claude-x", apiKey: "sk-ant-1", sleep: async () => {}, jitter: () => 0.5 };

describe("createAnthropicClient", () => {
  it("sends a Messages API request with the key, version header, forced tool and schema", async () => {
    const f = fetchSeq(OK([{ type: "tool_use", input: { ok: true } }]));
    const c = createAnthropicClient({ ...base, fetch: f, temperature: 0 });
    await c.complete({ system: "SYS", user: "USER", schemaName: "my schema!", schema });
    const [url, init] = (f as any).mock.calls[0] as [string, { headers: Record<string, string>; body: string }];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(init.headers).toMatchObject({ "x-api-key": "sk-ant-1", "anthropic-version": ANTHROPIC_VERSION, "Content-Type": "application/json" });
    expect(init.headers).not.toHaveProperty("anthropic-dangerous-direct-browser-access");
    expect(JSON.parse(init.body)).toEqual({
      model: "claude-x", max_tokens: 4096, temperature: 0, system: "SYS", messages: [{ role: "user", content: "USER" }],
      tools: [{ name: "my_schema_", description: "Return the result.", input_schema: schema }], tool_choice: { type: "tool", name: "my_schema_" },
    });
  });

  it("returns the tool input as JSON text with usage, and counts calls", async () => {
    const c = createAnthropicClient({ ...base, fetch: fetchSeq(OK([{ type: "tool_use", input: { ok: true } }])) });
    const r = await c.complete({ system: "s", user: "u", schema });
    expect(JSON.parse(r.text)).toEqual({ ok: true });
    expect(r).toMatchObject({ usage: { promptTokens: 11, completionTokens: 7 }, mode: "schema" });
    expect(c.stats).toMatchObject({ calls: 1, promptTokens: 11, completionTokens: 7 });
  });

  it("joins text blocks when no schema is asked for, and allows browser calls and a custom base URL", async () => {
    const f = fetchSeq(OK([{ type: "text", text: "Hello " }, { type: "text", text: "world" }]));
    const c = createAnthropicClient({ ...base, fetch: f, browser: true, baseUrl: "https://proxy.example/", maxTokens: 100 });
    const r = await c.complete({ system: "s", user: "u" });
    expect(r).toMatchObject({ text: "Hello world", mode: "none" });
    const [url, init] = (f as any).mock.calls[0] as [string, { headers: Record<string, string>; body: string }];
    expect(url).toBe("https://proxy.example/v1/messages");
    expect(init.headers["anthropic-dangerous-direct-browser-access"]).toBe("true");
    expect(JSON.parse(init.body)).not.toHaveProperty("tools");
    expect(JSON.parse(init.body).max_tokens).toBe(100);
  });

  it("falls back to asking for JSON in the prompt when the tool schema is refused", async () => {
    const f = fetchSeq(reply("tools.0.input_schema: invalid schema", 400), OK([{ type: "text", text: '{"ok":true}' }]));
    const c = createAnthropicClient({ ...base, fetch: f });
    const r = await c.complete({ system: "SYS", user: "u", schema });
    expect(r).toMatchObject({ text: '{"ok":true}', mode: "none" });
    const second = JSON.parse(((f as any).mock.calls[1] as [string, { body: string }])[1].body);
    expect(second).not.toHaveProperty("tools");
    expect(second.system).toContain("single JSON object");
  });

  it("retries overload (529) and rate limits, honoring Retry-After, then gives up with the HTTP error", async () => {
    const sleep = vi.fn(async () => {});
    const f = fetchSeq(reply("busy", 529, { "retry-after": "3" }), reply("slow down", 429), OK([{ type: "text", text: "fine" }]));
    const c = createAnthropicClient({ ...base, fetch: f, sleep });
    expect((await c.complete({ system: "s", user: "u" })).text).toBe("fine");
    expect(sleep).toHaveBeenNthCalledWith(1, 3000);
    expect(c.stats.retries).toBe(2);
    const dead = createAnthropicClient({ ...base, fetch: fetchSeq(reply("no", 401)) });
    await expect(dead.complete({ system: "s", user: "u" })).rejects.toBeInstanceOf(LlmHttpError);
    const exhausted = createAnthropicClient({ ...base, maxRetries: 1, fetch: fetchSeq(reply("x", 529), reply("x", 529)) });
    await expect(exhausted.complete({ system: "s", user: "u" })).rejects.toThrow(/HTTP 529/);
  });

  it("paces requests to the requests-per-minute limit", async () => {
    const sleep = vi.fn(async () => {});
    let t = 1000;
    const c = createAnthropicClient({ ...base, rpm: 6, sleep, now: () => t, fetch: fetchSeq(OK([{ type: "text", text: "a" }]), OK([{ type: "text", text: "b" }])) });
    await c.complete({ system: "s", user: "u" });
    await c.complete({ system: "s", user: "u" });
    expect(sleep).toHaveBeenCalledWith(10_000); // 6 per minute: one every 10 s
  });

  it("rejects an empty reply, and turns an abort into CancelledError without calling the server", async () => {
    await expect(createAnthropicClient({ ...base, fetch: fetchSeq(OK([])) }).complete({ system: "s", user: "u" })).rejects.toThrow(/empty response/);
    const f = fetchSeq(OK([{ type: "text", text: "x" }]));
    const ctl = new AbortController();
    ctl.abort();
    await expect(createAnthropicClient({ ...base, fetch: f }).complete({ system: "s", user: "u", signal: ctl.signal })).rejects.toBeInstanceOf(CancelledError);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("providers", () => {
  it("lists providers with unique ids, a protocol each, and base URLs", () => {
    expect(new Set(PROVIDERS.map((p) => p.id)).size).toBe(PROVIDERS.length);
    expect(providerById("anthropic")).toMatchObject({ kind: "anthropic", needsKey: true });
    expect(providerById("ollama")).toMatchObject({ kind: "openai", needsKey: false, baseUrl: "http://localhost:11434/v1" });
    expect(providerById("nope")).toBeUndefined();
    for (const p of PROVIDERS.filter((p) => p.id !== "custom")) expect(p.baseUrl).toMatch(/^https?:\/\//);
  });

  it("builds the Anthropic adapter for provider anthropic and the OpenAI-compatible client otherwise", async () => {
    const f = fetchSeq(OK([{ type: "text", text: "hi" }]));
    await createClientFromConfig({ provider: "anthropic", baseUrl: "https://api.anthropic.com", model: "m", apiKey: "k", rpm: 60, jsonMode: "schema" }, { fetch: f }).complete({ system: "s", user: "u" });
    expect(((f as any).mock.calls[0] as [string])[0]).toBe("https://api.anthropic.com/v1/messages");

    const g = fetchSeq(reply({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    await createClientFromConfig({ provider: "openai", baseUrl: "https://api.openai.com/v1", model: "m", apiKey: "k", rpm: 60, jsonMode: "none" }, { fetch: g }).complete({ system: "s", user: "u" });
    expect(((g as any).mock.calls[0] as [string])[0]).toBe("https://api.openai.com/v1/chat/completions");
    const noProvider = fetchSeq(reply({ choices: [{ message: { content: "ok" } }] }));
    await createClientFromConfig({ baseUrl: "http://localhost:11434/v1", model: "m", rpm: 60, jsonMode: "none" }, { fetch: noProvider }).complete({ system: "s", user: "u" });
    expect(((noProvider as any).mock.calls[0] as [string])[0]).toBe("http://localhost:11434/v1/chat/completions");
  });
});

describe("llmConfigFromEnv with providers", () => {
  it("takes the base URL from the provider and needs a key unless the provider runs locally", () => {
    expect(llmConfigFromEnv({ ANNEAL_LLM_PROVIDER: "anthropic", ANNEAL_LLM_MODEL: "m", ANNEAL_LLM_API_KEY: "k" })).toMatchObject({ provider: "anthropic", baseUrl: "https://api.anthropic.com" });
    expect(() => llmConfigFromEnv({ ANNEAL_LLM_PROVIDER: "openai", ANNEAL_LLM_MODEL: "m" })).toThrow(/ANNEAL_LLM_API_KEY/);
    expect(llmConfigFromEnv({ ANNEAL_LLM_PROVIDER: "ollama", ANNEAL_LLM_MODEL: "llama" })).toMatchObject({ provider: "ollama", baseUrl: "http://localhost:11434/v1" });
    expect(llmConfigFromEnv({ ANNEAL_LLM_PROVIDER: "openai", ANNEAL_LLM_BASE_URL: "https://x.example/v1", ANNEAL_LLM_MODEL: "m", ANNEAL_LLM_API_KEY: "k" }).baseUrl).toBe("https://x.example/v1");
  });
  it("rejects an unknown provider, a custom provider without a URL, and keeps the old behaviour without a provider", () => {
    expect(() => llmConfigFromEnv({ ANNEAL_LLM_PROVIDER: "nope", ANNEAL_LLM_MODEL: "m" })).toThrow(/ANNEAL_LLM_PROVIDER must be one of/);
    expect(() => llmConfigFromEnv({ ANNEAL_LLM_PROVIDER: "custom", ANNEAL_LLM_MODEL: "m", ANNEAL_LLM_API_KEY: "k" })).toThrow(/ANNEAL_LLM_BASE_URL/);
    const legacy = llmConfigFromEnv({ ANNEAL_LLM_MODEL: "m", ANNEAL_LLM_API_KEY: "k" });
    expect(legacy.provider).toBeUndefined();
    expect(legacy.baseUrl).toContain("generativelanguage.googleapis.com");
  });
});
