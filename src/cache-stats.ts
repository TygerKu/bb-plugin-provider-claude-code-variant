import { z } from "zod";

/**
 * Prompt-cache health for one thread.
 *
 * Third-party Anthropic-compatible gateways sometimes stop honouring the
 * prompt cache for a stretch of consecutive requests, which turns every turn
 * into a full-prompt read and burns quota fast. The bridge records the cache
 * counters Claude Code reports for each request, publishes the aggregate to
 * the plugin's `cache-stats` extension state for the composer banner, and can
 * stop later turns once a run of low-hit requests is long enough.
 */

/** The plugin id bb derives from this package's name. */
export const CLAUDE_CACHE_STATS_PLUGIN_ID = "provider-claude-code-variant";

/** Local extension kind name, namespaced with the plugin id on the wire. */
export const CLAUDE_CACHE_STATS_KIND = "cache-stats";

/** What the provider bridge sends as `extensionKind`, and the server validates. */
export const CLAUDE_CACHE_STATS_STATE_KIND = `${CLAUDE_CACHE_STATS_PLUGIN_ID}/${CLAUDE_CACHE_STATS_KIND}`;

export const claudeCacheStatsPolicySchema = z.object({
  /** Recent requests averaged in the banner. */
  windowSize: z.number().int().min(1).max(200).default(20),
  /** A request counts as a low cache hit below this percent. */
  minHitPercent: z.number().min(0).max(100).default(20),
  /** Consecutive low-hit requests that stop later turns; 0 never stops. */
  consecutiveRequests: z.number().int().min(0).max(1_000).default(0),
});
export type ClaudeCacheStatsPolicy = z.infer<
  typeof claudeCacheStatsPolicySchema
>;

export const DEFAULT_CLAUDE_CACHE_STATS_POLICY: ClaudeCacheStatsPolicy = {
  windowSize: 20,
  minHitPercent: 20,
  consecutiveRequests: 0,
};

export const claudeCacheStatsSampleSchema = z.object({
  /** Epoch milliseconds when the bridge recorded the request. */
  at: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  cacheReadInputTokens: z.number().int().nonnegative(),
  cacheWriteInputTokens: z.number().int().nonnegative(),
  /** input + cache read + cache write: the whole prompt this request sent. */
  promptTokens: z.number().int().positive(),
  /** cache read / prompt, rounded to two decimals. */
  hitPercent: z.number().min(0).max(100),
  outputTokens: z.number().int().nonnegative().default(0),
  /** Model that served the request, as the gateway named it. */
  model: z.string().nullable().default(null),
  /** Output tokens over the request's wall time; null when unmeasured. */
  tokensPerSecond: z.number().nonnegative().nullable().default(null),
});
export type ClaudeCacheStatsSample = z.infer<
  typeof claudeCacheStatsSampleSchema
>;

/**
 * Lifetime totals for the thread. They survive process restarts through the
 * bridge's data directory, so a conversation resumed days later keeps counting
 * from where it stopped.
 */
export const claudeCacheStatsTotalsSchema = z.object({
  /** Requests whose usage was measured, plus failed ones. */
  requests: z.number().int().nonnegative().default(0),
  failedRequests: z.number().int().nonnegative().default(0),
  /**
   * API attempts the provider refused and Claude Code retried with backoff.
   *
   * A retried attempt never finished its request, so it is not counted in
   * `requests` or `failedRequests`; the eventual retry usually does finish it.
   * The card counts them anyway, because a gateway answering HTTP 502 several
   * times is a real error the request-success rate would otherwise hide.
   */
  retriedAttempts: z.number().int().nonnegative().default(0),
  /**
   * Requests whose cache hit fell under the threshold in force when they were
   * recorded. Unlike `consecutiveLow` this never resets, so the card can show
   * how often the thread missed the cache in total.
   */
  lowHitRequests: z.number().int().nonnegative().default(0),
  inputTokens: z.number().int().nonnegative().default(0),
  outputTokens: z.number().int().nonnegative().default(0),
  cacheReadInputTokens: z.number().int().nonnegative().default(0),
  cacheWriteInputTokens: z.number().int().nonnegative().default(0),
  /**
   * Sum of the API time measured for finished turns: each request Claude Code
   * reported, plus a compaction the bridge timed itself.
   */
  apiDurationMs: z.number().int().nonnegative().default(0),
  /** Sum of the wall time tool calls spent between their start and result. */
  toolDurationMs: z.number().int().nonnegative().default(0),
  /** Output tokens from requests whose time was measured, for the average rate. */
  timedOutputTokens: z.number().int().nonnegative().default(0),
  /** Time of those same requests. */
  timedDurationMs: z.number().int().nonnegative().default(0),
  compactions: z.number().int().nonnegative().default(0),
  turns: z.number().int().nonnegative().default(0),
  startedAt: z.number().int().nonnegative().nullable().default(null),
  updatedAt: z.number().int().nonnegative().nullable().default(null),
});
export type ClaudeCacheStatsTotals = z.infer<
  typeof claudeCacheStatsTotalsSchema
