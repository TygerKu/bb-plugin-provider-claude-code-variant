import { describe, expect, it } from "vitest";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import {
  ClaudeCacheStatsStreamReader,
  describeClaudeCacheStatsStop,
  readClaudeCacheStatsMessage,
  readClaudeCacheStatsRetryId,
  readClaudeCacheStatsTurn,
} from "./cache-stats.js";

function assistantMessage(args: {
  id?: string;
  parentToolUseId?: string | null;
  usage?: Record<string, unknown> | null;
  uuid?: string;
}): SDKMessage {
  return {
    type: "assistant",
    message: {
      ...(args.id === undefined ? {} : { id: args.id }),
      type: "message",
      role: "assistant",
      model: "claude-sonnet-5",
      content: [{ type: "text", text: "hi", citations: [] }],
      container: null,
      context_management: null,
      stop_details: null,
      stop_reason: "end_turn",
      stop_sequence: null,
      ...(args.usage === undefined || args.usage === null
        ? {}
        : { usage: args.usage }),
    },
    parent_tool_use_id: args.parentToolUseId ?? null,
    uuid: args.uuid ?? "00000000-0000-4000-8000-000000000001",
    session_id: "session-1",
  } as unknown as SDKMessage;
}

describe("readClaudeCacheStatsMessage", () => {
  it("reads the cache counters of a top-level request", () => {
    expect(
      readClaudeCacheStatsMessage(
        assistantMessage({
          id: "msg_1",
          usage: {
            input_tokens: 2,
            cache_read_input_tokens: 90_000,
            cache_creation_input_tokens: 10_000,
            output_tokens: 400,
          },
        }),
        1_700_000_000_000,
      ),
    ).toMatchObject({
      messageId: "msg_1",
      at: 1_700_000_000_000,
      sample: {
        promptTokens: 100_002,
        hitPercent: 90,
        inputTokens: 2,
        cacheReadInputTokens: 90_000,
        cacheWriteInputTokens: 10_000,
      },
    });
  });

  it("keys a message without an API id by its uuid", () => {
    expect(
      readClaudeCacheStatsMessage(
        assistantMessage({
          uuid: "00000000-0000-4000-8000-0000000000aa",
          usage: { cache_read_input_tokens: 4, input_tokens: 1 },
        }),
      )?.messageId,
    ).toBe("00000000-0000-4000-8000-0000000000aa");
  });

  it("ignores subagent requests, which always start from an empty cache", () => {
    expect(
      readClaudeCacheStatsMessage(
        assistantMessage({
          id: "msg_sub",
          parentToolUseId: "toolu_01",
          usage: { input_tokens: 2, cache_creation_input_tokens: 11_000 },
        }),
      ),
    ).toBeNull();
  });

  it("ignores a message whose usage is missing or carries no cache counters", () => {
    expect(readClaudeCacheStatsMessage(assistantMessage({ id: "msg_none" })))
      .toBeNull();
    expect(
      readClaudeCacheStatsMessage(
        assistantMessage({
          id: "msg_input_only",
          usage: { input_tokens: 12, output_tokens: 5 },
        }),
      ),
    ).toBeNull();
    expect(
      readClaudeCacheStatsMessage(
        assistantMessage({
          id: "msg_zero",
          usage: {
            input_tokens: 0,
            cache_read_input_tokens: 0,
            cache_creation_input_tokens: 0,
          },
        }),
      ),
    ).toBeNull();
    expect(
      readClaudeCacheStatsMessage({
        type: "result",
        subtype: "success",
        usage: { input_tokens: 5, cache_read_input_tokens: 5 },
      } as SDKMessage),
    ).toBeNull();
  });
});

describe("readClaudeCacheStatsRetryId", () => {
  const retry = (uuid: string): SDKMessage =>
    ({
      type: "system",
      subtype: "api_retry",
      attempt: 1,
      max_retries: 10,
      retry_delay_ms: 557,
      error_status: 502,
      error: "server_error",
      uuid,
      session_id: "session-1",
    }) as unknown as SDKMessage;

  it("keys a retried attempt by its SDK uuid", () => {
    expect(readClaudeCacheStatsRetryId(retry("retry-1"))).toBe("retry-1");
  });

  it("ignores other system messages and messages without a uuid", () => {
    expect(
      readClaudeCacheStatsRetryId({
        type: "system",
        subtype: "init",
        uuid: "init-1",
        session_id: "session-1",
      } as unknown as SDKMessage),
    ).toBeNull();
    expect(
      readClaudeCacheStatsRetryId({
        type: "system",
        subtype: "api_retry",
        attempt: 1,
        max_retries: 10,
        retry_delay_ms: 557,
        error_status: 502,
        error: "server_error",
        session_id: "session-1",
      } as unknown as SDKMessage),
    ).toBeNull();
  });
});

