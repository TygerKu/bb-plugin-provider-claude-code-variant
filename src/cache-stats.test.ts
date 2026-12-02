import { describe, expect, it } from "vitest";
import {
  ClaudeCacheStatsTracker,
  claudeCacheStatsStateSchema,
  createClaudeCacheStatsSample,
  type ClaudeCacheStatsPolicy,
} from "./cache-stats.js";

function policy(
  overrides: Partial<ClaudeCacheStatsPolicy> = {},
): ClaudeCacheStatsPolicy {
  return { windowSize: 5, minHitPercent: 20, consecutiveRequests: 0, ...overrides };
}

function record(
  tracker: ClaudeCacheStatsTracker,
  id: string,
  cacheRead: number,
  cacheWrite = 0,
  input = 0,
): boolean {
  const sample = createClaudeCacheStatsSample(
    {
      inputTokens: input,
      cacheReadInputTokens: cacheRead,
      cacheWriteInputTokens: cacheWrite,
    },
    1_000,
  );
  if (sample === null) {
    throw new Error("expected a sample");
  }
  return tracker.record(id, sample);
}

describe("createClaudeCacheStatsSample", () => {
  it("treats the whole prompt as input, cache read, and cache write", () => {
    expect(
      createClaudeCacheStatsSample({
        inputTokens: 1_000,
        cacheReadInputTokens: 8_000,
        cacheWriteInputTokens: 1_000,
      }),
    ).toEqual({
      at: expect.any(Number),
      inputTokens: 1_000,
      cacheReadInputTokens: 8_000,
      cacheWriteInputTokens: 1_000,
      promptTokens: 10_000,
      hitPercent: 80,
      outputTokens: 0,
      model: null,
      tokensPerSecond: null,
    });
  });

  it("rounds the hit rate to two decimals", () => {
    const sample = createClaudeCacheStatsSample({
      cacheReadInputTokens: 2,
      inputTokens: 1,
    });
    expect(sample?.hitPercent).toBe(66.67);
  });

  it("reports nothing for a request with no prompt counters", () => {
    expect(createClaudeCacheStatsSample({})).toBeNull();
    expect(
      createClaudeCacheStatsSample({
        inputTokens: 0,
        cacheReadInputTokens: 0,
        cacheWriteInputTokens: 0,
      }),
    ).toBeNull();
    expect(
      createClaudeCacheStatsSample({
        inputTokens: Number.NaN,
        cacheReadInputTokens: -4,
      }),
    ).toBeNull();
  });
});