>;

export const claudeCacheStatsStateSchema = z.object({
  version: z.literal(1),
  windowSize: z.number().int().min(1),
  minHitPercent: z.number().min(0).max(100),
  consecutiveRequests: z.number().int().min(0),
  /** Samples currently in the averaging window. */
  requests: z.number().int().nonnegative(),
  averageHitPercent: z.number().min(0).max(100).nullable(),
  lowestHitPercent: z.number().min(0).max(100).nullable(),
  last: claudeCacheStatsSampleSchema.nullable(),
  /** Consecutive requests below `minHitPercent`, including ones older than the window. */
  consecutiveLow: z.number().int().nonnegative(),
  /** Whether the policy now refuses new turns on this thread. */
  stopped: z.boolean(),
  stoppedAt: z.number().int().nonnegative().nullable(),
  contextUsedTokens: z.number().int().nonnegative().nullable(),
  contextWindowTokens: z.number().int().positive().nullable(),
  /** Model of the last measured request, or of the last speed reading. */
  lastModel: z.string().nullable().default(null),
  /** Output tokens per second for the last measured request. */
  lastTokensPerSecond: z.number().nonnegative().nullable().default(null),
  /** Wall time of the last request, measured from sending its prompt. */
  lastRequestLatencyMs: z
    .number()
    .int()
    .nonnegative()
    .nullable()
    .default(null),
  /** What Claude Code reported as the last turn's API time. */
  lastApiDurationMs: z.number().int().nonnegative().nullable().default(null),
  /** Lifetime counters for the whole conversation. */
  totals: claudeCacheStatsTotalsSchema,
  /** Whole-session cache hit: all cache reads over all prompt tokens. */
  sessionHitPercent: z.number().min(0).max(100).nullable().default(null),
  /** Average output rate over every measured request; null before the first. */
  averageTokensPerSecond: z.number().nonnegative().nullable().default(null),
});
export type ClaudeCacheStatsState = z.infer<typeof claudeCacheStatsStateSchema>;

/** What the bridge writes to disk so totals survive a restart. */
export const claudeCacheStatsPersistedSchema = z.object({
  // Version 2 adds `timedOutputTokens`/`timedDurationMs` for the average rate.
  // Version 1 is still read: it summed whole-turn times into `apiDurationMs`,
  // which double counted a turn's wait, so that field is reset on load.
  version: z.union([z.literal(1), z.literal(2)]),
  totals: claudeCacheStatsTotalsSchema,
  samples: z.array(claudeCacheStatsSampleSchema).max(200).default([]),
  seenIds: z.array(z.string()).max(512).default([]),
  last: claudeCacheStatsSampleSchema.nullable().default(null),
  lastModel: z.string().nullable().default(null),
  lastTokensPerSecond: z.number().nonnegative().nullable().default(null),
  lastRequestLatencyMs: z.number().int().nonnegative().nullable().default(null),
  lastApiDurationMs: z.number().int().nonnegative().nullable().default(null),
  /**
   * The CLI's last reported session-total API time. Kept so the next turn's
   * own API time can be derived from the running total after a restart.
   */
  resultApiDurationMs: z.number().int().nonnegative().nullable().default(null),
  consecutiveLow: z.number().int().nonnegative().default(0),
  stoppedAt: z.number().int().nonnegative().nullable().default(null),
});
export type ClaudeCacheStatsPersisted = z.infer<
  typeof claudeCacheStatsPersistedSchema
