# Working on this plugin

## The development thread does not run this plugin

The bb thread used to develop this plugin runs on bb's stock `claude-code`
provider, not on the `claude-code-variant` provider this repository ships.
That is deliberate: `bb plugin reload provider-claude-code-variant` restarts
every thread on the variant, which would interrupt the thread making the
change.

Consequences to keep in mind:

- Changes here never affect the thread you are working in. New session
  options, changed settings defaults (for example `gitInstructionsEnabled`),
  and the prompt-cache card are absent from it until it runs on the variant
  provider and reloads.
- Do not read the development thread's own behaviour as evidence about this
  code, and do not attribute that behaviour to a plugin bug. Its system
  prompt, tools, and card come from the stock provider.
- Changes reach a running variant thread at reload, and settings that shape
  the system prompt take effect only in a new conversation or after the next
  compaction, because Claude Code records the prompt once and reuses it until
  then.
- End-to-end behaviour is the user's to verify in a thread on the variant
  provider. Stop after typecheck, tests, `bb plugin build`, and
  `bb plugin install`.
