---
name: pipi-flow
description: Use Pipi Flow from Codex for repository maintenance workflows: initialize .pipi-flow state, inspect status, sync forge issues and change requests, start guarded issue repair branches, run an AI coding fix, write review evidence, ship change requests, and scan labeled issues. Use when the user asks about Pipi Flow, forge sync, issue repair, automatic maintenance, or fixing a forge issue through pipi-flow.
---

# Pipi Flow Codex Wrapper

Use the repository's Pipi Flow CLI as the source of truth. Prefer `pipi-flow` when it is installed; use `node src/cli.js` when this is the Pipi Flow source repository.

## Command Selection

- Help: `pipi-flow --help`
- Initialize: `pipi-flow init`
- One-click setup: `pipi-flow setup --runtime codex`
- Status: `pipi-flow status`
- Next step: `pipi-flow next`
- Forge sync: `pipi-flow forge sync`
- Scan labeled issues once: `pipi-flow issues run`
- Watch labeled issues locally: `pipi-flow watch`
- Start issue repair: `pipi-flow issue fix <issue-id>`
- Run configured agent loop: `pipi-flow issue run <issue-id>`
- Run explicit agent loop: `pipi-flow issue run <issue-id> --command "<agent-command>"`
- Run with Pipi Flow validation: `pipi-flow issue run <issue-id> --check "<validation-command>" --max-attempts <n>`
- Review repair: `pipi-flow issue review <issue-id>`
- Commit repair: `pipi-flow issue commit <issue-id>`
- Create change request: `pipi-flow issue pr <issue-id>`
- Ship repair: `pipi-flow issue ship <issue-id>`
- Merge change request: `pipi-flow issue merge <issue-id>`
- Preview side effects: add `--dry-run` to `issue pr`, `issue ship`, `issue merge`, `issues run`, or `watch`

If `pipi-flow` is not on PATH and `src/cli.js` exists, use the same arguments with:

```bash
node src/cli.js <args>
```

If neither is available, tell the user to install Pipi Flow from the source checkout first.

## Automatic Bootstrap

Before running any Pipi Flow workflow command other than help, make sure the repository is configured:

1. If `.pipi-flow/config.toml` is missing, run `pipi-flow setup --runtime codex`.
2. If `.pipi-flow/config.toml` exists but has placeholder forge values, missing runtime automation, or no default agent, run `pipi-flow setup --runtime codex`.
3. Read the setup output. It should show the detected forge, token availability, and selected automation agent.
4. If setup says auth is missing and the next command needs private/write API access, prefer `pipi-flow auth login` for GitHub/OAuth-configured repos or ask the user to export the displayed token env var for other providers.
5. Continue with the user's requested command.

Do not pass `--force` during bootstrap unless the user explicitly asks to replace an existing agent configuration.
Use `pipi-flow setup --runtime codex --login` only when the user explicitly wants setup to start OAuth Device Flow immediately.

## Guardrails

- Do not merge, push, delete branches, or run destructive Git operations unless the user explicitly asks.
- Let `pipi-flow issue fix` create the repair branch; do not create a different branch first.
- If `issue fix` refuses because the worktree is dirty, report the blocking files and ask whether to commit, stash, or rerun with `--allow-dirty`.
- Do not edit `.pipi-flow/` manually except when running Pipi Flow commands that write evidence.
- After making code changes for an issue, run a focused validation command, then run `pipi-flow issue review <issue-id>`.
- Create a change request only after the user has pushed the repair branch or explicitly asks you to push.
- Only run `pipi-flow issues run` or `pipi-flow watch` when the user asks for scheduler or automatic labeled-issue processing.
- Scheduler merge remains opt-in through `--auto-merge` or `[scheduler].auto_merge`.
- Prefer `--dry-run` first when the user asks what Pipi Flow would push, create, merge, or schedule.

## Workflow: Sync

1. Run automatic bootstrap.
2. Run `pipi-flow status`.
3. Run `pipi-flow forge sync`.
4. Read the evidence path printed by the command.
5. Summarize open issues, open change requests, and the suggested next step.

## Workflow: Fix Issue

1. Get the issue id from the user or from the latest sync evidence.
2. Run automatic bootstrap.
3. Run `pipi-flow issue fix <issue-id>`.
4. Read the generated `agent.md` path printed by the command.
5. If the user wants Pipi Flow to drive the configured agent loop, run `pipi-flow issue run <issue-id>`. Add `--check` only when the user wants Pipi Flow to run a separate post-agent validation loop.
6. Otherwise, follow `agent.md` yourself as standing instructions for the repair.
7. Inspect the codebase, make a focused fix, and run the smallest useful validation command.
8. Run `pipi-flow issue review <issue-id>`.
9. If the user asks to ship the repair, run `pipi-flow issue ship <issue-id>`; otherwise push the branch with confirmation or after explicit instruction, then run `pipi-flow issue pr <issue-id>`.
10. If the user explicitly asks to merge, run `pipi-flow issue merge <issue-id>`.
11. Summarize the branch, changed files, validation result, agent-loop evidence when present, review evidence path, and change request URL when created.

## Workflow: Scheduler

1. Run automatic bootstrap.
2. Confirm the user wants labeled-issue automation.
3. Use `pipi-flow issues run` for one scan, or `pipi-flow watch --interval <seconds>` for a local foreground watcher.
4. Default scheduler behavior scans `pipi-flow:fix`, runs the configured automation agent, ships a draft change request, and writes `scheduler.md` evidence.
5. Use `--auto-merge` only when the user explicitly asks for automatic merge.
6. Use `pipi-flow issues run --dry-run` to preview the matching issues without creating branches or running agents.

## Workflow: External Agent Command

When the user wants Pipi Flow to launch another local agent command, run:

```bash
pipi-flow issue run <issue-id>
```

Use `--agent <name>` or `--command "<agent-command>"` when the repository has no configured `[runtime].automation` or `[agent].default`.
Use `--check "<validation-command>"` only when Pipi Flow should add its own retrying validation loop; otherwise validation belongs to the agent command itself.

The subprocess receives `PIPI_FLOW_AGENT_INSTRUCTIONS`, `PIPI_FLOW_RUN_DIR`, `PIPI_FLOW_ISSUE_ID`, `PIPI_FLOW_ISSUE_TITLE`, `PIPI_FLOW_FIX_BRANCH`, `PIPI_FLOW_AGENT_ATTEMPT`, and `PIPI_FLOW_LAST_CHECK_OUTPUT`.
