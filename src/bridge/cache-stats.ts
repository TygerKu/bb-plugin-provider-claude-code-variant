import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import {
  createClaudeCacheStatsSample,
  type ClaudeCacheStatsSample,
} from "../cache-stats.js";
import {
  claudeApiRetryMessageSchema,
  claudeAssistantUsageMessageSchema,
  streamMessageDeltaSchema,
} from "../schemas.js";

export interface ClaudeCacheStatsMessageSample {
  /** The Anthropic message id used to drop Claude Code's repeated forwards. */
  messageId: string;
  sample: ClaudeCacheStatsSample;
  at: number;
}

/** The API message id that de-duplicates Claude Code's repeated forwards. */
export function readClaudeCacheStatsRequestId(
  message: SDKMessage,
): string | null {
  return readMessageId(message);
}

/** True when the assistant message reports a failed request. */
export function isClaudeCacheStatsFailure(message: SDKMessage): boolean {
  if (message.type !== "assistant") {
    return false;
  }
  const record = message as { error?: unknown };
  return typeof record.error === "string" && record.error.length > 0;
}

/**
 * The SDK id of a retried API attempt, or null for any other message.
 *
 * Claude Code emits one `api_retry` message per refused attempt before it
 * waits and tries again; its uuid makes a repeated forward count once.
 */
export function readClaudeCacheStatsRetryId(
  message: SDKMessage,
): string | null {
  if (!claudeApiRetryMessageSchema.safeParse(message).success) {
    return null;
  }
  const record = message as { uuid?: unknown };
  return typeof record.uuid === "string" && record.uuid.length > 0
    ? record.uuid
    : null;
}

function readMessageId(message: SDKMessage): string | null {
  if (message.type !== "assistant") {
    return null;
  }
  const nested = message.message as { id?: unknown } | null | undefined;
  if (typeof nested?.id === "string" && nested.id.length > 0) {
    return nested.id;
  }
  const uuid = message.uuid;
  return typeof uuid === "string" && uuid.length > 0 ? uuid : null;
}

/**
 * Reads the prompt-cache counters Claude Code reports for one request.
 *
 * Subagent requests are skipped: their first request always reads an empty
 * cache, so counting them would trip the stop on ordinary delegation. A
 * message whose usage block is absent or zeroed reports nothing.
 */