describe("describeClaudeCacheStatsStop", () => {
  it("names the run, the threshold and the escape hatch", () => {
    const message = describeClaudeCacheStatsStop({
      consecutiveLow: 3,
      minHitPercent: 20,
    });
    expect(message).toContain("3 requests in a row");
    expect(message).toContain("under 20%");
    expect(message).toContain("Change the cache settings");
  });
});

function streamEvent(
  event: Record<string, unknown>,
  parentToolUseId: string | null = null,
): SDKMessage {
  return {
    type: "stream_event",
    event,
    parent_tool_use_id: parentToolUseId,
    uuid: "00000000-0000-4000-8000-000000000001",
    session_id: "session-1",
  } as unknown as SDKMessage;
}

describe("ClaudeCacheStatsStreamReader", () => {
  it("reads a gateway's delta usage keyed by the message_start id", () => {
    const reader = new ClaudeCacheStatsStreamReader();
    expect(
      reader.read(
        streamEvent({
          type: "message_start",
          message: { id: "msg_stream_1", usage: { input_tokens: 0 } },
        }),
        1_700_000_000_000,
      ),
    ).toBeNull();
    expect(
      reader.read(
        streamEvent({
          type: "message_delta",
          delta: { stop_reason: "end_turn" },
          usage: {
            input_tokens: 43_846,
            cache_read_input_tokens: 640,
            cache_creation_input_tokens: 0,
            output_tokens: 66,
          },
        }),
      ),
    ).toMatchObject({
      messageId: "msg_stream_1",
      sample: { promptTokens: 44_486, hitPercent: 1.44 },
    });
  });

  it("ignores the official API's output-only delta", () => {
    const reader = new ClaudeCacheStatsStreamReader();
    reader.read(
      streamEvent({ type: "message_start", message: { id: "msg_official" } }),
    );
    expect(
      reader.read(
        streamEvent({
          type: "message_delta",
          usage: { output_tokens: 220 },
        }),
      ),
    ).toBeNull();
  });

  it("ignores a delta whose message id was never announced", () => {
    const reader = new ClaudeCacheStatsStreamReader();
    expect(
      reader.read(
        streamEvent({
          type: "message_delta",
          usage: { cache_read_input_tokens: 640, input_tokens: 43_846 },
        }),
      ),
    ).toBeNull();
  });

  it("ignores subagent streams and content deltas", () => {
    const reader = new ClaudeCacheStatsStreamReader();
    reader.read(streamEvent({ type: "message_start", message: { id: "msg_a" } }));
    expect(
      reader.read(
        streamEvent(
          {
            type: "message_delta",
            usage: { cache_read_input_tokens: 10, input_tokens: 1 },
          },
          "toolu_01",
        ),
      ),
    ).toBeNull();
    expect(
      reader.read(
        streamEvent({
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "hi" },
        }),
      ),
    ).toBeNull();
  });
});

describe("ClaudeCacheStatsStreamReader timing", () => {
  it("leaves the rate to the turn message, not to stream timing", () => {
    const reader = new ClaudeCacheStatsStreamReader();
    reader.read(
      streamEvent({ type: "message_start", message: { id: "msg_timed" } }),
      1_000,
    );
    expect(
      reader.read(
        streamEvent({
          type: "message_delta",
          usage: {
            input_tokens: 100,
            cache_read_input_tokens: 9_900,
            output_tokens: 90,
          },
        }),
        30_000,
      ),
    ).toMatchObject({
      messageId: "msg_timed",
      model: null,
      sample: { outputTokens: 90, tokensPerSecond: null },
    });
  });

  it("reports a rate for the official API's output-only delta", () => {
    const reader = new ClaudeCacheStatsStreamReader();
    reader.read(
      streamEvent({ type: "message_start", message: { id: "msg_official" } }),
      0,
    );
    reader.read(
      streamEvent({
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text: "a" },
      }),
      1_000,
    );
    expect(
      reader.read(
        streamEvent({ type: "message_delta", usage: { output_tokens: 60 } }),
        2_000,
      ),
    ).toBeNull();
  });

  it("reports no rate when the delta carries no output tokens", () => {
    const reader = new ClaudeCacheStatsStreamReader();
    reader.read(streamEvent({ type: "message_start", message: { id: "msg" } }), 0);
    expect(
      reader.read(
        streamEvent({
          type: "message_delta",
          usage: { input_tokens: 1, cache_read_input_tokens: 9 },
        }),
        1_000,
      ),
    ).toMatchObject({ sample: expect.anything() });
  });
});

