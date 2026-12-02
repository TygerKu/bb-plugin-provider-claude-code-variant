# Upstream maintenance runbook

This document is the operating procedure for an agent maintaining this fork. The fork now carries the official provider's Git history, so syncing upstream is a merge, not a hand-ported patch series.

## Repository roles

- Fork being maintained: this repository, `bb-plugin-provider-claude-code-variant`.
- Official upstream: `https://github.com/get-bb/bb.git`, path `plugins/provider-claude-code`.
- Upstream mirror branch in this repository: `upstream/provider-claude-code`. It is a `git subtree split` of the upstream plugin directory, so it contains only that directory's history at repository root.
- Baseline tag: `upstream-desktop-vX.Y.Z` marks the upstream release this fork is built on.
- Product identity: plugin ID `provider-claude-code-variant`, provider ID `claude-code-variant`. Never change them back to the official `provider-claude-code` / `claude-code`.

The fork keeps a thin feature layer on top of upstream. `git diff upstream/provider-claude-code..master` should stay small and readable; if it grows large, look for accidental upstream drift rather than new features.

## Safety requirements

1. Begin with read-only inspection: `git status`, `git log --oneline -5`, and `git remote -v`.
2. Preserve all pre-existing edits and untracked files. Never use destructive cleanup (`reset --hard`, `clean`, forced checkout) to make a merge easier.
3. Fetch upstream refs before comparing. Fetching does not change the working tree.
4. Review the upstream commit range before merging. Do not assume upstream changes are compatible with this fork's identity, SDK pin, or custom behavior.
5. Preserve the fork's identities, the Claude orange icon tint, and every fork feature listed below.
6. Run the test, typecheck, and build commands below after code changes. Report commands and results, including failures and skipped checks.
7. Do not commit, push, install, or publish unless explicitly requested by the user.

## Choosing the sync target

Determine the BB version actually installed (`bb --version`) before syncing. Use the matching upstream release tag (`desktop-v<version>`), not `origin/main`, unless the user explicitly wants unreleased work. Release tags may carry a product prefix, so search for the exact version rather than assuming a `v<version>` scheme.

Record the installed BB version and the upstream tag or commit used.

## Sync procedure

```bash
# 1. Update the upstream monorepo checkout (outside this repository)
cd ../bb-upstream
git remote -v                       # must be get-bb/bb
git status --short --branch         # must be clean; never sync from a dirty tree
git fetch origin --tags

# 2. Refresh the mirrored history at the chosen release
#    A split of the whole monorepo takes several minutes and can exceed a
#    5-minute command timeout, so run it in the background and poll for the ref.
git branch -D provider-sync 2>/dev/null
git subtree split --prefix=plugins/provider-claude-code desktop-v0.50.1 -b provider-sync

# 3. Bring it into the fork
cd ../bb-plugin-provider-claude-code-variant
git fetch ../bb-upstream provider-sync:refs/heads/upstream/provider-claude-code
git tag -a upstream-desktop-v0.50.1 -m "Official provider-claude-code at bb desktop-v0.50.1" upstream/provider-claude-code

# 4. Merge upstream into the feature layer
git merge upstream/provider-claude-code
```

`git subtree split` is deterministic for the same upstream tree, so a re-split produces the same commits and the merge stays a fast-forward or a small three-way merge.

If the upstream checkout is dirty, do not pull, merge, rebase, stash, or modify it. Clone a fresh checkout in a new, empty sibling directory instead.

While the split runs, review the merge ahead of time instead of idling: `git diff --stat <old-tag>..<new-tag> -- plugins/provider-claude-code` lists the incoming files, and `git diff <old-tag>..<new-tag> -- <file>` shows each change. Compare that list against `git diff upstream/provider-claude-code..master --stat` to see which incoming files the fork has already modified; those are the likely conflict sites.

## Syncs performed

| Date | bb version | Upstream tag | Merge commit | Conflicts | Notes |
| --- | --- | --- | --- | --- | --- |
| 2026-11-19 | 0.50.1 | `desktop-v0.50.1` | see `git log` | `package.json` | First sync under the subtree workflow. See "Lessons from the 0.50.1 sync". |

## Resolving merge conflicts

Expect conflicts where the fork and upstream add different fields in the same place: provider settings in `server.ts`, schemas in `src/session-params.ts` and `src/bridge/commands.ts`, and their tests.

Resolve by keeping both sides and re-checking structure. A common failure is keeping both blocks while losing a closing `},` or a `default:` line; run the typecheck immediately after resolving, before running tests.

