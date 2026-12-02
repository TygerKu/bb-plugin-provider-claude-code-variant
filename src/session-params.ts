import {
  jsonValueSchema,
  removeCommandMentionsFromPromptInput,
  type DynamicTool,
  type InstructionMode,
  type PromptInput,
  type ReasoningLevel,
  type ServiceTier,
  type RuntimePermissionPolicy,
  buildShellEnvOverrides,
} from "@get-bb/plugin-sdk/provider-bridge";
import { z } from "zod";
import {
  toClaudePermissionMode,
  type ClaudePermissionMode,
} from "./interactive-contract.js";
import type { ClaudeContextUsagePolicy } from "./bridge/context-usage-probe.js";
import {
  DEFAULT_CLAUDE_CACHE_STATS_POLICY,
  claudeCacheStatsPolicySchema,
  type ClaudeCacheStatsPolicy,
} from "./cache-stats.js";

interface AdditionalWorkspaceWriteRootsParams {
  additionalWorkspaceWriteRoots: string[];
}

interface ClaudeLocalPluginConfig {
  type: "local";
  path: string;
}

interface ClaudeSkillConfigParams {
  plugins: ClaudeLocalPluginConfig[];
}

export interface ClaudeCodeSkillRoot {
  id: string;
  localPluginPath: string;
}

function buildAdditionalWorkspaceWriteRootsParams(
  roots: readonly string[],
): AdditionalWorkspaceWriteRootsParams | undefined {
  return roots.length > 0
    ? { additionalWorkspaceWriteRoots: [...roots] }
    : undefined;
}

function buildClaudeSkillConfigParams(
  skillRoots: readonly ClaudeCodeSkillRoot[] | undefined,
): ClaudeSkillConfigParams | undefined {
  if (!skillRoots || skillRoots.length === 0) {
    return undefined;
  }

  return {
    plugins: skillRoots.map((skillRoot): ClaudeLocalPluginConfig => ({
      type: "local",
      path: skillRoot.localPluginPath,
    })),
  };
}

function buildClaudeCodeConfig(
  envVars?: Record<string, string>,
): Record<string, unknown> | undefined {
  if (!envVars) {
    return undefined;
  }
  const overrides = buildShellEnvOverrides(envVars);
  return Object.keys(overrides).length > 0 ? { envVars: overrides } : undefined;
}

export type ClaudeSessionExecutionOptions = RuntimePermissionPolicy & {
  model?: string | undefined;
  reasoningLevel?: ReasoningLevel | undefined;
  serviceTier?: ServiceTier | undefined;
  instructions?: string | undefined;
  envVars?: Record<string, string> | undefined;
  claudeCodePermissionMode?: "plan" | undefined;
  workflowsEnabled: boolean;
  chromeEnabled: boolean;
  disable1MContext: boolean;
  artifactsEnabled: boolean;
  sandboxEnabled: boolean;
  fullAccessApprovalsEnabled: boolean;
  commandDescriptionsEnabled: boolean;
  contextUsagePolicy?: ClaudeContextUsagePolicy | undefined;
  cacheStatsPolicy?: ClaudeCacheStatsPolicy | undefined;
  autoApprovePlans: boolean;
  autoApprovePlansThreadScoped: boolean;
  memoryEnabled?: boolean | undefined;
  providerSubagentsEnabled?: boolean | undefined;
  gitInstructionsEnabled?: boolean | undefined;
  skillRoots?: readonly ClaudeCodeSkillRoot[] | undefined;
};

export const DEFAULT_CLAUDE_CONTEXT_USAGE_POLICY: ClaudeContextUsagePolicy = {
  mode: "auto",
  retryMs: 600_000,
  maxAttempts: 0,
};

function resolveClaudeSessionPermissionMode(
  options: ClaudeSessionExecutionOptions,
): ClaudePermissionMode {
  return options.claudeCodePermissionMode ?? toClaudePermissionMode(options);
}

interface BuildInternalSessionParamsArgs {
  additionalWorkspaceWriteRoots: readonly string[];
  cwd: string;
  dynamicTools?: readonly DynamicTool[] | undefined;
  instructionMode: InstructionMode;
  options: ClaudeSessionExecutionOptions;
  threadId: string;
}

