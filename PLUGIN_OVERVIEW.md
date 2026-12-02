Start a thread, pick Claude Code, and let it work in your repository from bb. The plugin drives the Claude Code CLI on the host machine. It streams the agent's work into the bb timeline.

## What you get

- Permission modes `accept-edits`, `auto`, and `full`, plus a plan action in the composer.
- Reasoning levels from Low to Max, plus Ultracode, which turns on multi-agent workflow orchestration.
- Checkpoint forks, manual compaction, and native questions from the agent.
- Claude Code skills and provider-native CLAUDE.md or supported AGENTS.md files
  from your home directory and project.
- Health, usage, and install status for Claude Code on each host, with an install or update action.
- A prompt-cache card directly above the composer with the last model, output rate, cache hit rate, API time, average hit rate, and context use, plus lifetime session totals (API requests and success rate, low-hit requests, tokens, cache read/written, session cache hit, API and tool time, compactions) that survive restarts, and an option to stop turns after a run of requests that miss the cache.

## Settings

- `Claude Code memory`: let Claude Code read and write its auto-memory.
- `Disable provider subagents`: hide native Agent, Task, and ListAgents tools so the agent delegates through bb. Changes restart Claude before the next turn, preserving the conversation.
- `Disable Workflow tool`: hide the native Workflow tool.
- `Claude in Chrome`: start Claude Code with the browser tools.
- `Command descriptions`: title Bash command rows with Claude's short description instead of the raw command.
- `Automatically approve plans`: a per-thread option, off by default, selectable in the model picker alongside the Fast service tier. It approves only Plan proposals; it does not change other tool permissions. The global setting of the same name, changed with `bb plugin config provider-claude-code-variant set autoApprovePlans true`, applies only to threads without their own selection.
- `Prompt cache banner`: show the cache hit rate, context size, and context use above the composer. On by default.
- `Cache hit average window`: how many recent requests the banner's average covers.
- `Stop below cache hit percent`: the share of a request's prompt that must come from the cache for the request to count as a hit.
- `Stop after consecutive low cache hits`: refuse later turns in a thread after this many low-hit requests in a row, so a gateway that stops caching cannot drain the quota. Off by default; turning it off, raising it, or lowering the threshold resumes the thread.

## Maintaining this fork

This repository carries the official provider's Git history on the `upstream/provider-claude-code` branch, so upstream sync is a merge rather than a hand-ported patch series. The procedure, conflict guidance, and the list of features to preserve are in [UPSTREAM_MAINTENANCE.md](./UPSTREAM_MAINTENANCE.md).

## Requirements

- Install the Claude Code CLI (`claude`) on the host machine. The plugin can run the installer for you.
- Sign in with `claude` on that machine. bb reads the sign-in state to show account and plan.
- `Claude in Chrome` needs the Chrome extension and a claude.ai login on the host.