describe("ClaudeCacheStatsTracker", () => {
  it("counts each message id once", () => {
    const tracker = new ClaudeCacheStatsTracker(policy());
    expect(record(tracker, "msg_1", 9_000, 0, 1_000)).toBe(true);
    expect(record(tracker, "msg_1", 9_000, 0, 1_000)).toBe(false);
    expect(record(tracker, "msg_2", 0, 10_000, 0)).toBe(true);
    expect(tracker.snapshot({ contextUsedTokens: null, contextWindowTokens: null }))
      .toMatchObject({ requests: 2, averageHitPercent: 45, lowestHitPercent: 0 });
  });

  it("keeps the average and lowest over the configured window only", () => {
    const tracker = new ClaudeCacheStatsTracker(policy({ windowSize: 2 }));
    record(tracker, "msg_1", 0, 10_000);
    record(tracker, "msg_2", 9_000, 1_000);
    record(tracker, "msg_3", 8_000, 2_000);
    expect(
      tracker.snapshot({ contextUsedTokens: null, contextWindowTokens: null }),
    ).toMatchObject({
      windowSize: 2,
      requests: 2,
      averageHitPercent: 85,
      lowestHitPercent: 80,
      consecutiveLow: 0,
    });
  });

  it("stops after the configured run of low hits and stays stopped", () => {
    const tracker = new ClaudeCacheStatsTracker(
      policy({ consecutiveRequests: 2, minHitPercent: 20 }),
    );
    record(tracker, "msg_1", 9_000, 1_000);
    record(tracker, "msg_2", 0, 10_000);
    expect(tracker.shouldStopTurn()).toBe(false);
    record(tracker, "msg_3", 0, 10_000);
    expect(tracker.shouldStopTurn()).toBe(true);
    expect(tracker.getConsecutiveLow()).toBe(2);
    // A later good request does not clear a stop that already fired.
    record(tracker, "msg_4", 9_000, 1_000);
    expect(tracker.shouldStopTurn()).toBe(true);
    expect(
      tracker.snapshot({ contextUsedTokens: 5, contextWindowTokens: 10 }),
    ).toMatchObject({ stopped: true, stoppedAt: 1_000, consecutiveLow: 0 });
  });

  it("never stops while the limit is 0", () => {
    const tracker = new ClaudeCacheStatsTracker(policy());
    for (let index = 0; index < 10; index += 1) {
      record(tracker, `msg_${index}`, 0, 10_000);
    }
    expect(tracker.shouldStopTurn()).toBe(false);
    expect(tracker.getConsecutiveLow()).toBe(10);
  });

  it("resumes when the policy turns the stop off or loosens it", () => {
    const tracker = new ClaudeCacheStatsTracker(
      policy({ consecutiveRequests: 2 }),
    );
    record(tracker, "msg_1", 0, 10_000);
    record(tracker, "msg_2", 0, 10_000);
    expect(tracker.shouldStopTurn()).toBe(true);

    tracker.applyPolicy(policy({ consecutiveRequests: 0 }));
    expect(tracker.shouldStopTurn()).toBe(false);

    tracker.applyPolicy(policy({ consecutiveRequests: 3 }));
    expect(tracker.shouldStopTurn()).toBe(false);
    expect(tracker.getConsecutiveLow()).toBe(2);

    record(tracker, "msg_3", 0, 10_000);
    expect(tracker.shouldStopTurn()).toBe(true);
    tracker.applyPolicy(policy({ consecutiveRequests: 3, minHitPercent: 0 }));
    expect(tracker.shouldStopTurn()).toBe(false);
    expect(tracker.getConsecutiveLow()).toBe(0);
  });

  it("trims a shrunk window without losing the live low-hit run", () => {
    const tracker = new ClaudeCacheStatsTracker(policy({ windowSize: 5 }));
    for (let index = 0; index < 5; index += 1) {
      record(tracker, `msg_${index}`, 9_000, 1_000);
    }
    record(tracker, "msg_low", 0, 10_000);
    tracker.applyPolicy(policy({ windowSize: 1 }));
    expect(
      tracker.snapshot({ contextUsedTokens: null, contextWindowTokens: null }),
    ).toMatchObject({ requests: 1, lowestHitPercent: 0 });
    expect(tracker.getConsecutiveLow()).toBe(1);
  });

  it("produces a payload the declared extension state schema accepts", () => {
    const tracker = new ClaudeCacheStatsTracker(policy());
    record(tracker, "msg_1", 9_000, 0, 1_000);
    const snapshot = tracker.snapshot({
      contextUsedTokens: 62_364,
      contextWindowTokens: 200_000,
    });
    expect(claudeCacheStatsStateSchema.parse(snapshot)).toEqual(snapshot);
  });
});

describe("ClaudeCacheStatsTracker turn and speed readings", () => {
  it("keeps the last output rate and its model", () => {
    const tracker = new ClaudeCacheStatsTracker(policy());
    tracker.recordSpeed(38.46, "deepseek-v4.1-flash");
    tracker.recordSpeed(50, null);
    expect(
      tracker.snapshot({ contextUsedTokens: null, contextWindowTokens: null }),
    ).toMatchObject({
      lastTokensPerSecond: 50,
      lastModel: "deepseek-v4.1-flash",
    });
    tracker.recordSpeed(0, null);
    tracker.recordSpeed(Number.NaN, null);
    expect(tracker.snapshot({ contextUsedTokens: null, contextWindowTokens: null }))
      .toMatchObject({ lastTokensPerSecond: 50 });
  });

  it("takes the rate from the turn's output tokens over its API time", () => {
    const tracker = new ClaudeCacheStatsTracker(policy());
    const context = { contextUsedTokens: null, contextWindowTokens: null };
    tracker.recordTurn({
      apiDurationMs: 1_234.6,
      outputTokens: 87,
    });
    expect(tracker.snapshot(context)).toMatchObject({
      lastApiDurationMs: 1_235,
      lastRequestLatencyMs: 1_235,
      lastTokensPerSecond: 70.4,
    });
  });

  it("keeps the previous rate and time when a turn reports neither", () => {
    const tracker = new ClaudeCacheStatsTracker(policy());
    const context = { contextUsedTokens: null, contextWindowTokens: null };
    tracker.recordTurn({ apiDurationMs: 2_000, outputTokens: 100 });
    tracker.recordTurn({});
    expect(tracker.snapshot(context)).toMatchObject({
      lastApiDurationMs: 2_000,
      lastTokensPerSecond: 50,
    });
  });
});