>;

/** Data the snapshot merges in from the thread translator. */
export interface ClaudeCacheStatsContext {
  contextUsedTokens: number | null;
  contextWindowTokens: number | null;
}

export interface ClaudeCacheStatsSampleInput {
  inputTokens?: number | undefined;
  cacheReadInputTokens?: number | undefined;
  cacheWriteInputTokens?: number | undefined;
  outputTokens?: number | undefined;
  model?: string | null | undefined;
  tokensPerSecond?: number | null | undefined;
}

/** What one finished turn reported about itself. */
export interface ClaudeCacheStatsTurnInput {
  /**
   * The CLI's session-total API time at this turn's end.
   *
   * The CLI keeps this in its cost ledger and reports the running total on
   * every `result`, not the turn's own share, so it must be differenced
   * against the previous result before it means anything. It covers the main
   * loop, subagents, and retries, and a resumed session restores the ledger
   * from the transcript.
   */
  cumulativeApiDurationMs?: number | null | undefined;
  /** Output tokens the turn produced, for the rate. */
  outputTokens?: number | null | undefined;
  /** A rate the bridge measured itself, used when the CLI reported none. */
  tokensPerSecond?: number | null | undefined;
}

function toCount(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : 0;
}

function averageTokensPerSecond(
  totals: ClaudeCacheStatsTotals,
): number | null {
  if (totals.timedOutputTokens <= 0 || totals.timedDurationMs <= 0) {
    return null;
  }
  return (
    Math.round(
      (totals.timedOutputTokens / (totals.timedDurationMs / 1_000)) * 10,
    ) / 10
  );
}

function sessionHitPercent(totals: ClaudeCacheStatsTotals): number | null {
  const prompt =
    totals.inputTokens + totals.cacheReadInputTokens + totals.cacheWriteInputTokens;
  return prompt <= 0 ? null : roundPercent((totals.cacheReadInputTokens / prompt) * 100);
}

