---
description: Run Pipi Flow setup, forge sync, issue repair, agent execution, scheduler scans, PR creation, and explicit merge
argument-hint: "[setup|status|next|sync|issues run|watch|fix ISSUE_ID|run ISSUE_ID|review ISSUE_ID|commit ISSUE_ID|pr ISSUE_ID|ship ISSUE_ID|merge ISSUE_ID]"
---

# Pipi Flow

Use this command to operate the current repository through Pipi Flow.

## CLI Resolution

Prefer `pipi-flow` when it is installed. If it is not on PATH and `src/cli.js` exists in the current repository, use `node src/cli.js`. If neither is available, tell the user to install Pipi Flow from the source checkout first.

## Bootstrap

Before running any action other than help:

1. If `.pipi-flow/config.toml` is missing, run `pipi-flow setup --runtime claude`.
2. If `.pipi-flow/config.toml` exists but has placeholder forge values, missing runtime automation, or no default agent, run `pipi-flow setup --runtime claude`.
3. Read the setup output. It should show the detected forge, token availability, and selected automation agent.
4. If setup says auth is missing and the requested action needs private/write API access, prefer `pipi-flow auth login` for GitHub/OAuth-configured repos or ask the user to export the displayed token env var for other providers.
5. Do not pass `--force` unless the user explicitly asks to replace an existing agent configuration.

Use `pipi-flow setup --runtime claude --login` only when the user explicitly wants setup to start OAuth Device Flow immediately.

## Dispatch

Interpret `$ARGUMENTS` as the requested action:

- Empty, `status`: run `pipi-flow status`.
- `setup`: run `pipi-flow setup --runtime claude`.
- `next`: run `pipi-flow next`.
- `sync` or `forge sync`: run `pipi-flow forge sync`.
- `issues run`: run `pipi-flow issues run`.
- `watch`: run `pipi-flow watch`.
- `fix ISSUE_ID`: run `pipi-flow issue fix ISSUE_ID`, then read the generated `agent.md`.
- `run ISSUE_ID`: run `pipi-flow issue run ISSUE_ID`; add `--check` only when Pipi Flow should run a separate post-agent validation loop.
- `review ISSUE_ID`: run `pipi-flow issue review ISSUE_ID`.
- `commit ISSUE_ID`: run `pipi-flow issue commit ISSUE_ID`.
- `pr ISSUE_ID`: run `pipi-flow issue pr ISSUE_ID`.
- `ship ISSUE_ID`: run `pipi-flow issue ship ISSUE_ID`.
- `merge ISSUE_ID`: run `pipi-flow issue merge ISSUE_ID` only when the user explicitly asks to merge.
- Add `--dry-run` when the user asks to preview PR, ship, merge, scheduler, or watcher side effects.

## Guardrails

- Do not merge, push, delete branches, or run destructive Git operations unless the user explicitly asks.
- Let `pipi-flow issue fix` create the repair branch.
- If the worktree is dirty and Pipi Flow refuses to start, report the blocker and ask whether to commit, stash, or rerun with `--allow-dirty`.
- Do not manually edit `.pipi-flow/` evidence files.
- Use `issue run` only with `[runtime].automation`, `[agent].default`, a configured named agent, or an explicit user-provided command.
- Only run `pipi-flow issue ship ISSUE_ID` or `pipi-flow issue pr ISSUE_ID` when the user explicitly asks to push/create a change request.
- Only run `pipi-flow issue merge ISSUE_ID` when the user explicitly asks to merge.
- Only run `pipi-flow issues run` or `pipi-flow watch` when the user asks for scheduler or automatic labeled-issue processing.
- Scheduler merge remains opt-in through `--auto-merge` or `[scheduler].auto_merge`.
- Prefer `--dry-run` first when the user asks what Pipi Flow would push, create, merge, or schedule.

## Response Shape

End with the branch name when a fix lane was started, evidence path written by Pipi Flow, validation result when code was changed, change request URL when one was created, and next recommended Pipi Flow command.
