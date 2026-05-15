# Pipi Flow

Languages: English | [简体中文](README.zh-CN.md)

Repository: [github.com/forallthis/pipi-flow](https://github.com/forallthis/pipi-flow)

Pipi Flow is a usable CLI and plugin wrapper for AI-maintained Git repositories.
It turns forge issues into guarded repair lanes that Codex, Claude Code, or a
custom local agent can run and continue through repository-local `.pipi-flow/`
state.

## What It Does

- Sync open issues and change requests from GitHub or Gitea/Forgejo.
- Create a dedicated repair branch for one issue.
- Write durable issue and agent instructions into `.pipi-flow/runs/`.
- Run a configured Codex, Claude Code, or custom local agent.
- Review, commit, push, create PRs/change requests, and explicitly merge.
- Scan labeled issues once or keep a local watcher running for unattended automation.

It can automatically ship draft change requests for scheduler-owned issues, but
merge remains explicit or opt-in.

## Install

Pipi Flow requires Node.js 18 or newer. Before the npm package is published,
install it from a source checkout:

```bash
npm install --global .
pipi-flow --help
```

For local development inside this repository:

```bash
node src/cli.js --help
```

## Plugin Usage

Claude Code can install Pipi Flow from this repository as a marketplace plugin:

```text
/plugin marketplace add https://github.com/forallthis/pipi-flow
/plugin install pipi-flow
```

Codex can add the same repository as a plugin marketplace:

```bash
codex plugin marketplace add https://github.com/forallthis/pipi-flow
```

On first use, the wrapper bootstraps the repository:

```bash
# Claude Code
pipi-flow setup --runtime claude

# Codex
pipi-flow setup --runtime codex
```

That creates or completes `.pipi-flow/config.toml` from Git remote metadata,
auto-detects GitHub and Gitea/Forgejo-compatible HTTP remotes when possible,
reports whether the configured forge token is available, and configures the
selected runtime as the default repair agent.

## CLI Quick Start

If `origin` points to GitHub or a Gitea/Forgejo-compatible HTTP remote, setup
can infer the forge config:

```bash
pipi-flow setup --runtime codex
pipi-flow forge sync
pipi-flow status
```

For Claude Code:

```bash
pipi-flow setup --runtime claude
```

For Gitea or Forgejo SSH remotes where the host cannot be probed over HTTPS,
pass the provider once:

```bash
pipi-flow setup --runtime codex --provider gitea
```

Explicit repository coordinates also work:

```bash
pipi-flow setup --runtime codex --provider github --owner org --repo repo
pipi-flow setup --runtime codex --provider gitea --base-url https://git.example.com --owner team --repo service
```

`setup` is idempotent. It creates missing protocol files, completes missing or
placeholder forge config from Git remote metadata, fills missing agent
configuration, and reports token availability. It does not replace an existing
agent config unless `--force` is passed.

When GitHub OAuth is configured and you want setup to start Device Flow
immediately, pass:

```bash
pipi-flow setup --runtime codex --login
```

## Issue Repair Workflow

Start with forge evidence:

```bash
pipi-flow forge sync
```

Start a guarded repair lane for issue `42`:

```bash
pipi-flow issue fix 42
```

This fetches the issue, checks the Git worktree, creates a branch such as
`pipi-flow/issue-42-fix-login-bug`, and writes:

- `.pipi-flow/runs/<run>/issue.md`
- `.pipi-flow/runs/<run>/agent.md`
- `.pipi-flow/runs/<run>/metadata.json`

Run the configured agent:

```bash
pipi-flow issue run 42
```

By default, Pipi Flow does not run a separate post-agent check. The configured
agent is expected to repair and validate according to `agent.md`; Pipi Flow
records the agent output and moves the lane to review.

Add a Pipi Flow validation loop only when you want an extra check and retry
cycle:

```bash
pipi-flow issue run 42 --check "npm test" --max-attempts 3
```

Collect review evidence:

```bash
pipi-flow issue review 42
```

Commit only business changes, leaving `.pipi-flow/` evidence local:

```bash
pipi-flow issue commit 42
```

Push the branch and create a PR/change request:

```bash
git push -u origin HEAD
pipi-flow issue pr 42
```

`issue pr` refuses to run until the branch has an upstream and review evidence
exists.

For the full automation path after `issue run`, use:

```bash
pipi-flow issue ship 42
```

`issue ship` runs review, commits business changes, pushes the branch, and
creates a draft change request. Pass `--ready` when you want the change request
created as ready for review instead of draft.

Merging is explicit:

```bash
pipi-flow issue merge 42 --method squash
```

`issue merge` refuses draft change requests, dirty business files, closed
change requests, and failing checks unless you pass an explicit override such as
`--allow-draft` or `--ignore-checks`.

Preview shipping or merge actions with `--dry-run`:

```bash
pipi-flow issue ship 42 --dry-run
pipi-flow issue pr 42 --dry-run
pipi-flow issue merge 42 --dry-run
```

Dry run mode prints the commit files, commit message, push command, change
request title/target, merge method, checks, and branch cleanup plan without
staging, committing, pushing, creating a change request, merging, deleting
branches, or updating Pipi Flow state.

### Scheduler

For unattended automation, label issues with `pipi-flow:fix`, then run one scan:

```bash
pipi-flow issues run
```

By default this scans open issues, processes one matching issue at a time, runs
the configured automation agent, commits the business changes, pushes the repair
branch, and opens a draft change request. It uses local locks in
`.pipi-flow/locks/` so two Pipi Flow processes do not start the same issue at
the same time.

To keep a local watcher running:

```bash
pipi-flow watch --interval 300
```

Useful overrides:

```bash
pipi-flow issues run --label ai:fix --limit 3
pipi-flow issues run --no-ship
pipi-flow issues run --auto-merge --method squash --delete-branch
pipi-flow issues run --dry-run
pipi-flow watch --once
```

`auto_merge` is off by default. When enabled, scheduler-created change requests
are created as ready and `issue merge` still applies its normal safety checks.
Scheduler `--dry-run` scans matching issues and reports what would run, ship, or
merge without creating branches, running agents, pushing, or writing evidence.

## Commands

| Command | Purpose |
| --- | --- |
| `pipi-flow setup` | Bootstrap `.pipi-flow/config.toml` and default agent config. |
| `pipi-flow init` | Lower-level protocol initialization. |
| `pipi-flow auth login` | Start the configured OAuth Device Flow and cache the token. |
| `pipi-flow auth refresh` | Force-refresh `.pipi-flow/cache/token.json` with `refresh_token`. |
| `pipi-flow status` | Show project, forge, runtime, Git, and next-step status. |
| `pipi-flow next` | Print the next suggested Pipi Flow command. |
| `pipi-flow forge sync` | Sync open issues and change requests into evidence files. |
| `pipi-flow issues run` | Scan labeled issues once and run the configured automation flow. |
| `pipi-flow watch` | Keep scanning labeled issues on a local interval. |
| `pipi-flow issue fix <id>` | Create a repair branch and write issue/agent evidence. |
| `pipi-flow issue run <id>` | Run the configured or explicit local agent command. |
| `pipi-flow issue commit <id>` | Commit business changes while leaving `.pipi-flow/` evidence untracked. |
| `pipi-flow issue review <id>` | Record Git status, diff stat, and diff evidence. |
| `pipi-flow issue pr <id>` | Create a draft PR/change request after push. |
| `pipi-flow issue ship <id>` | Review, commit, push, and create a change request in one command. |
| `pipi-flow issue merge <id>` | Explicitly merge an existing change request after safety checks. |

Add `--dry-run` to `issue pr`, `issue ship`, `issue merge`, `issues run`, or
`watch` to preview side effects without applying them.

## Configuration

`pipi-flow setup` writes `.pipi-flow/config.toml`. A typical GitHub config:

```toml
[project]
name = "repo"

[git]
remote = "origin"
default_branch = "main"
automation_branch_prefix = "pipi-flow/"
protected_branches = ["main", "master", "develop"]

[forge]
provider = "github"
base_url = "https://github.com"
owner = "org"
repo = "repo"

# Optional API authentication. Git SSH keys are used by Git itself; this token is
# only for forge HTTP API calls such as private repository sync or higher rate limits.
[forge.auth]
method = "oauth"
token_env = "GITHUB_TOKEN"
client_id_env = "PIPI_FLOW_GITHUB_CLIENT_ID"
client_secret_env = "PIPI_FLOW_GITHUB_CLIENT_SECRET"

[runtime]
interactive = "codex"
automation = "codex"

[workflow]
roadmap_file = ".pipi-flow/ROADMAP.md"
mode = "balanced"

[scheduler]
issue_label = "pipi-flow:fix"
interval_seconds = 300
limit = 1
auto_ship = true
auto_merge = false
ready = false
merge_method = "squash"
delete_branch = false

[agent]
default = "codex"

[agent.commands]
codex = "codex exec --sandbox workspace-write --ask-for-approval never --cd . \"Read and follow the Pipi Flow issue repair instructions in {instructions}.\""
```

For Claude Code:

```toml
[runtime]
interactive = "claude"
automation = "claude-auto"

[agent]
default = "claude-auto"

[agent.commands]
claude = "claude -p --permission-mode acceptEdits \"Read and follow the Pipi Flow issue repair instructions in {instructions}.\""
claude-auto = "claude -p --dangerously-skip-permissions \"Read and follow the Pipi Flow issue repair instructions in {instructions}.\""
```

`claude` is the supervised profile for interactive use. `claude-auto` is the
unattended repair profile used by `pipi-flow issue run` through
`[runtime].automation`; it bypasses Claude Code permission prompts and should
only be used in trusted worktrees.

For a custom agent:

```bash
pipi-flow setup --agent my-agent --agent-command "my-agent-command {instructions}"
```

Available command template tokens:

- `{instructions}`: Absolute path to `.pipi-flow/runs/<run>/agent.md`.
- `{issue}` / `{issueId}`: Numeric issue id.
- `{title}`: Issue title.
- `{branch}`: Repair branch.
- `{runDir}`: Absolute run directory.

### Optional Pipi Flow Check

`check_command` is intentionally not configured by default. Most coding agents
already run their own validation. Add it only when you want Pipi Flow to run a
separate retrying validation loop:

```toml
[agent]
check_command = "npm test"
```

Leaving it unset, or setting it to an empty string, skips the extra Pipi Flow
check.

### Scheduler Configuration

`issues run` and `watch` read `[scheduler]` from `config.toml`.

- `issue_label`: label used to select open issues. Use `all`, `*`, or an empty
  CLI value to scan all open issues.
- `interval_seconds`: default polling interval for `watch`.
- `limit`: maximum issues processed per scan. Keep this at `1` unless automatic
  shipping is enabled.
- `auto_ship`: when true, the scheduler runs `issue ship` after the agent loop.
- `ready`: when false, shipped change requests are draft by default.
- `auto_merge`: opt-in. When true, the scheduler also runs `issue merge`.
- `merge_method`: `squash`, `merge`, or `rebase`.

### Authentication

Git authentication and forge API authentication are separate:

- Git SSH keys are used by Git commands such as `fetch`, `pull`, and `push`.
- `token_env` is only used for forge HTTP API calls.
- Public repositories can often run `forge sync` without a token.
- Private repositories, stricter Gitea/Forgejo instances, higher GitHub rate
  limits, and forge write operations require a token.
- Tokens are never written into `.pipi-flow/config.toml`; only the environment
  variable name is stored.

Pipi Flow resolves forge credentials in this order:

1. The configured environment variable, such as `GITHUB_TOKEN` or `GITEA_TOKEN`.
2. `.pipi-flow/cache/token.json`.
3. OAuth recovery when the API returns an authentication error.

The token file uses one simple shape:

```json
{
  "provider": "github",
  "access_token": "...",
  "expires_at": "2026-05-14T12:00:00Z",
  "refresh_token": "..."
}
```

When `expires_at` is within 60 seconds, or already expired, and `refresh_token`
is available, Pipi Flow automatically refreshes the token through the configured
OAuth token endpoint before making forge API requests. You can also force a
refresh:

```bash
pipi-flow auth refresh
```

For GitHub, Pipi Flow has built-in OAuth Device Flow endpoints. Set
`PIPI_FLOW_GITHUB_CLIENT_ID` to a GitHub OAuth App client id, then either run
`pipi-flow auth login` directly or let `pipi-flow issue fix <id>` trigger login
when authentication is required:

```bash
export PIPI_FLOW_GITHUB_CLIENT_ID=your-oauth-app-client-id
pipi-flow auth login
pipi-flow issue fix 42
```

For Gitea, Forgejo, or another forge that supports OAuth Device Flow, configure
the endpoints explicitly:

```toml
[forge.auth]
method = "oauth"
token_env = "GITEA_TOKEN"
client_id_env = "PIPI_FLOW_GITEA_CLIENT_ID"
client_secret_env = "PIPI_FLOW_GITEA_CLIENT_SECRET"
device_code_url = "https://git.example.com/login/device/code"
token_url = "https://git.example.com/login/oauth/access_token"
scope = "repo"
api_scheme = "bearer"
```

If the provider does not support Device Flow, seed `.pipi-flow/cache/token.json`
once with an OAuth `refresh_token` and configure `token_url`; future runs will
refresh it automatically. As a fallback, exporting the configured `token_env`
still works.

## Safety Model

- Repair work happens on a dedicated branch.
- `issue fix` refuses to start if user files are dirty outside `.pipi-flow/`,
  unless `--allow-dirty` is passed.
- At least one Git commit is required before creating a repair branch.
- Pipi Flow only pushes in `issue ship`, scheduler scans with `auto_ship`, or
  when the user runs Git push directly.
- `issue merge` is explicit and refuses draft change requests or failing checks unless overridden.
- Scheduler merge is opt-in through `--auto-merge` or `[scheduler].auto_merge`.
- Evidence files are written under `.pipi-flow/runs/` for auditability.

## Protocol Directory

```text
.pipi-flow/
  config.toml
  ROADMAP.md
  state/
    current.json
    forge-capabilities.json
  runs/
    <timestamp>-sync/
      sync.md
    <timestamp>-issues-run/
      scheduler.md
    <timestamp>-issue-42-fix/
      issue.md
      agent.md
      metadata.json
      agent-run.md
      commit.md
      review.md
      pr.md
      merge.md
  cache/
  locks/
  archive/
```

## Forge Sync Evidence

`pipi-flow forge sync` writes:

- `.pipi-flow/state/forge-capabilities.json`
- `.pipi-flow/state/current.json`
- `.pipi-flow/runs/<timestamp>-sync/sync.md`

List endpoints are paginated so sync evidence is not silently limited to the
first page of forge results.

## Development

Run the full local verification suite:

```bash
npm run verify
```

Check the npm package contents before publishing:

```bash
npm pack --dry-run
```

GitHub Actions runs the same verification on pushes to `main` and pull
requests:

- `npm install`
- `npm run verify`
- `npm pack --dry-run`

Validate Claude Code plugin manifests when plugin files change:

```bash
claude plugin validate .
claude plugin validate plugins/pipi-flow
```