function roundPercent(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Builds one request's sample, or null when the request carried no prompt
 * counters. A gateway that zeroes the usage block leaves the request unknown
 * rather than a zero-percent hit, so it neither counts toward nor breaks a
 * low-hit run.
 */
export function createClaudeCacheStatsSample(
  input: ClaudeCacheStatsSampleInput,
  at: number = Date.now(),
): ClaudeCacheStatsSample | null {
  const inputTokens = toCount(input.inputTokens);
  const cacheReadInputTokens = toCount(input.cacheReadInputTokens);
  const cacheWriteInputTokens = toCount(input.cacheWriteInputTokens);
  const promptTokens = inputTokens + cacheReadInputTokens + cacheWriteInputTokens;
  if (promptTokens <= 0) {
    return null;
  }
  return {
    at,
    inputTokens,
    cacheReadInputTokens,
    cacheWriteInputTokens,
    promptTokens,
    hitPercent: roundPercent((cacheReadInputTokens / promptTokens) * 100),
    outputTokens: toCount(input.outputTokens),
    model:
      typeof input.model === "string" && input.model.length > 0
        ? input.model
        : null,
    tokensPerSecond:
      typeof input.tokensPerSecond === "number" &&
      Number.isFinite(input.tokensPerSecond) &&
      input.tokensPerSecond > 0
        ? Math.round(input.tokensPerSecond * 10) / 10
        : null,
  };
}

/** Message ids remembered for de-duplication; Claude Code re-sends each one. */
const SEEN_MESSAGE_ID_LIMIT = 512;

/**
 * Rolling prompt-cache statistics for one conversation.
 *
 * Claude Code forwards the same assistant message several times (once per
 * content block and again when the message settles), so samples are keyed by
 * the API message id and repeats are ignored.
 */
export class ClaudeCacheStatsTracker {
  private readonly seenMessageIds: string[] = [];
  private readonly seen = new Set<string>();
  private samples: ClaudeCacheStatsSample[] = [];
  private last: ClaudeCacheStatsSample | null = null;
  private lastModel: string | null = null;
  private lastTokensPerSecond: number | null = null;
  private consecutiveLow = 0;
  private stoppedAt: number | null = null;
  private lastRequestLatencyMs: number | null = null;
  private lastApiDurationMs: number | null = null;
  /** The CLI's running session-total API time, as of the last result. */
  private resultApiDurationMs: number | null = null;
  private totals: ClaudeCacheStatsTotals = claudeCacheStatsTotalsSchema.parse(
    {},
  );
  /** What each request already contributed, keyed by API message id. */
  private readonly timedByMessage = new Map<
    string,
    { durationMs: number; outputTokens: number }
  >();
  private readonly failed = new Set<string>();
  private readonly retried = new Set<string>();

  constructor(private policy: ClaudeCacheStatsPolicy = DEFAULT_CLAUDE_CACHE_STATS_POLICY) {}

  /** Rebuilds a tracker from what the bridge saved before it restarted. */
  static restore(
    persisted: ClaudeCacheStatsPersisted,
    policy: ClaudeCacheStatsPolicy = DEFAULT_CLAUDE_CACHE_STATS_POLICY,
  ): ClaudeCacheStatsTracker {
    const tracker = new ClaudeCacheStatsTracker(policy);
    tracker.totals = {
      ...persisted.totals,
      // Version 1 added whole-turn API time on top of per-request time; keep
      // the token, tool and compaction totals and start the time total over.
      apiDurationMs: persisted.version === 1 ? 0 : persisted.totals.apiDurationMs,
    };
    tracker.samples = [...persisted.samples];
    for (const id of persisted.seenIds) {
      tracker.seen.add(id);
      tracker.seenMessageIds.push(id);
    }
    tracker.last = persisted.last;
    tracker.lastModel = persisted.lastModel;
    tracker.lastTokensPerSecond = persisted.lastTokensPerSecond;
    tracker.lastRequestLatencyMs = persisted.lastRequestLatencyMs;
    tracker.lastApiDurationMs = persisted.lastApiDurationMs;
    tracker.resultApiDurationMs = persisted.resultApiDurationMs;
    tracker.consecutiveLow = persisted.consecutiveLow;
    tracker.stoppedAt = persisted.stoppedAt;
    tracker.trimWindow();
    return tracker;
  }

  /** Everything the bridge must keep to resume these totals after a restart. */
  toPersisted(): ClaudeCacheStatsPersisted {
    return {
      version: 2,
      totals: { ...this.totals },
      samples: [...this.samples],
      seenIds: [...this.seenMessageIds],
      last: this.last,
      lastModel: this.lastModel,
      lastTokensPerSecond: this.lastTokensPerSecond,
      lastRequestLatencyMs: this.lastRequestLatencyMs,
      lastApiDurationMs: this.lastApiDurationMs,
      resultApiDurationMs: this.resultApiDurationMs,
      consecutiveLow: this.consecutiveLow,
      stoppedAt: this.stoppedAt,
    };
  }

  getPolicy(): ClaudeCacheStatsPolicy {
    return this.policy;
  }

  /**
   * Adopts a changed policy. Re-derives the low-hit run from the samples still
   * in the window and lets the stop go once the run no longer qualifies, so
   * turning the feature off or loosening the threshold resumes turns.
   */
  applyPolicy(policy: ClaudeCacheStatsPolicy): void {
    this.policy = policy;
    this.trimWindow();
    this.consecutiveLow = this.countTrailingLow(this.samples);
    if (
      policy.consecutiveRequests === 0 ||
      this.consecutiveLow < policy.consecutiveRequests
    ) {
      this.stoppedAt = null;
    }
  }

  /** Records one request; false for an id that was already counted. */
  record(messageId: string, sample: ClaudeCacheStatsSample): boolean {
    if (this.seen.has(messageId)) {
      return false;
    }
    this.seen.add(messageId);
    this.seenMessageIds.push(messageId);
    if (this.seenMessageIds.length > SEEN_MESSAGE_ID_LIMIT) {
      const dropped = this.seenMessageIds.shift();
      if (dropped !== undefined) {
        this.seen.delete(dropped);
      }
    }
    const first = this.totals.startedAt === null;
    const isLowHit = sample.hitPercent < this.policy.minHitPercent;
    this.totals = {
      ...this.totals,
      requests: this.totals.requests + 1,
      lowHitRequests:
        this.totals.lowHitRequests + (isLowHit ? 1 : 0),
      inputTokens: this.totals.inputTokens + sample.inputTokens,
      outputTokens: this.totals.outputTokens + sample.outputTokens,
      cacheReadInputTokens:
        this.totals.cacheReadInputTokens + sample.cacheReadInputTokens,
      cacheWriteInputTokens:
        this.totals.cacheWriteInputTokens + sample.cacheWriteInputTokens,
      startedAt: first ? sample.at : this.totals.startedAt,
      updatedAt: sample.at,
    };
    this.samples.push(sample);
    this.last = sample;
    if (sample.model !== null) {
      this.lastModel = sample.model;
    }
    if (sample.tokensPerSecond !== null) {
      this.lastTokensPerSecond = sample.tokensPerSecond;
    }
    this.trimWindow();
    this.consecutiveLow = isLowHit ? this.consecutiveLow + 1 : 0;
    if (
      this.stoppedAt === null &&
      this.policy.consecutiveRequests > 0 &&
      this.consecutiveLow >= this.policy.consecutiveRequests
    ) {
      this.stoppedAt = sample.at;
    }
    return true;
  }

  /** Whether the policy refuses the thread's next turn. */
  shouldStopTurn(): boolean {
    return this.stoppedAt !== null;
  }

  /** Requests in the current low-hit run, counted even past the window. */
  getConsecutiveLow(): number {
    return this.consecutiveLow;
  }

  /**
   * Records an output rate measured outside a cache sample, such as the
   * official API whose streamed delta carries only output tokens.
   */
  recordSpeed(tokensPerSecond: number, model: string | null): void {
    if (!Number.isFinite(tokensPerSecond) || tokensPerSecond <= 0) {
      return;
    }
    this.lastTokensPerSecond = Math.round(tokensPerSecond * 10) / 10;
    if (model !== null) {
      this.lastModel = model;
    }
  }

  /**
   * Adopts a finished turn's own numbers: how much API time the turn added and
   * the output tokens it produced, which together give its rate.
   *
   * The CLI reports session-cumulative API time, so the turn's share is the
   * growth since the previous result. A value below the previous one means a
   * new CLI process started over, and the value already is the turn's own.
   * A result reporting no API time at all carries no reading: a compaction
   * resets the CLI's ledger and the result that follows it reports the reset
   * as the turn's own zero, so the previous total is kept and the next turn is
   * still differenced against it rather than against zero.
   *
   * `applyToLast: false` keeps the card on the last request's own readings,
   * which is what the bridge does whenever it timed the turn's requests
   * itself; the turn figure is then only a cross-check.
   *
   * Returns the turn's own API time, or null when the result carried none.
   */
  recordTurn(
    turn: ClaudeCacheStatsTurnInput,
    options: { applyToLast?: boolean } = {},
  ): number | null {
    const cumulativeApiDurationMs =
      typeof turn.cumulativeApiDurationMs === "number" &&
      Number.isFinite(turn.cumulativeApiDurationMs) &&
      turn.cumulativeApiDurationMs > 0
        ? Math.round(turn.cumulativeApiDurationMs)
        : null;
    let apiDurationMs: number | null = null;
    if (cumulativeApiDurationMs !== null) {
      const previous = this.resultApiDurationMs;
      apiDurationMs =
        previous !== null && cumulativeApiDurationMs >= previous
          ? cumulativeApiDurationMs - previous
          : cumulativeApiDurationMs;
      this.resultApiDurationMs = cumulativeApiDurationMs;
    }
    const applyToLast = options.applyToLast !== false;
    if (applyToLast && apiDurationMs !== null) {
      this.lastApiDurationMs = apiDurationMs;
      this.lastRequestLatencyMs = apiDurationMs;
    }
    const outputTokens =
      typeof turn.outputTokens === "number" &&
      Number.isFinite(turn.outputTokens) &&
      turn.outputTokens > 0
        ? turn.outputTokens
        : null;
    if (!applyToLast) {
      return apiDurationMs;
    }
    // The rate covers the whole request, so it matches what the provider's
    // own dashboard reports for it: output tokens over the API time.
    const measuredRate =
      typeof turn.tokensPerSecond === "number" &&
      Number.isFinite(turn.tokensPerSecond) &&
      turn.tokensPerSecond > 0
        ? turn.tokensPerSecond
        : null;
    if (measuredRate !== null) {
      this.lastTokensPerSecond = Math.round(measuredRate * 10) / 10;
    } else if (
      outputTokens !== null &&
      apiDurationMs !== null &&
      apiDurationMs > 0
    ) {
      this.lastTokensPerSecond =
        Math.round((outputTokens / (apiDurationMs / 1_000)) * 10) / 10;
    }
    return apiDurationMs;
  }

  /** Marks a request as failed; counts it once even if it reports repeatedly. */
  recordFailure(messageId: string, at: number = Date.now()): boolean {
    if (this.failed.has(messageId)) {
      return false;
    }
    this.failed.add(messageId);
    if (!this.seen.has(messageId)) {
      // A request that failed before reporting usage still happened.
      this.touchRequest(at);
    }
    this.totals = {
      ...this.totals,
      failedRequests: this.totals.failedRequests + 1,
      startedAt: this.totals.startedAt ?? at,
      updatedAt: at,
    };
    return true;
  }

  /**
   * Counts one retried API attempt, once per SDK message.
   *
   * The attempt is not a request: Claude Code retries it and the retry or a
   * later attempt finishes the request, which reports its own usage sample.
   * So this only bumps `retriedAttempts`, leaving `requests` and the success
   * rate describing finished requests.
   */
  recordRetry(retryId: string, at: number = Date.now()): boolean {
    if (this.retried.has(retryId)) {
      return false;
    }
    this.retried.add(retryId);
    this.totals = {
      ...this.totals,
      retriedAttempts: this.totals.retriedAttempts + 1,
      startedAt: this.totals.startedAt ?? at,
      updatedAt: at,
    };
    return true;
  }

  /**
   * Records one finished request's own time and rate, and adds the time to the
   * session total. A turn with several requests therefore reports each one as
   * it completes rather than one running total for the whole turn.
   */
  recordRequestTiming(
    timing: {
      messageId: string | null;
      latencyMs: number | null;
      tokensPerSecond: number | null;
      outputTokens?: number | null;
    },
    at: number = Date.now(),
  ): void {
    if (
      timing.latencyMs !== null &&
      Number.isFinite(timing.latencyMs) &&
      timing.latencyMs > 0
    ) {
      const latencyMs = Math.round(timing.latencyMs);
      const outputTokens =
        typeof timing.outputTokens === "number" &&
        Number.isFinite(timing.outputTokens) &&
        timing.outputTokens > 0
          ? Math.round(timing.outputTokens)
          : 0;
      this.lastRequestLatencyMs = latencyMs;
      this.lastApiDurationMs = latencyMs;
      // One response reports several deltas as its content blocks finish. Each
      // carries the counts so far, so a request adds only what grew since its
      // previous delta instead of counting the same wait again.
      const previous =
        timing.messageId === null
          ? undefined
          : this.timedByMessage.get(timing.messageId);
      const addedDurationMs = Math.max(0, latencyMs - (previous?.durationMs ?? 0));
      const addedOutputTokens = Math.max(
        0,
        outputTokens - (previous?.outputTokens ?? 0),
      );
      if (timing.messageId !== null && this.timedByMessage.size > 512) {
        const oldest = this.timedByMessage.keys().next().value;
        if (oldest !== undefined) {
          this.timedByMessage.delete(oldest);
        }
      }
      if (timing.messageId !== null) {
        this.timedByMessage.set(timing.messageId, {
          durationMs: Math.max(latencyMs, previous?.durationMs ?? 0),
          outputTokens: Math.max(outputTokens, previous?.outputTokens ?? 0),
        });
      }
      this.totals = {
        ...this.totals,
        apiDurationMs: this.totals.apiDurationMs + addedDurationMs,
        // Weighted average: every measured request contributes its own tokens
        // and time, so a short request does not weigh the same as a long one.
        timedOutputTokens: this.totals.timedOutputTokens + addedOutputTokens,
        timedDurationMs: this.totals.timedDurationMs + addedDurationMs,
        updatedAt: at,
      };
    }
    if (
      timing.tokensPerSecond !== null &&
      Number.isFinite(timing.tokensPerSecond) &&
      timing.tokensPerSecond > 0
    ) {
      this.lastTokensPerSecond =
        Math.round(timing.tokensPerSecond * 10) / 10;
    }
  }

  /** Adds the wall time one tool call spent running. */
  recordToolDuration(durationMs: number, at: number = Date.now()): void {
    if (!Number.isFinite(durationMs) || durationMs <= 0) {
      return;
    }
    this.totals = {
      ...this.totals,
      toolDurationMs: this.totals.toolDurationMs + Math.round(durationMs),
      updatedAt: at,
    };
  }

  /** A compaction boundary means Claude rewrote the conversation context. */
  recordCompaction(at: number = Date.now()): void {
    this.totals = {
      ...this.totals,
      compactions: this.totals.compactions + 1,
      updatedAt: at,
    };
  }

  /**
   * Records the time a compaction spent in the CLI, and adopts it as the last
   * reading.
   *
   * A compaction is one request with no tools, so its wall time is its API
   * time. The CLI reports nothing for it — the result that follows carries the
   * reset ledger as zero — so without this the card shows a compaction that
   * took seconds as 0ms.
   */
  recordCompactionDuration(durationMs: number, at: number = Date.now()): void {
    if (!Number.isFinite(durationMs) || durationMs <= 0) {
      return;
    }
    const measured = Math.round(durationMs);
    this.lastRequestLatencyMs = measured;
    this.lastApiDurationMs = measured;
    this.totals = {
      ...this.totals,
      apiDurationMs: this.totals.apiDurationMs + measured,
      updatedAt: at,
    };
  }

  /**
   * Counts a finished turn. `fallbackApiDurationMs` is added only when the
   * bridge recorded no per-request time for the turn, since the CLI's turn
   * figure covers the same wait the per-request measurements already summed.
   */
  finishTurn(
    fallbackApiDurationMs: number | null,
    at: number = Date.now(),
  ): void {
    this.totals = {
      ...this.totals,
      turns: this.totals.turns + 1,
      apiDurationMs:
        this.totals.apiDurationMs +
        (fallbackApiDurationMs !== null &&
        Number.isFinite(fallbackApiDurationMs) &&
        fallbackApiDurationMs > 0
          ? Math.round(fallbackApiDurationMs)
          : 0),
      updatedAt: at,
    };
  }

  private touchRequest(at: number): void {
    this.totals = {
      ...this.totals,
      requests: this.totals.requests + 1,
      startedAt: this.totals.startedAt ?? at,
      updatedAt: at,
    };
  }

  snapshot(context: ClaudeCacheStatsContext): ClaudeCacheStatsState {
    const hitPercents = this.samples.map((sample) => sample.hitPercent);
    return {
      version: 1,
      windowSize: this.policy.windowSize,
      minHitPercent: this.policy.minHitPercent,
      consecutiveRequests: this.policy.consecutiveRequests,
      requests: this.samples.length,
      averageHitPercent:
        hitPercents.length === 0
          ? null
          : roundPercent(
              hitPercents.reduce((sum, value) => sum + value, 0) /
                hitPercents.length,
            ),
      lowestHitPercent:
        hitPercents.length === 0 ? null : Math.min(...hitPercents),
      last: this.last,
      consecutiveLow: this.consecutiveLow,
      stopped: this.shouldStopTurn(),
      stoppedAt: this.stoppedAt,
      contextUsedTokens: context.contextUsedTokens,
      contextWindowTokens: context.contextWindowTokens,
      lastModel: this.lastModel,
      lastTokensPerSecond: this.lastTokensPerSecond,
      lastRequestLatencyMs: this.lastRequestLatencyMs,
      lastApiDurationMs: this.lastApiDurationMs,
      totals: { ...this.totals },
      sessionHitPercent: sessionHitPercent(this.totals),
      averageTokensPerSecond: averageTokensPerSecond(this.totals),
    };
  }

  private trimWindow(): void {
    const overflow = this.samples.length - this.policy.windowSize;
    if (overflow > 0) {
      this.samples = this.samples.slice(overflow);
    }
  }

  private countTrailingLow(samples: readonly ClaudeCacheStatsSample[]): number {
    let count = 0;
    for (let index = samples.length - 1; index >= 0; index -= 1) {
      const sample = samples[index];
      if (sample === undefined || sample.hitPercent >= this.policy.minHitPercent) {
        break;
      }
      count += 1;
    }
    return count;
  }
}