describe("ClaudeCacheStatsTracker lifetime totals", () => {
  const context = { contextUsedTokens: null, contextWindowTokens: null };

  it("adds every measured request to the session totals", () => {
    const tracker = new ClaudeCacheStatsTracker(policy());
    record(tracker, "msg_1", 9_000, 1_000, 2_000);
    record(tracker, "msg_2", 0, 0, 5_000);
    expect(tracker.snapshot(context).totals).toMatchObject({
      requests: 2,
      inputTokens: 7_000,
      cacheReadInputTokens: 9_000,
      cacheWriteInputTokens: 1_000,
      startedAt: 1_000,
    });
    expect(tracker.snapshot(context).sessionHitPercent).toBeCloseTo(52.94, 1);
  });

  it("counts a failed request once, even when it reports twice", () => {
    const tracker = new ClaudeCacheStatsTracker(policy());
    expect(tracker.recordFailure("msg_fail", 5)).toBe(true);
    expect(tracker.recordFailure("msg_fail", 6)).toBe(false);
    expect(tracker.snapshot(context).totals).toMatchObject({
      requests: 1,
      failedRequests: 1,
    });
  });

  it("does not count a failed request that already reported usage", () => {
    const tracker = new ClaudeCacheStatsTracker(policy());
    record(tracker, "msg_1", 1_000, 0, 0);
    tracker.recordFailure("msg_1");
    expect(tracker.snapshot(context).totals).toMatchObject({
      requests: 1,
      failedRequests: 1,
    });
  });

  it("adds tool time, compactions, and per-turn API time", () => {
    const tracker = new ClaudeCacheStatsTracker(policy());
    tracker.recordToolDuration(1_500);
    tracker.recordToolDuration(500);
    tracker.recordToolDuration(Number.NaN);
    tracker.recordCompaction();
    tracker.finishTurn(2_000);
    tracker.finishTurn(null);
    expect(tracker.snapshot(context).totals).toMatchObject({
      toolDurationMs: 2_000,
      compactions: 1,
      turns: 2,
      apiDurationMs: 2_000,
    });
  });

  it("adds each request's own time, and the turn fallback only when no request reported one", () => {
    const tracker = new ClaudeCacheStatsTracker(policy());
    tracker.recordRequestTiming({
      messageId: "m1",
      latencyMs: 2_400,
      tokensPerSecond: 37.5,
    });
    tracker.recordRequestTiming({
      messageId: "m2",
      latencyMs: 1_600,
      tokensPerSecond: 120,
    });
    tracker.finishTurn(null);
    expect(tracker.snapshot(context)).toMatchObject({
      lastApiDurationMs: 1_600,
      lastTokensPerSecond: 120,
    });
    expect(tracker.snapshot(context).totals).toMatchObject({
      apiDurationMs: 4_000,
      turns: 1,
    });
    tracker.finishTurn(30_000);
    expect(tracker.snapshot(context).totals.apiDurationMs).toBe(34_000);
  });

  it("survives a restart through its persisted form", () => {
    const tracker = new ClaudeCacheStatsTracker(policy());
    record(tracker, "msg_1", 9_000, 1_000, 2_000);
    record(tracker, "msg_2", 0, 0, 5_000);
    tracker.recordToolDuration(750);
    tracker.recordCompaction();
    tracker.finishTurn(3_000);
    const restored = ClaudeCacheStatsTracker.restore(
      tracker.toPersisted(),
      policy({ windowSize: 1 }),
    );
    expect(restored.snapshot(context).totals).toEqual(
      tracker.snapshot(context).totals,
    );
    // The window is the new policy's, but the totals keep counting.
    expect(restored.snapshot(context).requests).toBe(1);
    expect(record(restored, "msg_1", 5_000, 0, 0)).toBe(false);
    expect(record(restored, "msg_3", 5_000, 0, 0)).toBe(true);
    expect(restored.snapshot(context).totals.requests).toBe(3);
  });
});

