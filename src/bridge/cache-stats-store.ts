import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  claudeCacheStatsPersistedSchema,
  type ClaudeCacheStatsPersisted,
} from "../cache-stats.js";

/**
 * Keeps one thread's cache statistics across bridge restarts.
 *
 * bb gives a provider bridge a persistent data directory and recreates the
 * bridge at least once per bb restart, so in-memory counters would reset for a
 * conversation resumed days later. Each thread stores one small JSON file;
 * writes go through a temp file and a rename so a crash cannot leave a
 * half-written file that fails to parse on the next start.
 */

const STORE_DIRECTORY = "cache-stats";
const SAVE_DEBOUNCE_MS = 2_000;

function storePath(dataDir: string, threadId: string): string {
  return join(dataDir, STORE_DIRECTORY, `${threadId}.json`);
}

/** Reads a saved thread, or null when this thread has never been measured. */
export function loadClaudeCacheStats(
  dataDir: string | null,
  threadId: string,
): ClaudeCacheStatsPersisted | null {
  if (dataDir === null) {
    return null;
  }
  const path = storePath(dataDir, threadId);
  if (!existsSync(path)) {
    return null;
  }
  try {
    const parsed = claudeCacheStatsPersistedSchema.safeParse(
      JSON.parse(readFileSync(path, "utf8")),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    // A corrupt file only costs the old totals; the thread keeps working.
    return null;
  }
}

export function saveClaudeCacheStats(
  dataDir: string | null,
  threadId: string,
  value: ClaudeCacheStatsPersisted,
): void {
  if (dataDir === null) {
    return;
  }
  const path = storePath(dataDir, threadId);
  try {
    mkdirSync(join(dataDir, STORE_DIRECTORY), { recursive: true });
    const temporary = `${path}.tmp`;
    writeFileSync(temporary, JSON.stringify(value));
    renameSync(temporary, path);
  } catch {
    // Persisting is best effort: the banner still shows this session's data.
  }
}

/**
 * Debounced saver for one thread. A turn publishes after every request, and
 * each publish would otherwise rewrite the file.
 */
export class ClaudeCacheStatsSaver {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pending: ClaudeCacheStatsPersisted | null = null;

  constructor(
    private readonly dataDir: string | null,
    private readonly threadId: string,
  ) {}

  schedule(value: ClaudeCacheStatsPersisted): void {
    this.pending = value;
    if (this.timer !== null) {
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, SAVE_DEBOUNCE_MS);
    this.timer.unref?.();
  }

  /** Writes now; the bridge calls this when the thread closes. */
  flush(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const pending = this.pending;
    this.pending = null;
    if (pending !== null) {
      saveClaudeCacheStats(this.dataDir, this.threadId, pending);
    }
  }
}
