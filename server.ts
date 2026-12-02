import { registerUsageSource } from "./src/usage-source.js";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { CLAUDE_NATIVE_ROOTS_DECLARATION } from "./src/native-roots.js";
import { claudeCacheStatsStateSchema } from "./src/cache-stats.js";
import { z } from "zod";

/** Keeps a hand-typed numeric setting usable instead of failing the schema. */
function clampSetting(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? Math.min(Math.max(parsed, min), max)
    : fallback;
}

export default function plugin(bb: BbPluginApi) {
  registerUsageSource(bb);
  bb.settings.define({
    memoryEnabled: {
      type: "boolean",
      label: "Claude Code memory",
      description:
        "Allow Claude Code to read and write its native auto-memory for bb threads.",
      default: true,
    },
    subagentsDisabled: {
      type: "boolean",
      label: "Disable provider subagents",
      description:
        "Hide Claude Code's native subagent tools so agents use bb for delegation. Changes restart Claude before the next turn, preserving the conversation.",
      default: false,
    },
    workflowsDisabled: {
      type: "boolean",
      label: "Disable Workflow tool",
      description: "Hide Claude Code's native Workflow tool for bb threads.",
      default: false,
    },
    disable1MContext: {
      type: "boolean",
      label: "Disable 1M context",
      description:
        "Disable the 1M-token context window for Claude Code threads. Applies on the next turn.",
      default: false,
    },
    chromeEnabled: {
      type: "boolean",
      label: "Claude in Chrome",
      description:
        "Start Claude Code with the Claude in Chrome browser tools. Needs the Chrome extension and a claude.ai login on the host.",
      default: false,
    },
    artifactsEnabled: {
      type: "boolean",
      label: "Claude Artifacts",
      description:
        "Give Claude Code its Artifact tools to read, publish, and edit claude.ai artifacts. Claude may publish private pages to claude.ai without asking. Needs a claude.ai login on the host. Applies on the next turn.",
      default: false,
    },
    sandboxEnabled: {
      type: "boolean",
      label: "Claude Code sandbox",
      description:
        "Run Bash commands in Claude Code's sandbox in Accept Edits and Approve for me modes. Turn off to use Claude Code's own command approvals and sandbox settings instead.",
      default: true,
    },
    gitInstructionsEnabled: {
      type: "boolean",
      label: "Include Claude Code git instructions",
      description:
        'On: send Claude Code\'s built-in commit and PR instructions, including "Commit or push only when the user asks" and "If on the default branch, branch first." Some models treat those defaults as outranking AGENTS.md. Off (the default): send neither those instructions nor the session-start git snapshot (branch, status, recent commits); git itself keeps working, and the project instructions alone decide when to commit, branch, and push. Applies to new conversations and after the next compaction.',
      default: false,
    },
    fullAccessApprovalsEnabled: {
      type: "boolean",
      label: "Approvals in Full Access",
      description:
        "Show Claude Code's own approval prompts in Full Access: permissions.ask rules, PreToolUse hooks that answer ask, and Claude Code's built-in safety checks. Off approves every request, so unattended threads never wait. Applies on the next turn.",
      default: false,
    },
    commandDescriptionsEnabled: {
      type: "boolean",
      label: "Command descriptions",
      description:
        "Title Bash command rows with Claude's short description of the command instead of the command itself. Approval prompts still show the command. Takes effect from each thread's next message; existing rows keep their titles.",
      default: false,
    },
    autoApprovePlans: {
      type: "boolean",
      label: "Automatically approve plans",
      description:
        "Automatically approve Claude Code Plan proposals and continue to execution. Only affects ExitPlanMode plan approvals; off by default.",
      default: false,
    },
    contextUsageDetail: {
      type: "select",
      label: "Context usage detail",
      description:
        "Auto asks Claude for a per-category context breakdown and falls back to a summary when the gateway is slow. Summary never sends token-count requests, which is the right choice for third-party gateways that cannot answer them.",
      options: ["auto", "summary"],
      experimental_optionLabels: {
        auto: "Auto (full breakdown, summary fallback)",
        summary: "Summary only (no token-count requests)",
      },
      default: "auto",
    },
    contextUsageRetryMinutes: {
      type: "number",
      label: "Context breakdown retry interval",
      description:
        "Minutes to read summaries before trying the per-category breakdown again after it timed out. 0 retries on every turn.",
      experimental_schema: z.number().int().min(0).max(10_080),
      default: 10,
    },
    contextUsageMaxAttempts: {
      type: "number",
      label: "Context breakdown attempt limit",
      description:
        "How many times the per-category breakdown may time out for a model before this provider stops asking for it. 0 keeps retrying forever.",
      experimental_schema: z.number().int().min(0).max(1_000),
      default: 0,
    },
    cacheStatsBanner: {
      type: "boolean",
      label: "Prompt cache banner",
      description:
        "Show the prompt-cache hit rate, context size and context use above each thread's composer.",
      default: true,
    },
    cacheStatsWindowSize: {
      type: "number",
      label: "Cache hit average window",
      description:
        "How many recent requests the banner's average hit rate covers.",
      experimental_schema: z.number().int().min(1).max(200),
      default: 20,
    },
    cacheHitStopBelowPercent: {
      type: "number",
      label: "Stop below cache hit percent",
      description:
        "A request counts as a low cache hit when the share of its prompt read from the cache is below this percent.",
      experimental_schema: z.number().min(0).max(100),
      default: 20,
    },
    cacheHitStopAfterRequests: {
      type: "number",
      label: "Stop after consecutive low cache hits",
      description:
        "Stop later turns in a thread after this many consecutive low-hit requests, so a gateway that stops caching cannot burn the quota. 0 never stops.",
      experimental_schema: z.number().int().min(0).max(1_000),
      default: 0,
    },
  });

  bb.providers.register({
    id: "claude-code-variant",
    displayName: "Claude Code Provider Variant",
    icon: "./icons/claude-code.svg",
    strings: {
      signInHint: "Run `claude` on the machine to sign in.",
      expiredHint: "Your Claude session expired. Run `claude`, then reload.",
      installUrl: "https://claude.com/claude-code",
      brandPrefix: "Claude ",
      planModeCopy:
        "Claude Code will plan without normal full-access execution.",
      iconTint: { light: "#D97757", dark: "#D97757" },
    },
    ...CLAUDE_NATIVE_ROOTS_DECLARATION,
    extensionKinds: {
      "cache-stats": { state: claudeCacheStatsStateSchema },
    },
    maintenance: { health: true, usage: true, installation: true },
    capabilities: {
      supportsServiceTier: true,
      supportsNativeUserQuestion: true,
      fork: "checkpoint",
      supportsManualCompaction: true,
      supportsThreadArchive: false,
      supportsThreadRename: false,
      permissionModes: ["accept-edits", "auto", "full"],
      reasoningLevels: ["low", "medium", "high", "xhigh", "ultracode", "max"],
    },
    reasoningLevels: [
      { id: "low", label: "Low" },
      { id: "medium", label: "Medium" },
      { id: "high", label: "High" },
      { id: "xhigh", label: "Extra High" },
      {
        id: "ultracode",
        label: "Ultracode",
        description: "Extra-high effort plus standing workflow orchestration.",
      },
      { id: "max", label: "Max" },
    ],
    serviceTiers: [
      { id: "default", label: "Default" },
      {
        id: "fast",
        label: "Fast",
        description:
          "Faster responses on supported Opus models at a higher cost per token.",
      },
    ],
    composerActions: ["plan"],
    completedTurnDisplay: "flat",
    internal_DO_NOT_USE_guidedSignIn: true,
    env: {
      passthrough: ["BB_CLAUDE_CODE_EXECUTABLE", "CLAUDE_CODE_OAUTH_TOKEN"],
    },
    models: { scope: "host" },
    deriveProviderOptions(context) {
      return {
        memoryEnabled: context.settings.memoryEnabled !== false,
        providerSubagentsEnabled: context.settings.subagentsDisabled !== true,
        workflowsEnabled: context.settings.workflowsDisabled !== true,
        chromeEnabled: context.settings.chromeEnabled === true,
        disable1MContext: context.settings.disable1MContext === true,
        artifactsEnabled: context.settings.artifactsEnabled === true,
        sandboxEnabled: context.settings.sandboxEnabled !== false,
        gitInstructionsEnabled:
          context.settings.gitInstructionsEnabled === true,
        fullAccessApprovalsEnabled:
          context.settings.fullAccessApprovalsEnabled === true,
        commandDescriptionsEnabled:
          context.settings.commandDescriptionsEnabled === true,
        autoApprovePlans: context.settings.autoApprovePlans === true,
        contextUsagePolicy: {
          mode:
            context.settings.contextUsageDetail === "summary"
              ? "summary"
              : "auto",
          retryMs:
            Number(context.settings.contextUsageRetryMinutes ?? 10) * 60_000,
          maxAttempts: Number(context.settings.contextUsageMaxAttempts ?? 0),
        },
        cacheStatsPolicy: {
          windowSize: Math.round(
            clampSetting(context.settings.cacheStatsWindowSize, 20, 1, 200),
          ),
          minHitPercent: clampSetting(
            context.settings.cacheHitStopBelowPercent,
            20,
            0,
            100,
          ),
          consecutiveRequests: Math.round(
            clampSetting(context.settings.cacheHitStopAfterRequests, 0, 0, 1_000),
          ),
        },
        ...(context.promptMode === "plan"
          ? { claudeCodePermissionMode: "plan" }
          : {}),
      };
    },
  });
}