describe("ClaudeCacheStatsTracker average output rate", () => {
  const context = { contextUsedTokens: null, contextWindowTokens: null };

  it("weights each measured request by its own tokens and time", () => {
    const tracker = new ClaudeCacheStatsTracker(policy());
    // 100 tokens in 2s, then 300 tokens in 6s: 400 tokens over 8s.
    tracker.recordRequestTiming({
      messageId: "m_x",
      latencyMs: 2_000,
      tokensPerSecond: 50,
      outputTokens: 100,
    });
    tracker.recordRequestTiming({
      messageId: "m_x",
      latencyMs: 6_000,
      tokensPerSecond: 50,
      outputTokens: 300,
    });
    expect(tracker.snapshot(context).averageTokensPerSecond).toBe(50);
  });

  it("is not the mean of the per-request rates", () => {
    const tracker = new ClaudeCacheStatsTracker(policy());
    // 10 tokens in 10s (1 T/s) and 900 tokens in 10s (90 T/s): 910 over 20s.
    tracker.recordRequestTiming({
      messageId: "m_slow",
      latencyMs: 10_000,
      tokensPerSecond: 1,
      outputTokens: 10,
    });
    tracker.recordRequestTiming({
      messageId: "m_fast",
      latencyMs: 10_000,
      tokensPerSecond: 90,
      outputTokens: 900,
    });
    expect(tracker.snapshot(context).averageTokensPerSecond).toBe(45.5);
  });

  it("stays empty until a request reports both tokens and time", () => {
    const tracker = new ClaudeCacheStatsTracker(policy());
    expect(tracker.snapshot(context).averageTokensPerSecond).toBeNull();
    tracker.recordRequestTiming({ messageId: "m_y", latencyMs: 1_000, tokensPerSecond: null });
    expect(tracker.snapshot(context).averageTokensPerSecond).toBeNull();
  });

  it("keeps the average across a restart", () => {
    const tracker = new ClaudeCacheStatsTracker(policy());
    tracker.recordRequestTiming({
      messageId: "m_x",
      latencyMs: 2_000,
      tokensPerSecond: 50,
      outputTokens: 100,
    });
    const restored = ClaudeCacheStatsTracker.restore(tracker.toPersisted());
    expect(restored.snapshot(context).averageTokensPerSecond).toBe(50);
  });
});

describe("ClaudeCacheStatsTracker repeated deltas", () => {
  const context = { contextUsedTokens: null, contextWindowTokens: null };

  it("counts one response's growing deltas once, not once per delta", () => {
    const tracker = new ClaudeCacheStatsTracker(policy());
    // The same request reports twice as its content blocks finish.
    tracker.recordRequestTiming({
      messageId: "m_one",
      latencyMs: 2_000,
      tokensPerSecond: 25,
      outputTokens: 50,
    });
    tracker.recordRequestTiming({
      messageId: "m_one",
      latencyMs: 5_000,
      tokensPerSecond: 40,
      outputTokens: 200,
    });
    expect(tracker.snapshot(context)).toMatchObject({
      lastApiDurationMs: 5_000,
      lastTokensPerSecond: 40,
    });
    expect(tracker.snapshot(context).totals).toMatchObject({
      apiDurationMs: 5_000,
      timedOutputTokens: 200,
      timedDurationMs: 5_000,
    });
  });
});