function buildInternalSessionParams(
  args: BuildInternalSessionParamsArgs,
): Record<string, unknown> {
  const baseInstructions = args.options.instructions ?? "";
  const config = buildClaudeCodeConfig(args.options.envVars);
  const dynamicTools = args.dynamicTools?.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: jsonValueSchema.parse(t.inputSchema),
  }));
  const permissionPolicy = args.options;
  const additionalWorkspaceWriteRootsParams =
    permissionPolicy.permissionScope === "workspace"
      ? buildAdditionalWorkspaceWriteRootsParams(
          args.additionalWorkspaceWriteRoots,
        )
      : undefined;
  const skillConfig = buildClaudeSkillConfigParams(args.options.skillRoots);
  return {
    baseInstructions,
    threadId: args.threadId,
    cwd: args.cwd,
    instructionMode: args.instructionMode,
    permissionMode: resolveClaudeSessionPermissionMode(args.options),
    approvedPlanPermissionMode: toClaudePermissionMode(permissionPolicy),
    permissionScope: permissionPolicy.permissionScope,
    permissionEscalation: permissionPolicy.permissionEscalation,
    ...(additionalWorkspaceWriteRootsParams
      ? additionalWorkspaceWriteRootsParams
      : {}),
    ...(skillConfig ? skillConfig : {}),
    ...(config ? { config } : {}),
    ...(args.options.model ? { model: args.options.model } : {}),
    ...(args.options.reasoningLevel
      ? { reasoningLevel: args.options.reasoningLevel }
      : {}),
    serviceTier: args.options.serviceTier ?? "default",
    workflowsEnabled: args.options.workflowsEnabled,
    chromeEnabled: args.options.chromeEnabled,
    disable1MContext: args.options.disable1MContext,
    artifactsEnabled: args.options.artifactsEnabled,
    sandboxEnabled: args.options.sandboxEnabled,
    fullAccessApprovalsEnabled: args.options.fullAccessApprovalsEnabled,
    commandDescriptionsEnabled: args.options.commandDescriptionsEnabled,
    contextUsagePolicy:
      args.options.contextUsagePolicy ?? DEFAULT_CLAUDE_CONTEXT_USAGE_POLICY,
    cacheStatsPolicy:
      args.options.cacheStatsPolicy ?? DEFAULT_CLAUDE_CACHE_STATS_POLICY,
    autoApprovePlans: args.options.autoApprovePlans,
    autoApprovePlansThreadScoped: args.options.autoApprovePlansThreadScoped,
    memoryEnabled: args.options.memoryEnabled,
    providerSubagentsEnabled: args.options.providerSubagentsEnabled,
    gitInstructionsEnabled: args.options.gitInstructionsEnabled,
    ...(dynamicTools && dynamicTools.length > 0 ? { dynamicTools } : {}),
  };
}

const claudeProviderOptionsSchema = z
  .object({
    claudeCodePermissionMode: z.literal("plan").optional(),
    workflowsEnabled: z.boolean().optional(),
    chromeEnabled: z.boolean().optional(),
    disable1MContext: z.boolean().optional(),
    artifactsEnabled: z.boolean().optional(),
    sandboxEnabled: z.boolean().optional(),
    fullAccessApprovalsEnabled: z.boolean().optional(),
    commandDescriptionsEnabled: z.boolean().optional(),
    contextUsagePolicy: z
      .object({
        mode: z.enum(["auto", "summary"]),
        retryMs: z.number(),
        maxAttempts: z.number(),
      })
      .optional(),
    cacheStatsPolicy: claudeCacheStatsPolicySchema.optional(),
    autoApprovePlans: z.boolean().optional(),
    memoryEnabled: z.boolean().optional(),
    providerSubagentsEnabled: z.boolean().optional(),
    gitInstructionsEnabled: z.boolean().optional(),
    additionalWorkspaceWriteRoots: z.array(z.string()).optional(),
  })
  .passthrough();

type ClaudeCanonicalExecutionOptions = RuntimePermissionPolicy & {
  model?: string | undefined;
  reasoningLevel?: ReasoningLevel | undefined;
  serviceTier?: ServiceTier | undefined;
  instructions?: string | undefined;
  envVars?: Record<string, string> | undefined;
  providerOptions?: Record<string, unknown> | undefined;
  sessionOptions?: Record<string, string | boolean> | undefined;
};

function resolveAutoApprovePlans(args: {
  globalDefault: boolean | undefined;
  sessionOptions: Record<string, string | boolean> | undefined;
}): boolean {
  const selected = args.sessionOptions?.autoApprovePlans;
  return typeof selected === "boolean" ? selected : (args.globalDefault ?? false);
}

function hasAutoApprovePlansSelection(
  sessionOptions: Record<string, string | boolean> | undefined,
): boolean {
  return Object.hasOwn(sessionOptions ?? {}, "autoApprovePlans");
}

interface BuildClaudeSessionParamsArgs {
  threadId: string;
  cwd: string;
  options: ClaudeCanonicalExecutionOptions;
  instructionMode: InstructionMode;
  dynamicTools?: readonly DynamicTool[] | undefined;
  skillRoots?: readonly ClaudeCodeSkillRoot[] | undefined;
}

