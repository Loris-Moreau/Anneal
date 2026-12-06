/**
 * node.ts: a store in one JSON file, for Node programs (the CLI, the desktop app). Writes are atomic.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { emptyData, MemoryStore, type MemoryData } from "./memory";

/** A memory store that loads from and saves to a JSON file. Open it with `JsonFileStore.open`. */
export class JsonFileStore extends MemoryStore {
  private constructor(private readonly file: string, data: MemoryData) {
    super(data);
  }

  /** Loads the file, or starts empty when it is missing. @throws if the file exists but is not valid JSON */
  static async open(file: string): Promise<JsonFileStore> {
    let data = emptyData();
    try {
      const raw = JSON.parse(await readFile(file, "utf8")) as Partial<MemoryData>;
      data = { ...emptyData(), ...raw };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw new Error(`could not read ${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return new JsonFileStore(file, data);
  }

  protected override async persist(): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(`${this.file}.tmp`, JSON.stringify(this.data));
    await rename(`${this.file}.tmp`, this.file);
  }
}