export function readClaudeCacheStatsMessage(
  message: SDKMessage,
  at: number = Date.now(),
): ClaudeCacheStatsMessageSample | null {
  if (message.type !== "assistant") {
    return null;
  }
  if (message.parent_tool_use_id) {
    return null;
  }
  const parsed = claudeAssistantUsageMessageSchema.safeParse(message.message);
  if (!parsed.success || parsed.data.usage === undefined) {
    return null;
  }
  const usage = parsed.data.usage;
  // Without either cache counter the request says nothing about caching; a
  // gateway that reports only input and output tokens is unknown, not a miss.
  if (
    usage.cache_read_input_tokens === undefined &&
    usage.cache_creation_input_tokens === undefined
  ) {
    return null;
  }
  const nested = message.message as { model?: unknown } | null | undefined;
  const sample = createClaudeCacheStatsSample(
    {
      inputTokens: usage.input_tokens,
      cacheReadInputTokens: usage.cache_read_input_tokens,
      cacheWriteInputTokens: usage.cache_creation_input_tokens,
      outputTokens: usage.output_tokens,
      model: typeof nested?.model === "string" ? nested.model : null,
    },
    at,
  );
  const messageId = readMessageId(message);
  if (sample === null || messageId === null) {
    return null;
  }
  return { messageId, sample, at };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What one finished request contributed: its cache sample, its time, its rate. */
export interface ClaudeCacheStatsStreamReading {
  messageId: string | null;
  sample: ClaudeCacheStatsSample | null;
  model: string | null;
  outputTokens: number;
  /** Wall time from the request's start to its closing delta. */
  requestLatencyMs: number | null;
  /** This request's output tokens over its wall time. */
  tokensPerSecond: number | null;
}

/**
 * Reads prompt-cache counters from the streamed response.
 *
 * Some gateways zero the `usage` of the buffered assistant message and report
 * the real input and cache counts only on the streamed `message_delta`. The
 * delta carries no message id, so the id announced by the preceding
 * `message_start` keys the sample; without it the request is skipped rather
 * than counted twice if the assistant message reports the same request later.
 *
 * Time is measured per request, and a request starts when the bridge hands
 * Claude Code its input: the prompt push, or a tool result. The bridge marks
 * that with `noteRequestStart`, and the closing delta measures the span. Tool
 * execution happens between the result and the next request, so it stays out
 * of the number, and a turn that makes several requests adds them one by one
 * instead of reporting one growing total.
 */
export class ClaudeCacheStatsStreamReader {
  private currentMessageId: string | null = null;
  private currentModel: string | null = null;
  private requestStartedAt: number | null = null;
  /**
   * The request clock captured when the current message was announced.
   *
   * Claude Code delivers a message's trailing `message_delta` on its own
   * schedule: when a tool runs fast, the tool result reaches the bridge first,
   * which moves `requestStartedAt` to the next request. Measuring the trailing
   * delta against that moved clock reported the gap to the tool result (tens of
   * milliseconds) instead of the request, and a response of a few hundred
   * tokens over 40ms read as tens of thousands of tokens per second. Pinning
   * the clock per message keeps every delta of one response measured from the
   * request that produced it, whatever order the tool result arrives in.
   */
  private messageRequestStartedAt: number | null = null;

  /**
   * Marks the start of the next request: the prompt was pushed, or a tool
   * result was delivered and Claude Code is about to ask again.
   *
   * `message_start` captures this value for the message it announces, so a
   * later tool result cannot retime a response that is still streaming.
   */
  noteRequestStart(at: number = Date.now()): void {
    this.requestStartedAt = at;
  }

  read(
    message: SDKMessage,
    at: number = Date.now(),
  ): ClaudeCacheStatsStreamReading | null {
    if (message.type !== "stream_event") {
      return null;
    }
    const event = (message as { event?: unknown }).event;
    if (!isRecord(event)) {
      return null;
    }
    // A subagent stream is skipped before its `message_start` is read: its id
    // and model would otherwise replace the top-level request's, so the parent
    // could key its next delta by a subagent's id.
    if (message.parent_tool_use_id) {
      return null;
    }
    if (event.type === "message_start") {
      const nested = isRecord(event.message) ? event.message : null;
      const id = nested?.id;
      this.currentMessageId =
        typeof id === "string" && id.length > 0 ? id : null;
      this.currentModel =
        typeof nested?.model === "string" && nested.model.length > 0
          ? nested.model
          : null;
      this.messageRequestStartedAt = this.requestStartedAt;
      return null;
    }
    if (event.type !== "message_delta") {
      return null;
    }
    const parsed = streamMessageDeltaSchema.safeParse(event);
    if (!parsed.success || parsed.data.usage === undefined) {
      return null;
    }
    const usage = parsed.data.usage;
    const outputTokens =
      typeof usage.output_tokens === "number" && usage.output_tokens > 0
        ? usage.output_tokens
        : 0;
    const hasCacheCounters =
      usage.cache_read_input_tokens !== undefined ||
      usage.cache_creation_input_tokens !== undefined;
    // The clock is not restarted here: Claude Code re-sends a delta for each
    // content block of one response, so restarting per delta measured the gap
    // between two adjacent blocks (tens of milliseconds) instead of the
    // request. Only the prompt push and a tool result move the start, and the
    // start pinned by this message's `message_start` is what gets measured, so
    // a tool result delivered before the trailing delta cannot shrink it.
    const requestLatencyMs =
      this.messageRequestStartedAt === null || this.currentMessageId === null
        ? null
        : Math.max(0, at - this.messageRequestStartedAt);
    const tokensPerSecond =
      outputTokens > 0 && requestLatencyMs !== null && requestLatencyMs > 0
        ? outputTokens / (requestLatencyMs / 1_000)
        : null;
    const sample =
      hasCacheCounters && this.currentMessageId !== null
        ? createClaudeCacheStatsSample(
            {
              inputTokens: usage.input_tokens,
              cacheReadInputTokens: usage.cache_read_input_tokens,
              cacheWriteInputTokens: usage.cache_creation_input_tokens,
              outputTokens,
              model: this.currentModel,
            },
            at,
          )
        : null;
    if (sample === null && tokensPerSecond === null) {
      return null;
    }
    return {
      messageId: this.currentMessageId,
      sample,
      model: this.currentModel,
      outputTokens,
      requestLatencyMs,
      tokensPerSecond,
    };
  }
}


/**
 * Reads the turn numbers Claude Code puts on its `result` message.
 *
 * `duration_api_ms` is the CLI's cost ledger, and the ledger reports its
 * running total on every result rather than the turn's share: on a session
 * with two turns of 18.8s and 17.5s the results carried 18784 and 36300. The
 * caller differences consecutive values to get the turn's own API time, which
 * covers retries and subagents and matches the CLI's own request spans.
 */
export function readClaudeCacheStatsTurn(message: SDKMessage): {
  cumulativeApiDurationMs: number | null;
  outputTokens: number | null;
} | null {
  if (message.type !== "result") {
    return null;
  }
  const result = message as {
    duration_api_ms?: unknown;
    usage?: unknown;
  };
  const cumulativeApiDurationMs =
    typeof result.duration_api_ms === "number" &&
    Number.isFinite(result.duration_api_ms) &&
    result.duration_api_ms >= 0
      ? Math.round(result.duration_api_ms)
      : null;
  const resultUsage = isRecord(result.usage) ? result.usage : null;
  const rawOutputTokens = resultUsage?.output_tokens;
  const outputTokens =
    typeof rawOutputTokens === "number" &&
    Number.isFinite(rawOutputTokens) &&
    rawOutputTokens > 0
      ? Math.round(rawOutputTokens)
      : null;
  if (cumulativeApiDurationMs === null && outputTokens === null) {
    return null;
  }
  return { cumulativeApiDurationMs, outputTokens };
}

/** What the refused turn reports; it names the escape hatch. */
export function describeClaudeCacheStatsStop(args: {
  consecutiveLow: number;
  minHitPercent: number;
}): string {
  return (
    `Claude requests are missing the prompt cache: ${args.consecutiveLow} requests in a row ` +
    `read under ${args.minHitPercent}% from the cache. Later turns are stopped for this thread ` +
    "so the gateway cannot keep burning quota. Change the cache settings to resume."
  );
}