export function buildClaudeSessionParams(
  args: BuildClaudeSessionParamsArgs,
): Record<string, unknown> {
  const providerOptions = claudeProviderOptionsSchema.parse(
    args.options.providerOptions ?? {},
  );
  const config = buildClaudeCodeConfig(args.options.envVars);
  return buildInternalSessionParams({
    additionalWorkspaceWriteRoots:
      providerOptions.additionalWorkspaceWriteRoots ?? [],
    cwd: args.cwd,
    dynamicTools: args.dynamicTools,
    instructionMode: args.instructionMode,
    threadId: args.threadId,
    options: {
      ...args.options,
      skillRoots: args.skillRoots,
      claudeCodePermissionMode: providerOptions.claudeCodePermissionMode,
      workflowsEnabled: providerOptions.workflowsEnabled ?? false,
      chromeEnabled: providerOptions.chromeEnabled ?? false,
      disable1MContext: providerOptions.disable1MContext ?? false,
      artifactsEnabled: providerOptions.artifactsEnabled ?? false,
      sandboxEnabled: providerOptions.sandboxEnabled ?? true,
      fullAccessApprovalsEnabled:
        providerOptions.fullAccessApprovalsEnabled ?? false,
      commandDescriptionsEnabled:
        providerOptions.commandDescriptionsEnabled ?? false,
      contextUsagePolicy:
        providerOptions.contextUsagePolicy ??
        DEFAULT_CLAUDE_CONTEXT_USAGE_POLICY,
      cacheStatsPolicy:
        providerOptions.cacheStatsPolicy ?? DEFAULT_CLAUDE_CACHE_STATS_POLICY,
      autoApprovePlans: resolveAutoApprovePlans({
        globalDefault: providerOptions.autoApprovePlans,
        sessionOptions: args.options.sessionOptions,
      }),
      autoApprovePlansThreadScoped: hasAutoApprovePlansSelection(
        args.options.sessionOptions,
      ),
      memoryEnabled: providerOptions.memoryEnabled,
      providerSubagentsEnabled: providerOptions.providerSubagentsEnabled,
      gitInstructionsEnabled: providerOptions.gitInstructionsEnabled ?? true,
    },
  });
}

function stripClaudePlanCommandMentions(args: {
  input: readonly PromptInput[];
  claudeCodePermissionMode: "plan" | undefined;
}): PromptInput[] {
  if (args.claudeCodePermissionMode !== "plan") {
    return [...args.input];
  }
  return removeCommandMentionsFromPromptInput(args.input, {
    trigger: "/",
    name: "plan",
  });
}

interface BuildClaudeTurnParamsArgs {
  threadId: string;
  providerThreadId: string | null;
  expectedTurnId?: string | undefined;
  input: readonly PromptInput[];
  options: ClaudeCanonicalExecutionOptions;
}

export function buildClaudeTurnParams(
  args: BuildClaudeTurnParamsArgs,
): Record<string, unknown> {
  const providerOptions = claudeProviderOptionsSchema.parse(
    args.options.providerOptions ?? {},
  );
  const config = buildClaudeCodeConfig(args.options.envVars);
  return {
    threadId: args.threadId,
    providerThreadId: args.providerThreadId,
    ...(args.expectedTurnId !== undefined
      ? { expectedTurnId: args.expectedTurnId }
      : {}),
    input: stripClaudePlanCommandMentions({
      input: args.input,
      claudeCodePermissionMode: providerOptions.claudeCodePermissionMode,
    }),
    ...(args.options.model ? { model: args.options.model } : {}),
    ...(args.options.reasoningLevel
      ? { reasoningLevel: args.options.reasoningLevel }
      : {}),
    ...(args.options.serviceTier !== undefined
      ? { serviceTier: args.options.serviceTier }
      : {}),
    workflowsEnabled: providerOptions.workflowsEnabled,
    chromeEnabled: providerOptions.chromeEnabled,
    disable1MContext: providerOptions.disable1MContext,
    artifactsEnabled: providerOptions.artifactsEnabled,
    sandboxEnabled: providerOptions.sandboxEnabled,
    fullAccessApprovalsEnabled: providerOptions.fullAccessApprovalsEnabled,
    commandDescriptionsEnabled: providerOptions.commandDescriptionsEnabled,
    contextUsagePolicy: providerOptions.contextUsagePolicy,
    cacheStatsPolicy: providerOptions.cacheStatsPolicy,
    autoApprovePlans: resolveAutoApprovePlans({
      globalDefault: providerOptions.autoApprovePlans,
      sessionOptions: args.options.sessionOptions,
    }),
    autoApprovePlansThreadScoped: hasAutoApprovePlansSelection(
      args.options.sessionOptions,
    ),
    memoryEnabled: providerOptions.memoryEnabled,
    providerSubagentsEnabled: providerOptions.providerSubagentsEnabled,
    gitInstructionsEnabled: providerOptions.gitInstructionsEnabled,
    ...(config ? { config } : {}),
    permissionMode: toClaudePermissionMode(args.options),
    permissionScope: args.options.permissionScope,
    additionalWorkspaceWriteRoots: providerOptions.additionalWorkspaceWriteRoots ?? [],
    permissionEscalation: args.options.permissionEscalation,
    ...(providerOptions.claudeCodePermissionMode !== undefined
      ? { claudeCodePermissionMode: providerOptions.claudeCodePermissionMode }
      : {}),
  };
}
