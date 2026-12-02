import { useState, type CSSProperties } from "react";
import "./app.css";
import {
  definePluginApp,
  experimental_Icon as Icon,
  experimental_useThreadExtensionState,
  useComposer,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import {
  CLAUDE_CACHE_STATS_KIND,
  claudeCacheStatsStateSchema,
  type ClaudeCacheStatsState,
} from "./src/cache-stats.js";

function readState(threadId: string): ClaudeCacheStatsState | null {
  const parsed = claudeCacheStatsStateSchema.safeParse(
    experimental_useThreadExtensionState(threadId, CLAUDE_CACHE_STATS_KIND),
  );
  return parsed.success ? parsed.data : null;
}

function formatPercent(value: number): string {
  return `${value.toFixed(2)}%`;
}

/** Large totals: 360.47M, 40.9M, 317.9M. */
function formatTotalTokens(value: number): string {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(2)}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1)}k`;
  }
  return String(value);
}

function formatTokens(value: number): string {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`;
  }
  if (value >= 1_000) {
    return `${Math.round(value / 1_000)}k`;
  }
  return String(value);
}

function contextLabel(state: ClaudeCacheStatsState): string | null {
  const used = state.contextUsedTokens;
  const window = state.contextWindowTokens;
  if (window === null) {
    return used === null ? null : formatTokens(used);
  }
  const percent = used === null ? null : Math.round((used / window) * 100);
  return `${used === null ? "?" : formatTokens(used)} / ${formatTokens(window)}${
    percent === null ? "" : ` (${percent}%)`
  }`;
}

