# Pipi Flow Architecture

Pipi Flow separates workflow state from both the AI runtime and the forge
platform.

```text
Pipi Flow
├─ .pipi-flow protocol
├─ workflow core
├─ forge adapters
│  ├─ GitHub
│  └─ Gitea / Forgejo
├─ runtime adapters
│  ├─ Codex interactive
│  ├─ Claude Code interactive
│  ├─ Codex automation
│  └─ Claude Code batch
├─ scheduler
│  ├─ labeled issue scan
│  ├─ local watch loop
│  └─ issue locks
└─ Git safety layer
```

## Borrowed Ideas

From Claude-Workflow:

- `setup` bootstraps project-local guidance and durable state for runtime
  wrappers, while `init` remains the lower-level initializer.
- `next` should become a thin router.
- Phase artifacts make interrupted work resumable.
- Compliance and failure ledgers keep AI work auditable.

From NightlyAutoFlow:

- Nightly lanes are separate: sync, scan, fix, review, docs, closure.
- Automation-owned worktrees are preferred.
- Human-owned and unclear work is reported, not modified.
- Every action needs evidence.

## Current Boundary

The current release implements the protocol, a usable CLI entrypoint, Git remote
inference, forge sync, guarded issue repair lanes, agent execution, review
evidence, business-only commits, push/PR shipping, explicit merge, single-scan
scheduling, and a local watch loop. Scheduler push happens only through
`auto_ship`, and scheduler merge is opt-in through `auto_merge`; destructive Git
operations remain out of scope.
