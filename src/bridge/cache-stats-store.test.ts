import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ClaudeCacheStatsSaver,
  loadClaudeCacheStats,
  saveClaudeCacheStats,
} from "./cache-stats-store.js";
import {
  ClaudeCacheStatsTracker,
  DEFAULT_CLAUDE_CACHE_STATS_POLICY,
  createClaudeCacheStatsSample,
} from "../cache-stats.js";

describe("cache stats store", () => {
  let dataDir: string;

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "cache-stats-store-"));
  });

  afterEach(() => {
    vi.useRealTimers();
    rmSync(dataDir, { recursive: true, force: true });
  });

  function persisted() {
    const tracker = new ClaudeCacheStatsTracker(
      DEFAULT_CLAUDE_CACHE_STATS_POLICY,
    );
    const sample = createClaudeCacheStatsSample(
      { inputTokens: 10, cacheReadInputTokens: 90 },
      1_000,
    );
    if (sample === null) throw new Error("expected a sample");
    tracker.record("msg_1", sample);
    tracker.recordToolDuration(500);
    return tracker.toPersisted();
  }

  it("round-trips one thread's totals through a file", () => {
    const value = persisted();
    saveClaudeCacheStats(dataDir, "thr_1", value);
    expect(loadClaudeCacheStats(dataDir, "thr_1")).toEqual(value);
  });

  it("keeps threads apart", () => {
    saveClaudeCacheStats(dataDir, "thr_1", persisted());
    expect(loadClaudeCacheStats(dataDir, "thr_2")).toBeNull();
  });

  it("treats a missing, corrupt, or absent directory as no history", () => {
    expect(loadClaudeCacheStats(dataDir, "thr_missing")).toBeNull();
    saveClaudeCacheStats(dataDir, "thr_bad", persisted());
    writeFileSync(join(dataDir, "cache-stats", "thr_bad.json"), "{ nope");
    expect(loadClaudeCacheStats(dataDir, "thr_bad")).toBeNull();
    expect(loadClaudeCacheStats(null, "thr_1")).toBeNull();
  });

  it("writes the finished turn's totals when the saver flushes", () => {
    const saver = new ClaudeCacheStatsSaver(dataDir, "thr_1");
    saver.schedule(persisted());
    // Nothing on disk until the debounce elapses or the caller flushes.
    expect(loadClaudeCacheStats(dataDir, "thr_1")).toBeNull();
    saver.flush();
    const saved = loadClaudeCacheStats(dataDir, "thr_1");
    expect(saved?.totals.requests).toBe(1);
    expect(saved?.totals.toolDurationMs).toBe(500);
  });

  it("writes once per debounce window and keeps only the last value", () => {
    vi.useFakeTimers();
    const saver = new ClaudeCacheStatsSaver(dataDir, "thr_1");
    saver.schedule(persisted());
    vi.advanceTimersByTime(2_000);
    const path = join(dataDir, "cache-stats", "thr_1.json");
    expect(JSON.parse(readFileSync(path, "utf8")).totals.requests).toBe(1);
    saver.flush();
  });
});

describe("cache stats store versioning", () => {
  it("reads a version 1 file but drops its double-counted API time", () => {
    const dir = mkdtempSync(join(tmpdir(), "cache-stats-v1-"));
    try {
      mkdirSync(join(dir, "cache-stats"), { recursive: true });
      writeFileSync(
        join(dir, "cache-stats", "thr_v1.json"),
        JSON.stringify({
          version: 1,
          totals: {
            requests: 6,
            apiDurationMs: 3_570_211,
            toolDurationMs: 255_250,
            inputTokens: 56_488,
          },
        }),
      );
      const loaded = loadClaudeCacheStats(dir, "thr_v1");
      expect(loaded?.totals.requests).toBe(6);
      const tracker = ClaudeCacheStatsTracker.restore(loaded!);
      const state = tracker.snapshot({
        contextUsedTokens: null,
        contextWindowTokens: null,
      });
      expect(state.totals).toMatchObject({
        requests: 6,
        toolDurationMs: 255_250,
        inputTokens: 56_488,
        apiDurationMs: 0,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