describe("ClaudeCacheStatsStreamReader request clock", () => {
  it("times each request from its own start to its closing delta", () => {
    const reader = new ClaudeCacheStatsStreamReader();
    reader.noteRequestStart(0);
    reader.read(streamEvent({ type: "message_start", message: { id: "m1" } }), 0);
    expect(
      reader.read(
        streamEvent({ type: "message_delta", usage: { output_tokens: 90 } }),
        2_400,
      ),
    ).toMatchObject({
      outputTokens: 90,
      requestLatencyMs: 2_400,
      tokensPerSecond: 37.5,
    });
  });

  it("moves the start to the tool result, keeping tool time out", () => {
    const reader = new ClaudeCacheStatsStreamReader();
    reader.noteRequestStart(0);
    reader.read(streamEvent({ type: "message_start", message: { id: "m1" } }), 0);
    reader.read(
      streamEvent({ type: "message_delta", usage: { output_tokens: 100 } }),
      2_000,
    );
    // The tool runs for 6s, then its result starts the next request.
    reader.noteRequestStart(8_000);
    reader.read(streamEvent({ type: "message_start", message: { id: "m2" } }), 8_000);
    expect(
      reader.read(
        streamEvent({ type: "message_delta", usage: { output_tokens: 300 } }),
        10_000,
      ),
    ).toMatchObject({ requestLatencyMs: 2_000, tokensPerSecond: 150 });
  });

  it("keeps a trailing delta measured from its own request, not the next one", () => {
    const reader = new ClaudeCacheStatsStreamReader();
    reader.noteRequestStart(0);
    reader.read(streamEvent({ type: "message_start", message: { id: "m1" } }), 0);
    reader.read(
      streamEvent({ type: "message_delta", usage: { output_tokens: 100 } }),
      2_000,
    );
    // The tool runs and its result is delivered before the response's last
    // delta: the tool result starts the next request, but m1 must not retime.
    reader.noteRequestStart(2_100);
    expect(
      reader.read(
        streamEvent({ type: "message_delta", usage: { output_tokens: 400 } }),
        2_200,
      ),
    ).toMatchObject({
      messageId: "m1",
      requestLatencyMs: 2_200,
      tokensPerSecond: expect.closeTo(181.8, 1),
    });
  });

  it("keeps the top-level id when a subagent stream starts mid-response", () => {
    const reader = new ClaudeCacheStatsStreamReader();
    reader.noteRequestStart(0);
    reader.read(streamEvent({ type: "message_start", message: { id: "m1" } }), 0);
    reader.read(
      streamEvent(
        { type: "message_start", message: { id: "sub_1", model: "haiku" } },
        "toolu_01",
      ),
      1_000,
    );
    expect(
      reader.read(
        streamEvent({
          type: "message_delta",
          usage: { input_tokens: 1, cache_read_input_tokens: 9, output_tokens: 20 },
        }),
        2_000,
      ),
    ).toMatchObject({ messageId: "m1", requestLatencyMs: 2_000 });
  });

  it("treats a new turn as a new first request", () => {
    const reader = new ClaudeCacheStatsStreamReader();
    reader.noteRequestStart(0);
    reader.read(streamEvent({ type: "message_start", message: { id: "m1" } }), 0);
    reader.read(
      streamEvent({ type: "message_delta", usage: { output_tokens: 100 } }),
      2_000,
    );
    reader.noteRequestStart(10_000);
    reader.read(streamEvent({ type: "message_start", message: { id: "m2" } }), 10_000);
    expect(
      reader.read(
        streamEvent({ type: "message_delta", usage: { output_tokens: 50 } }),
        12_000,
      ),
    ).toMatchObject({ requestLatencyMs: 2_000, tokensPerSecond: 25 });
  });
});

describe("readClaudeCacheStatsTurn", () => {
  it("reads the CLI's session-total API time as a cumulative figure", () => {
    expect(
      readClaudeCacheStatsTurn({
        type: "result",
        subtype: "success",
        duration_api_ms: 1_234,
        total_cost_usd: 0.02,
      } as unknown as SDKMessage),
    ).toEqual({ cumulativeApiDurationMs: 1_234, outputTokens: null });
  });

  it("reports the turn's output tokens alongside the cumulative time", () => {
    expect(
      readClaudeCacheStatsTurn({
        type: "result",
        subtype: "success",
        duration_api_ms: 2_400,
        total_cost_usd: 0,
        usage: { input_tokens: 44_487, output_tokens: 90 },
      } as unknown as SDKMessage),
    ).toMatchObject({ cumulativeApiDurationMs: 2_400, outputTokens: 90 });
  });

  it("ignores non-result messages and missing fields", () => {
    expect(
      readClaudeCacheStatsTurn({ type: "assistant" } as unknown as SDKMessage),
    ).toBeNull();
    expect(
      readClaudeCacheStatsTurn({
        type: "result",
        subtype: "success",
      } as unknown as SDKMessage),
    ).toBeNull();
  });
});
