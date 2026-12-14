/**
 * dispatch.ts: the only door between the UI and the workbench.
 *
 * The renderer asks for a method by name over Electron IPC. This function accepts only the names in API_METHODS, so
 * a compromised or buggy page cannot call anything else on the object (no `constructor`, no `__proto__`, no
 * arbitrary property).
 */
import { API_ARGS } from "./schemas";
import { API_METHODS, type WorkbenchApi } from "./shared";

/**
 * Calls `api[method](...args)` if `method` is a known API method and the arguments have the shape the method expects
 * (see schemas.ts). @throws for an unknown name, non-array args, or arguments of the wrong shape
 */
export function createDispatcher(api: WorkbenchApi): (method: unknown, args: unknown) => Promise<unknown> {
  const allowed = new Set<string>(API_METHODS);
  return async (method, args) => {
    if (typeof method !== "string" || !allowed.has(method)) throw new Error(`unknown method: ${String(method)}`);
    if (!Array.isArray(args)) throw new Error("arguments must be an array");
    const parsed = API_ARGS[method as keyof WorkbenchApi].safeParse(args);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error(`invalid arguments for ${method}: ${[...(issue?.path ?? [])].join(".") || "arguments"}: ${issue?.message ?? "invalid"}`);
    }
    const fn = api[method as keyof WorkbenchApi] as (...a: unknown[]) => Promise<unknown>;
    return fn.apply(api, parsed.data as unknown[]);
  };
}