Never resolve a conflict by dropping an upstream field. If an upstream change conflicts with a fork feature, keep the fork feature and adapt the upstream change around it, then note the deviation in the merge commit.

## Post-sync checks

Run from this repository:

```bash
npm install          # only when package.json dependencies changed
npm test
npm run typecheck
bb plugin build .
bb plugin types . --check
```

All four must pass. `bb plugin types --check` must report that the pinned `@get-bb/plugin-sdk` matches the host; a "legacy vendored SDK layout" warning means the `tsconfig.json` `paths` mapping was reintroduced and must be removed.

The expected test count grows with upstream's own test additions, so a passing count that is higher than the previous sync's is normal. A count that *drops* is the signal to investigate.

Report: installed BB version, upstream tag and commit merged, conflicts resolved and how, fork features verified, and each command's result.

## Lessons from the 0.50.1 sync

Recorded because this was the first sync using the subtree workflow; keep adding to this list as later syncs turn up new traps.

1. **The SDK pin is a version bump, not an edit.** `@get-bb/plugin-sdk` is pinned to an exact version in `package.json`, and the declaration files ship inside the package. After a bb update, `bb plugin types . --check` reports the mismatch (it said `pin is 0.6.132, host is 0.6.157`). Bump the pin, the `bbPluginSdk` engine field, and the `bb` engine field together, then run `npm install` before typechecking. The upstream `package.json` always says `workspace:*` here, so its value is never the right one to take.

2. **`package.json` conflicts on the `scripts` block, and upstream's scripts do not apply.** Upstream adds `typecheck: "tsrs --noEmit"`, `lint:type-aware`, `lint`, and `prepare:bundled`, and upstream also moves `better-sqlite3`, `cron-parser`, and `hono` from `devDependencies` to `dependencies`. In this standalone checkout those scripts reference a monorepo root (`../../.oxlintrc.type-aware.json`, the `tsrs` and `bb-plugin-build` workspace packages) that does not exist, and `typecheck` stays `tsc6 --noEmit -p tsconfig.json`. Resolve by keeping the fork's script block and the fork's dependency layout, and take nothing else from that hunk.

3. **Auto-merge succeeds where the same function gained both an upstream and a fork parameter.** `emitCanonicalTurnInputAccepted` gained upstream's `promptId` argument (for prompt-consumption tracking) in the same region the fork adds `publishSessionOptions`. Git merged it cleanly, but a clean auto-merge is not evidence of correctness: read the merged function and confirm both changes are wired, that every call site passes the new argument, and that the fork's field is still set before it is read.

4. **Upstream touched every file the fork had already modified for context reporting.** `src/bridge/context-usage-probe.ts`, `src/initialization-probe.ts`, `src/schemas.ts`, and `src/delta-translation.ts` all appear in the incoming diff, and all merged without conflict. Verify the fork's additions by grep after the merge rather than trusting the "Auto-merging" lines: the probe must still import `managed-mcp-config.js` *and* still export `ClaudeContextUsagePolicy`, and `schemas.ts` must contain both `streamMessageDeltaSchema` and `user_message_uuids`. A merge that silently drops one side still typechecks when the dropped side was additive.

5. **`bb plugin install .` refuses to run unattended.** It is full-trust code, so it exits without installing unless given `--yes`. Pass `--yes` to complete the install check; it does not change the rule that the user runs end-to-end testing.

6. **Do not run `npm test` output through a tail that hides the summary.** The bridge logs JSON-RPC noise to stdout during tests, so the pass/fail summary scrolls away. Read the last lines, where vitest prints `Test Files` and `Tests` counts, and report both numbers.

## Fork features to preserve

