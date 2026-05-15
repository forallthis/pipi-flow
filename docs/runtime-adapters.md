# Runtime Adapters

Pipi Flow treats Claude Code and Codex as runtime adapters over the same
repository-local `.pipi-flow` protocol.

## Interactive Runtimes

Claude Code interactive:

- Slash commands should run `pipi-flow setup --runtime claude` on first use, then
  wrap `pipi-flow status` and issue workflow commands.
- Claude Code agents may execute task phases, but must write phase artifacts.

Codex interactive:

- Skills should run `pipi-flow setup --runtime codex` on first use, then expose
  the same workflow commands as Claude Code.
- Codex subagents may execute research, planning, review, and validation roles.

## Automation Runtimes

Codex automation is the preferred unattended runtime for `issues run` and
`watch`.

Claude Code batch is supported through `[runtime].automation` and can be invoked
by Pipi Flow's local scheduler. External schedulers such as cron, systemd
timers, Windows Task Scheduler, GitHub Actions, Gitea Actions, or GitLab CI can
run `pipi-flow issues run` for one-shot processing.

Claude Code batch should run one lane per invocation and must write evidence
before exiting.