/** Long durations: 3h 12m, 14m 20s, 42.3s, 850ms. */
function formatTotalDuration(ms: number): string {
  if (ms <= 0) {
    return "–";
  }
  const seconds = ms / 1_000;
  if (seconds < 60) {
    return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    const rest = Math.round(seconds % 60);
    return rest > 0 ? `${minutes}m ${rest}s` : `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return restMinutes > 0 ? `${hours}h ${restMinutes}m` : `${hours}h`;
}

/**
 * A session counter that is known even when it is zero: a thread that ran no
 * tools has 0s of tool time, not an unknown value, so it must not read as "–".
 */
function sessionDuration(ms: number): string {
  return ms <= 0 ? "0s" : formatTotalDuration(ms);
}

function formatDuration(ms: number | null): string {
  if (ms === null) {
    return "–";
  }
  return ms < 1_000 ? `${Math.round(ms)}ms` : formatTotalDuration(ms);
}

/** Local time of the last recorded reading: 2026-01-02 13:25:35. */
function formatTimestamp(at: number | null): string | null {
  if (at === null) {
    return null;
  }
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

function formatSpeed(tokensPerSecond: number | null): string {
  return tokensPerSecond === null ? "–" : `${tokensPerSecond.toFixed(1)} T/s`;
}

/**
 * Prompt tokens at which the context fill stops reading as comfortable and
 * starts warning: at or above it the used amount and the share turn orange.
 */
const CONTEXT_WARN_TOKENS = 272_000;

/**
 * Share of the window at which the warning turns into a fill gauge: from here
 * to a full window the colour ramps from orange towards `--bbcc-critical`, so
 * the last quarter of the context reads as progressively more urgent instead
 * of a single flat alarm.
 */
const CONTEXT_DANGER_RATIO = 0.75;

/**
 * The fill colour for the used amount and its share: green while the prompt is
 * small, orange once it passes either warning line, and — past
 * `CONTEXT_DANGER_RATIO` of the window — a blend that moves from that orange
 * towards the dark red as the window fills up.
 */
function contextFillColor(state: ClaudeCacheStatsState): string {
  const used = state.contextUsedTokens;
  if (used === null) {
    return "var(--muted-foreground)";
  }
  const window = state.contextWindowTokens;
  const ratio = window === null || window === 0 ? null : used / window;
  const warns =
    used >= CONTEXT_WARN_TOKENS ||
    (ratio !== null && ratio >= CONTEXT_DANGER_RATIO);
  if (!warns) {
    return "var(--bbcc-hit)";
  }
  if (ratio === null) {
    return "var(--bbcc-miss)";
  }
  const progress = Math.min(
    1,
    Math.max(0, (ratio - CONTEXT_DANGER_RATIO) / (1 - CONTEXT_DANGER_RATIO)),
  );
  if (progress <= 0) {
    return "var(--bbcc-miss)";
  }
  if (progress >= 1) {
    return "var(--bbcc-critical)";
  }
  // Blending in CSS keeps the light and dark endpoints in `app.css` instead
  // of hard-coding both palettes here.
  return `color-mix(in oklab, var(--bbcc-miss) ${Math.round(
    (1 - progress) * 100,
  )}%, var(--bbcc-critical))`;
}

/**
 * The header's context reading, e.g. "ctx 51k/889k 6%", with each part in its
 * own colour so the eye can tell them apart: the label in the context accent,
 * the fill and its share in `contextFillColor`, and the window muted like a
 * unit.
 */
function ContextStat({ state }: { state: ClaudeCacheStatsState }) {
  const used = state.contextUsedTokens;
  const window = state.contextWindowTokens;
  const percent =
    used === null || window === null
      ? null
      : Math.round((used / window) * 100);
  const fillColor = contextFillColor(state);
  return (
    <span
      className="shrink-0 tabular-nums"
      title="Context window use"
    >
      <span className="text-[var(--bbcc-context)]">ctx </span>
      <span className="font-medium" style={{ color: fillColor }}>
        {used === null ? "?" : formatTokens(used)}
      </span>
      {window === null ? null : (
        <span className="text-muted-foreground">
          {`/${formatTokens(window)}`}
        </span>
      )}
      {percent === null ? null : (
        <span style={{ color: fillColor }}>{` ${percent}%`}</span>
      )}
    </span>
  );
}

/**
 * Each reading has its own colour so the row scans as separate facts:
 * the model in ink, the rate in the theme's accent, the last cache hit in a
 * state colour, times in muted ink, the average in the subtler one, and the
 * context fill at reduced emphasis.
 */
function hitRateColor(state: ClaudeCacheStatsState): string {
  if (state.stopped) {
    return "var(--destructive-text)";
  }
  if (state.last === null) {
    return "var(--muted-foreground)";
  }
  return state.last.hitPercent < state.minHitPercent
    ? "var(--bbcc-miss)"
    : "var(--bbcc-hit)";
}

function Separator() {
  return <span className="text-border">·</span>;
}

/** One reading: its own colour, with the value in tabular digits. */
function Stat({
  color,
  children,
  title,
  bold,
}: {
  color: string;
  children: string;
  title?: string;
  bold?: boolean;
}) {
  return (
    <span
      className={`shrink-0 tabular-nums${bold ? " font-medium" : ""}`}
      style={{ color }}
      title={title}
    >
      {children}
    </span>
  );
}

function CacheStatsHeader({
  state,
  isExpanded,
}: {
  state: ClaudeCacheStatsState;
  isExpanded: boolean;
}) {
  const lastRecordedAt = formatTimestamp(
    state.last?.at ?? state.totals.updatedAt,
  );
  return (
    <span className="flex min-w-0 flex-1 items-center gap-1.5">
      <Stat color="var(--foreground)" bold>{state.lastModel ?? "–"}</Stat>
      <Separator />
      <Stat color="var(--bbcc-speed)" title="Output tokens per second">
        {formatSpeed(state.lastTokensPerSecond)}
      </Stat>
      <Separator />
      <Stat color={hitRateColor(state)} title="Last request's cache hit">
        {state.last === null ? "–" : formatPercent(state.last.hitPercent)}
      </Stat>
      <Separator />
      <Stat color="var(--bbcc-time)" title="Last request's API time">
        {formatDuration(state.lastApiDurationMs ?? state.lastRequestLatencyMs)}
      </Stat>
      <Separator />
      <Stat color="var(--bbcc-average)" title="Average cache hit over recent requests">
        {state.averageHitPercent === null
          ? "avg –"
          : `avg ${formatPercent(state.averageHitPercent)}`}
      </Stat>
      <Separator />
      <ContextStat state={state} />
      {state.stopped ? (
        <>
          <Separator />
          <span className="shrink-0 text-destructive-text">
            stopped after low cache hits
          </span>
        </>
      ) : state.consecutiveLow > 0 ? (
        <>
          <Separator />
          <span className="shrink-0 text-warning-text">
            {`${state.consecutiveLow} low in a row`}
          </span>
        </>
      ) : null}
      {lastRecordedAt === null ? null : (
        <>
          <Separator />
          <Stat
            color="var(--muted-foreground)"
            title="Time of the last recorded request"
          >
            {lastRecordedAt}
          </Stat>
        </>
      )}
      {/* The disclosure chevron sits in a trailing slot so it holds the
          card's right edge, the way bb's own rows do, and only appears when
          the row is hovered or focused. */}
      <span className="ml-auto flex w-4 shrink-0 items-center justify-center">
        {isExpanded ? null : (
          <Icon
            name="ChevronDown"
            className="size-3.5 shrink-0 text-subtle-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:hidden"
            aria-hidden="true"
          />
        )}
      </span>
    </span>
  );
}

/**
 * One detail row. `valueColor` draws from the same palette as the header row,
 * so a reading looks the same in both places.
 */
function DetailRow({
  label,
  value,
  valueColor = "var(--foreground)",
  title,
}: {
  label: string;
  value: string;
  valueColor?: string;
  title?: string;
}) {
  // One row per reading, the way the Git card lists changed files: a grid so
  // every value lines up in the same column, a fixed line height, and a hover
  // wash that follows the row across its full width. Without that, a long
  // panel reads as one block and the eye loses which value belongs to which
  // label.
  return (
    <div
      title={title}
      className="-mx-1 grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 rounded px-1 leading-5 transition-colors hover:bg-[var(--bui-hover,var(--state-hover))]"
    >
      <span className="truncate text-muted-foreground">{label}</span>
      <span
        className="shrink-0 tabular-nums"
        style={{ color: valueColor }}
      >
        {value}
      </span>
    </div>
  );
}

/**
 * Lifetime counters for the conversation. They are stored per thread, so a
 * conversation resumed after a restart continues from the saved totals.
 */
function SessionTotals({ state }: { state: ClaudeCacheStatsState }) {
  const totals = state.totals;
  const completed = totals.requests - totals.failedRequests;
  const successRate =
    totals.requests === 0
      ? null
      : Math.max(0, completed) / totals.requests;
  const lowHitShare =
    totals.requests === 0 ? null : totals.lowHitRequests / totals.requests;
  return (
    <>
      <div className="mt-2 border-t border-[var(--bui-line,var(--border))] pt-1.5 pb-0.5 text-subtle-foreground/80 uppercase tracking-wide">
        Session
      </div>
      <DetailRow
        label="API requests"
        value={`${totals.requests.toLocaleString()} (${totals.turns} turns)`}
        valueColor="var(--bbcc-average)"
      />
      <DetailRow
        label="Request success"
        value={
          successRate === null
            ? "–"
            : `${formatPercent(successRate * 100)} (${totals.failedRequests} failed)`
        }
        valueColor={
          successRate !== null && successRate < 1
            ? "var(--bbcc-miss)"
            : "var(--bbcc-hit)"
        }
        title="A request that never produced a response after all retries. An attempt the provider refused and Claude Code retried successfully is counted under Retried attempts instead."
      />
      <DetailRow
        label="Retried attempts"
        value={totals.retriedAttempts.toLocaleString()}
        valueColor={
          totals.retriedAttempts > 0 ? "var(--bbcc-miss)" : "var(--bbcc-hit)"
        }
        title="API attempts the provider refused (for example HTTP 502) and Claude Code retried with backoff. Usually the retry finishes the request, so these are not counted as failed requests."
      />
      <DetailRow
        label={`Low-hit requests (under ${formatPercent(state.minHitPercent)})`}
        value={
          lowHitShare === null
            ? "–"
            : `${totals.lowHitRequests.toLocaleString()} (${formatPercent(lowHitShare * 100)})`
        }
        valueColor={
          totals.lowHitRequests > 0 ? "var(--bbcc-miss)" : "var(--bbcc-hit)"
        }
      />
      <DetailRow
        label="Tokens (input / output)"
        value={`${formatTotalTokens(totals.inputTokens)} / ${formatTotalTokens(totals.outputTokens)}`}
        valueColor="var(--foreground)"
      />
      <DetailRow
        label="Cache read / written"
        value={`${formatTotalTokens(totals.cacheReadInputTokens)} / ${formatTotalTokens(totals.cacheWriteInputTokens)}`}
        valueColor="var(--bbcc-hit)"
      />
      <DetailRow
        label="Average output rate"
        value={formatSpeed(state.averageTokensPerSecond)}
        valueColor="var(--bbcc-speed)"
      />
      <DetailRow
        label="Session cache hit (by tokens)"
        value={
          state.sessionHitPercent === null
            ? "–"
            : formatPercent(state.sessionHitPercent)
        }
        valueColor="var(--bbcc-hit)"
        title="All cached tokens divided by all prompt tokens in this session; a long prompt weighs more than a short one. The gateway dashboard's average gives every request the same weight instead."
      />
      <DetailRow
        label="API time"
        value={sessionDuration(totals.apiDurationMs)}
        valueColor="var(--bbcc-time)"
      />
      <DetailRow
        label="Tool time"
        value={sessionDuration(totals.toolDurationMs)}
        valueColor="var(--bbcc-time)"
      />
      <DetailRow
        label="Context compactions"
        value={totals.compactions.toLocaleString()}
        valueColor="var(--bbcc-context)"
      />
      {totals.startedAt === null ? null : (
        <DetailRow
          label="Measuring since"
          value={formatTimestamp(totals.startedAt) ?? "–"}
          valueColor="var(--muted-foreground)"
        />
      )}
    </>
  );
}

function CacheStatsDetails({ state }: { state: ClaudeCacheStatsState }) {
  const last = state.last;
  return (
    <div
      id={DETAILS_ID}
      className="max-h-72 space-y-0.5 overflow-y-auto border-t border-[var(--bui-line,var(--border))] bg-popover px-3 pb-2 pt-1.5 text-xs"
    >
      <DetailRow
        label="Last model"
        value={state.lastModel ?? "–"}
        valueColor="var(--foreground)"
      />
      <DetailRow
        label="Last output rate"
        value={formatSpeed(state.lastTokensPerSecond)}
        valueColor="var(--bbcc-speed)"
      />
      <DetailRow
        label="Last API time"
        value={formatDuration(
          state.lastApiDurationMs ?? state.lastRequestLatencyMs,
        )}
        valueColor="var(--bbcc-time)"
      />
      {last === null ? null : (
        <>
          <DetailRow
            label="Last request"
            value={`${formatPercent(last.hitPercent)} cached`}
            valueColor={hitRateColor(state)}
          />
          <DetailRow
            label="Prompt"
            value={`${last.promptTokens.toLocaleString()} tokens`}
            valueColor="var(--foreground)"
          />
          <DetailRow
            label="Cached / written / uncached"
            value={`${last.cacheReadInputTokens.toLocaleString()} / ${last.cacheWriteInputTokens.toLocaleString()} / ${last.inputTokens.toLocaleString()}`}
            valueColor="var(--foreground)"
          />
        </>
      )}
      <DetailRow
        label={`Average of ${state.requests} request${state.requests === 1 ? "" : "s"}`}
        value={
          state.averageHitPercent === null
            ? "–"
            : formatPercent(state.averageHitPercent)
        }
        valueColor="var(--bbcc-average)"
        title="Mean of each request's own cache hit rate over the recent-request window; every request counts equally, which is what a gateway dashboard reports."
      />
      <DetailRow
        label="Lowest in window"
        value={
          state.lowestHitPercent === null
            ? "–"
            : formatPercent(state.lowestHitPercent)
        }
        valueColor="var(--bbcc-average)"
      />
      {contextLabel(state) === null ? null : (
        <DetailRow
          label="Context"
          value={contextLabel(state) ?? "–"}
          valueColor="var(--bbcc-context)"
        />
      )}
      {/* The run is a live counter, not a session total: one good request
          resets it, so it belongs with the current readings above the
          Session block rather than inside it. */}
      <DetailRow
        label={`Low-hit run (under ${formatPercent(state.minHitPercent)})`}
        value={
          state.consecutiveRequests > 0
            ? `${state.consecutiveLow} of ${state.consecutiveRequests}`
            : `${state.consecutiveLow}`
        }
        valueColor={
          state.consecutiveLow > 0
            ? "var(--bbcc-miss)"
            : "var(--bbcc-average)"
        }
      />
      {state.stopped ? (
        <p className="text-destructive-text">
          Turns are stopped for this thread. Raise the threshold, raise or clear
          the consecutive limit in Settings, or start a new thread.
        </p>
      ) : null}
      <SessionTotals state={state} />
    </div>
  );
}

/**
 * The card chrome Beautiful Chat paints on the composer's context cards,
 * with BB's own tokens as the fallback when that plugin is not installed.
 * `--bui-*` are its variables and are derived from the active theme, so
 * reading them keeps this card the same colour as the Git row and the input
 * box instead of BB's default raised surface.
 */
const DETAILS_ID = "thread-prompt-banner-cache-stats-details";

const CARD_CHROME: CSSProperties = {
  backgroundColor: "var(--bui-surface, var(--surface-raised-solid))",
  border: "1px solid var(--bui-line, var(--border))",
  borderRadius: "var(--bui-radius-card, var(--radius-lg, 0.5rem))",
};

/**
 * bb renders plugin banners before its own context cards inside the composer's
 * grid, so the card sorts last with `order-1` to sit directly above the input
 * box, with `mt-1` separating it from the card above.
 *
 * The header is drawn here rather than through bb's collapsible card because
 * that card takes a single title string; measuring each reading in its own
 * colour needs separate elements.
 */
function CacheStatsCard({ threadId }: { threadId: string }) {
  const [isExpanded, setIsExpanded] = useState(false);
  const state = readState(threadId);
  if (state === null) {
    return null;
  }
  return (
    <div className="order-1 mt-1">
      <div className="overflow-hidden" style={CARD_CHROME}>
        <button
          type="button"
          aria-expanded={isExpanded}
          aria-label="Prompt cache details"
          aria-controls={DETAILS_ID}
          onClick={() => setIsExpanded((value) => !value)}
          className="group flex min-h-8 w-full min-w-0 cursor-pointer items-center gap-1.5 px-3 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-[var(--bui-hover,var(--state-hover))]"
        >
          <Icon
            name="ChartColumn"
            className="size-3.5 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <CacheStatsHeader state={state} isExpanded={isExpanded} />
        </button>
        {isExpanded ? (
          <>
            <CacheStatsDetails state={state} />
            {/* bb's own disclosure rows end in this collapse strip; keep it so
                a long panel closes without scrolling back to the header. */}
            <div className="bg-popover px-1 pb-1">
              <button
                type="button"
                aria-expanded="true"
                aria-controls={DETAILS_ID}
                aria-label="Collapse prompt cache details"
                onClick={() => setIsExpanded(false)}
                className="flex min-h-6 w-full cursor-pointer items-center justify-center rounded-md bg-transparent text-muted-foreground transition-colors hover:bg-[var(--bui-hover,var(--state-hover))] hover:text-foreground"
              >
                <Icon name="ChevronUp" className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

function CacheStatsBanner() {
  const { scope } = useComposer();
  const settings = useSettings();
  if (scope.kind !== "thread" || settings.values?.cacheStatsBanner === false) {
    return null;
  }
  return <CacheStatsCard threadId={scope.threadId} />;
}

export default definePluginApp((app) => {
  app.composer.customize({
    id: "cache-stats",
    scopes: ["thread"],
    banners: [{ id: "cache-stats", chrome: "bare", component: CacheStatsBanner }],
  });
});