- Per-thread `autoApprovePlans` session option, labeled "Automatically approve plans", selectable in the model picker independently of the Fast service tier.
- Global `autoApprovePlans` setting, off by default, used only as the fallback when a thread has no explicit selection.
- The bridge publishes the resolved option through extension state and approves `ExitPlanMode` without prompting when it is on, then restores the approved plan's permission mode.
- Context reporting works behind gateways that zero the assistant message's `usage` or cannot answer the token-count API:
  - `src/sdk-extraction.ts` (`extractClaudeStreamRequestContextTokens`) reads prompt tokens from streamed `message_delta` usage when the buffered assistant message reports none.
  - `src/bridge/context-usage-probe.ts` (`readClaudeContextUsageReport`) starts a `detail: "summary"` read when the default full breakdown is still pending after 3 seconds, so a gateway without a token-count endpoint still produces a snapshot.
  - That probe is policy-driven: the `contextUsageDetail` (`auto` or `summary`), `contextUsageRetryMinutes`, and `contextUsageMaxAttempts` settings decide whether the per-category breakdown is tried, how long to keep reading summaries after it timed out, and when to stop trying it for a model. Keep the settings wired through `server.ts` -> `src/session-params.ts` -> `src/bridge/commands.ts` -> `liveSettings.contextUsagePolicy`.
  - The prompt-cache card's context reading outlives a turn. `src/delta-translation.ts` keeps two sizes: `latestRequestContextTokens` is the one measured on a request and is cleared when a turn opens (the `contextWindow` delta must not claim a size the new turn has not measured), while `lastKnownContextTokens` is the last size any source reported and survives the boundary, so `getClaudeContextSnapshot` never blanks the card between turns. A `compact_boundary` replaces both with the `post_tokens` the summary produced; without it both are dropped, because the pre-compaction size no longer describes the thread. The context-usage probe that runs after the boundary then reports the whole session's size through `setClaudeReportedContextTokens`, which refines a boundary figure (tracked by `contextTokensFromCompaction`, since the summary's own size omits the system prompt and tools) but never a size a request measured.
- Prompt-cache health for third-party gateways that stop honouring the cache:
  - `src/cache-stats.ts` owns the policy schema, the per-request sample, and the `ClaudeCacheStatsTracker` (window average, consecutive low-hit run, stop latch, message-id de-duplication). The tracker also counts `totals.lowHitRequests`, every request that fell under the threshold in force when it was recorded; unlike the run it never resets, so the card can report how often the thread missed the cache in total. The verdict is frozen at record time, so changing the threshold later does not rewrite history. A third counter, `totals.retriedAttempts`, counts each `api_retry` message the CLI emits for a refused attempt (for example HTTP 502) before it retries with backoff: `recordRetry` de-duplicates by the message uuid and does not touch `requests`, because the retry — not the refused attempt — is what finishes the request. Without it a gateway answering 502 repeatedly still showed `Request success 100% (0 failed)`, since `failedRequests` only counts a request that finally failed. The card shows it as `Retried attempts`, orange when non-zero.
  - `src/bridge/cache-stats.ts` reads the counters from each top-level assistant message and, for gateways that zero the buffered message's `usage`, from the streamed `message_start`/`message_delta` pair (keyed by the `message_start` id, so one request counts once). Subagent requests are skipped (they always start cold) and a message without either cache counter is unknown, not a miss. The `result` message's `duration_api_ms` is not a turn figure: the CLI reports its cost ledger's running session total (cumulative over turns, retries and subagents, restored from the transcript on resume), so `ClaudeCacheStatsTracker.recordTurn` differences consecutive results to get each turn's own API time and persists the last total in `resultApiDurationMs` so a restart does not lose the baseline. A lower total means a fresh ledger and already is the turn's own time. Because the bridge times each request itself, the turn figure never replaces the card's last-request time or rate (`applyToLast: false`); it is only added to the totals when the turn reported no per-request timing, and even then as the differenced share, never the cumulative value. A resumed old session can finish a turn without that result, so the bridge also times each request itself: `noteRequestStart()` when the prompt is pushed or a tool result is delivered, and the closing `message_delta` measures that request only. A request is never restarted by a `message_delta`: Claude Code re-sends a delta for each content block of one response, so restarting there measured the gap between adjacent blocks (tens of milliseconds). The clock a request is measured from is pinned when its `message_start` arrives: Claude Code can deliver the trailing `message_delta` after it has already run the tool and pushed the result, which moves the shared clock to the next request, so measuring against the live clock reported 20-150ms spans and rates in the tens of thousands of tokens per second. Each delta of the same message id only adds what grew since the previous one, which keeps the weighted average honest. A subagent `message_start` is ignored before it is read, so it cannot replace the top-level message id or model, and a subagent's tool result never restarts the top-level request clock. Tool starts are recorded for every assistant message, including one that also reports usage, and the first forward wins so a re-sent `tool_use` block does not push the start forward. Per-request times accumulate into `totals.apiDurationMs` and drive the last-request time and rate; the differenced share of the CLI's `duration_api_ms` is added to the totals only for a turn where no request reported a time, so the same wait is never counted twice. Never restart a request clock on a plain `user` message: the CLI replays the prompt echo as one, which once pinned the reading at 220ms; only a message carrying a `tool_result` starts the next request.
  - `src/bridge/bridge.ts` records each sample, publishes the `cache-stats` extension state (declared in `server.ts` as `extensionKinds`, namespaced to `provider-claude-code-variant/cache-stats`), and refuses a `turn/start` or `turn/steer` once the stop latched.
  - The state is published when the thread has measured a request or recorded a compaction; tool time and turn counts ride along but never bring the card up on their own, or a gateway without cache counters would show a card of dashes on every thread (the protocol calibration test guards this).
  - `src/bridge/cache-stats-store.ts` keeps each thread's lifetime totals in `<dataDir>/cache-stats/<threadId>.json` (debounced write, atomic rename, corrupt files ignored). bb recreates the bridge on every server restart, so without it a conversation resumed later would start counting from zero; the attachment loads it on construction, publishes it immediately after a resume, and flushes it when the thread closes.
  - `app.tsx` draws the banner as a composer banner (`composer.customize`, `chrome: "bare"`) using bb's `experimental_CollapsibleStackCard`, and hides it when `cacheStatsBanner` is off or the thread has no samples. bb renders plugin banners before its own context cards, so the card wrapper carries `order-1` to sort last in the composer's grid (directly above the input box) and `mt-1` for separation; keep both if upstream changes the composer layout. `app.css` holds the reading palette as `--bbcc-*` variables (light values from the gateway usage table, lifted hues under `.dark`); the card reads Beautiful Chat's `--bui-surface`/`--bui-line`/`--bui-radius-card` with bb's tokens as fallback so it matches the Git row. `package.json` `bb.app` and the `@types/react`/`react` devDependencies are part of this feature; upstream's `package.json` has no `bb.app` entry and its `app.tsx` lives in a monorepo package layout. The expanded panel separates live readings (the last request, the window average and lowest, context, and the low-hit run) from the `Session` block: the run sits above the `Session` header because a single good request resets it, while the session block holds only cumulative counters, including `Low-hit requests`, the lifetime count of misses. Two cache-hit averages are shown on purpose and are not duplicates: `Average of N requests` is the unweighted mean of each request's own hit rate over the window (what a gateway dashboard reports), while `Session cache hit (by tokens)` divides all cached tokens by all prompt tokens over the thread's lifetime, so a long prompt weighs more. They agree only when every request has the same prompt size; on two requests of 15,316 and 15,483 prompt tokens with 4.18% and 98.38% hits they are 51.28% and 51.53%. Session rows show `0s` rather than `–` for a zero counter, since zero tool time is a known value.
  - Policy plumbing follows the context-usage path: `server.ts` settings -> `deriveProviderOptions.cacheStatsPolicy` -> `src/session-params.ts` -> `src/bridge/commands.ts` -> `liveSettings.cacheStatsPolicy`.
- Plugin and provider identities, display names, and the orange icon tint.

Do not encode plan approval as a `serviceTier` value: a service tier is single-choice, which would make Fast and plan approval mutually exclusive.

Regression tests that must keep passing:

1. A new thread can select the option on or off.
2. The selection survives persistence and reload.
3. An existing thread can change it for a later turn.
4. It reaches the provider bridge and changes plan approval behavior.
5. Fast can be selected at the same time.
6. The global default still applies when a thread has no selection.
7. Context usage is reported when the assistant message's `usage` is zeroed but streamed deltas carry real counts.
8. Context usage falls back to the SDK summary read when the full breakdown is slow, and the official-API stream shape (output tokens only in `message_delta`) never overrides assistant usage.
9. The context usage policy settings reach the probe: `summary` mode never sends token-count requests, a custom retry interval is honoured, and the attempt limit disables the full breakdown for that model.
10. Cache samples ignore repeated forwards of one message id, subagent requests, and messages that report no cache counters, and the published payload parses with the declared `cache-stats` state schema.
11. A low-hit run publishes `stopped: true` and the next `turn/start` fails with the stop message; turning the limit to 0 or lowering the threshold resumes turns.
12. A trailing `message_delta` that arrives after the tool result was already delivered still measures from its own request's start, and a subagent `message_start` mid-response leaves the top-level message id and clock alone.
13. A `result` carrying a session-cumulative `duration_api_ms` is differenced into the turn's own share, a lower total is treated as a fresh ledger, and the turn figure never overwrites the last request's time or rate when the bridge timed that turn's requests.
14. A compaction replaces the card's context size with the `post_tokens` it reports, drops it when none is reported rather than showing the pre-compaction size, and the probe that follows puts the compacted size back so the card never reads `–` after a compaction.
15. A refused API attempt (`system/api_retry`) increments `Retried attempts` once per SDK uuid, leaves `API requests` and `Request success` unchanged, and keeps counting after the retry finishes the request.
