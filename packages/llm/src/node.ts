/**
 * node.ts: the parts of @anneal/llm that need Node (the file system). Kept apart from the main entry so the main entry
 * can be bundled for web browsers.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { LlmCache } from "./cache";

/** A cache that keeps one JSON file per key in a folder. Unreadable or missing files count as a miss. */
export function fileCache(dir: string): LlmCache {
  const path = (k: string) => join(dir, `${k}.json`);
  return {
    async get(k) {
      try {
        return JSON.parse(await readFile(path(k), "utf8"));
      } catch {
        return undefined;
      }
    },
    async set(k, v) {
      await mkdir(dir, { recursive: true });
      await writeFile(path(k), JSON.stringify(v));
    },
  };
}
