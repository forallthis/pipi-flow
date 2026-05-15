---
name: pipi-flow
description: Run Pipi Flow maintenance workflows from Claude Code: initialize repo state, inspect status, sync forge issues and change requests, start a guarded issue repair branch, run an external agent loop, scan labeled issues, create a change request, and explicitly merge.
argument-hint: "[setup|init|status|next|sync|issues run|watch|fix ISSUE_ID|run ISSUE_ID|review ISSUE_ID|commit ISSUE_ID|pr ISSUE_ID|ship ISSUE_ID|merge ISSUE_ID]"
disable-model-invocation: true
---

# Pipi Flow Claude Code Wrapper

Use this skill when the user invokes `/pipi-flow` to operate the repository through Pipi Flow.

## Dispatch

Interpret `$ARGUMENTS` as the requested Pipi Flow action:

- Empty, `status`: run `pipi-flow status`.
- `setup`: run `pipi-flow setup --runtime claude`.
- `init`: run `pipi-flow init`.
- `next`: run `pipi-flow next`.
- `sync` or `forge sync`: run `pipi-flow forge sync`.
- `issues run`: run `pipi-flow issues run`.
- `watch`: run `pipi-flow watch`.
- `fix ISSUE_ID`: run `pipi-flow issue fix ISSUE_ID`, read the generated `agent.md`, follow it, validate the fix, then run `pipi-flow issue review ISSUE_ID`.
- `run ISSUE_ID`: run `pipi-flow issue run ISSUE_ID`; it will use `[runtime].automation` when configured, then fall back to `[agent].default`, or use an explicit `--command`/`--agent` if provided. Add `--check` only when Pipi Flow should run a separate post-agent validation loop.
- `review ISSUE_ID`: run `pipi-flow issue review ISSUE_ID`.
- `commit ISSUE_ID`: run `pipi-flow issue commit ISSUE_ID`.
- `pr ISSUE_ID`: run `pipi-flow issue pr ISSUE_ID`.
- `ship ISSUE_ID`: run `pipi-flow issue ship ISSUE_ID`.
- `merge ISSUE_ID`: run `pipi-flow issue merge ISSUE_ID` only when the user explicitly asks to merge.
- Add `--dry-run` when the user asks to preview PR, ship, merge, scheduler, or watcher side effects.

Before running any action other than help, run `pipi-flow setup --runtime claude` if `.pipi-flow/config.toml` is missing, contains placeholder forge values, lacks `[runtime].automation`, or has no default agent. Read the setup output so you know the detected forge, token availability, and selected automation agent. Do not pass `--force` unless the user explicitly asks to replace an existing agent configuration. Use `pipi-flow setup --runtime claude --login` only when the user explicitly wants setup to start OAuth Device Flow immediately.

If `pipi-flow` is not on PATH and `src/cli.js` exists, use:

```bash
node src/cli.js <args>
```

If neither is available, tell the user to install Pipi Flow from the source checkout first.

## Guardrails

- Do not merge, push, delete branches, or run destructive Git operations unless the user explicitly asks.
- Let `pipi-flow issue fix` create the repair branch.
- If the worktree is dirty and Pipi Flow refuses to start, report the blocker and ask whether to commit, stash, or rerun with `--allow-dirty`.
- Do not manually edit `.pipi-flow/` evidence files.
- Use `issue run` only with `[runtime].automation`, `[agent].default`, a configured named agent, or an explicit user-provided command.
- After code changes, run a focused validation command before `pipi-flow issue review ISSUE_ID`.
- Only run `pipi-flow issue ship ISSUE_ID` or `pipi-flow issue pr ISSUE_ID` when the user explicitly asks to push/create a change request.
- Only run `pipi-flow issue merge ISSUE_ID` when the user explicitly asks to merge.
- Only run `pipi-flow issues run` or `pipi-flow watch` when the user asks for scheduler or automatic labeled-issue processing.
- Scheduler merge remains opt-in through `--auto-merge` or `[scheduler].auto_merge`.
- Prefer `--dry-run` first when the user asks what Pipi Flow would push, create, merge, or schedule.

## Response Shape

End with:

- Branch name, when a fix lane was started.
- Evidence path written by Pipi Flow.
- Validation command and result, when code was changed.
- Change request URL, when one was created.
- Next recommended Pipi Flow command.
