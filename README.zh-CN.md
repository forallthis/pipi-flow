# Pipi Flow

语言：[English](README.md) | 简体中文

仓库地址：[github.com/forallthis/pipi-flow](https://github.com/forallthis/pipi-flow)

Pipi Flow 是一个面向 AI 维护工作流的可用 CLI 和插件封装。它把 forge issue
变成受保护的修复 lane，让 Codex、Claude Code 或自定义本地 agent 通过仓库内
`.pipi-flow/` 状态接力执行。

## 它能做什么

- 从 GitHub 或 Gitea/Forgejo 同步 open issues 和 change requests。
- 为单个 issue 创建专用修复分支。
- 把 issue 内容和 agent 指令写入 `.pipi-flow/runs/`。
- 运行配置好的 Codex、Claude Code 或自定义本地 agent。
- review、commit、push、创建 PR/change request，并显式 merge。
- 单次扫描或本地轮询带标签 issue，用于本地无人值守自动化。

它可以为调度器认领的 issue 自动 ship draft change request，但 merge 仍然需要
显式执行或配置为 opt-in。

## 安装

Pipi Flow 需要 Node.js 18 或更新版本。npm 包发布前，请从源码 checkout 安装：

```bash
npm install --global .
pipi-flow --help
```

在本仓库本地开发时，也可以直接运行：

```bash
node src/cli.js --help
```

## 插件用法

Claude Code 可以把本仓库作为 marketplace plugin 安装：

```text
/plugin marketplace add https://github.com/forallthis/pipi-flow
/plugin install pipi-flow
```

Codex 可以把同一仓库添加为 plugin marketplace：

```bash
codex plugin marketplace add https://github.com/forallthis/pipi-flow
```

首次使用时，wrapper 会自举当前仓库：

```bash
# Claude Code
pipi-flow setup --runtime claude

# Codex
pipi-flow setup --runtime codex
```

这会根据 Git remote 创建或补全 `.pipi-flow/config.toml`，在可行时自动识别
GitHub 和 Gitea/Forgejo 兼容 HTTP remote，报告 forge token 是否可用，并把
所选运行时配成默认修复 agent。

## CLI 快速开始

如果 `origin` 指向 GitHub 或 Gitea/Forgejo 兼容 HTTP remote，setup 可以自动推断 forge 配置：

```bash
pipi-flow setup --runtime codex
pipi-flow forge sync
pipi-flow status
```

Claude Code 场景：

```bash
pipi-flow setup --runtime claude
```

对于无法通过 HTTPS 探测的 Gitea 或 Forgejo SSH remote，只需要传一次 provider：

```bash
pipi-flow setup --runtime codex --provider gitea
```

也可以显式传入仓库坐标：

```bash
pipi-flow setup --runtime codex --provider github --owner org --repo repo
pipi-flow setup --runtime codex --provider gitea --base-url https://git.example.com --owner team --repo service
```

`setup` 是幂等的。它会创建缺失的协议文件、根据 Git remote 补全缺失或占位的
forge 配置、补齐缺失的 agent 配置，并报告 token 可用性；但不会覆盖已有 agent
配置，除非显式传 `--force`。

如果已经配置好 GitHub OAuth，并希望 setup 立即启动 Device Flow：

```bash
pipi-flow setup --runtime codex --login
```

## Issue 修复流程

先同步 forge 证据：

```bash
pipi-flow forge sync
```

为 issue `42` 启动受保护修复 lane：

```bash
pipi-flow issue fix 42
```

这个命令会拉取 issue、检查 Git 工作区、创建类似
`pipi-flow/issue-42-fix-login-bug` 的分支，并写入：

- `.pipi-flow/runs/<run>/issue.md`
- `.pipi-flow/runs/<run>/agent.md`
- `.pipi-flow/runs/<run>/metadata.json`

运行配置好的 agent：

```bash
pipi-flow issue run 42
```

默认情况下，Pipi Flow 不会额外运行 post-agent check。配置好的 agent 应根据
`agent.md` 自行修复并验证；Pipi Flow 负责记录 agent 输出，然后进入 review。

只有在你希望 Pipi Flow 额外加一层验证和重试时，才传 `--check`：

```bash
pipi-flow issue run 42 --check "npm test" --max-attempts 3
```

收集 review 证据：

```bash
pipi-flow issue review 42
```

只提交业务改动，保留 `.pipi-flow/` evidence 为本地文件：

```bash
pipi-flow issue commit 42
```

推送修复分支后，创建 PR/change request：

```bash
git push -u origin HEAD
pipi-flow issue pr 42
```

`issue pr` 会在分支没有 upstream 或 review evidence 不存在时拒绝执行。

如果希望在 `issue run` 后直接走完整自动化路径：

```bash
pipi-flow issue ship 42
```

`issue ship` 会执行 review、提交业务改动、push 分支，并创建 draft change
request。传 `--ready` 可以创建非 draft、可直接 review 的 change request。

合并必须显式执行：

```bash
pipi-flow issue merge 42 --method squash
```

`issue merge` 默认会拒绝 draft change request、业务工作区脏状态、已关闭的
change request，以及未通过的 checks；只有显式传 `--allow-draft` 或
`--ignore-checks` 才会放宽。

可以用 `--dry-run` 预览 ship 或 merge：

```bash
pipi-flow issue ship 42 --dry-run
pipi-flow issue pr 42 --dry-run
pipi-flow issue merge 42 --dry-run
```

dry run 会打印将提交的文件、commit message、push 命令、change request
标题/目标分支、merge method、checks 和分支清理计划，但不会 stage、commit、
push、创建 change request、merge、删除分支，也不会更新 Pipi Flow 状态。

### 调度器

本地无人值守自动化：给 issue 打上 `pipi-flow:fix` 标签，然后执行一次扫描：

```bash
pipi-flow issues run
```

默认行为是扫描 open issues，串行处理一个匹配 issue，运行配置好的 automation
agent，提交业务改动，push 修复分支，并创建 draft change request。它会使用
`.pipi-flow/locks/` 下的本地锁，避免两个 Pipi Flow 进程同时启动同一个 issue。

如果希望本地持续轮询：

```bash
pipi-flow watch --interval 300
```

常用覆盖参数：

```bash
pipi-flow issues run --label ai:fix --limit 3
pipi-flow issues run --no-ship
pipi-flow issues run --auto-merge --method squash --delete-branch
pipi-flow issues run --dry-run
pipi-flow watch --once
```

`auto_merge` 默认关闭。启用后，调度器创建的 change request 会是 ready 状态，
但 `issue merge` 仍然会执行原有安全检查。
调度器 `--dry-run` 只扫描并展示会处理、ship 或 merge 哪些 issue，不会创建
分支、运行 agent、push 或写 evidence。

## 命令概览

| 命令 | 作用 |
| --- | --- |
| `pipi-flow setup` | 自举 `.pipi-flow/config.toml` 和默认 agent 配置。 |
| `pipi-flow init` | 更底层的协议初始化命令。 |
| `pipi-flow auth login` | 启动配置好的 OAuth Device Flow，并缓存 token。 |
| `pipi-flow auth refresh` | 使用 `refresh_token` 强制刷新 `.pipi-flow/cache/token.json`。 |
| `pipi-flow status` | 查看 project、forge、runtime、Git 和下一步状态。 |
| `pipi-flow next` | 输出下一条建议执行的 Pipi Flow 命令。 |
| `pipi-flow forge sync` | 同步 open issues 和 change requests 到 evidence 文件。 |
| `pipi-flow issues run` | 单次扫描带标签 issue，并运行配置好的自动化流程。 |
| `pipi-flow watch` | 在本地按间隔持续扫描带标签 issue。 |
| `pipi-flow issue fix <id>` | 创建修复分支并写入 issue/agent evidence。 |
| `pipi-flow issue run <id>` | 运行配置好的或显式传入的本地 agent 命令。 |
| `pipi-flow issue commit <id>` | 只提交业务改动，保留 `.pipi-flow/` evidence 不入库。 |
| `pipi-flow issue review <id>` | 记录 Git 状态、diff stat 和 diff evidence。 |
| `pipi-flow issue pr <id>` | 分支 push 后创建 draft PR/change request。 |
| `pipi-flow issue ship <id>` | 一条命令完成 review、commit、push、创建 change request。 |
| `pipi-flow issue merge <id>` | 通过安全检查后显式合并已有 change request。 |

`issue pr`、`issue ship`、`issue merge`、`issues run` 和 `watch` 都支持
`--dry-run`，用于预览副作用而不真正执行。

## 配置

`pipi-flow setup` 会写入 `.pipi-flow/config.toml`。典型 GitHub 配置：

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

# 可选 API 认证。这里的 token 只用于私有仓库同步或更高限流等 forge HTTP API 调用。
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

Claude Code 配置示例：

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

`claude` 是人工监督档，适合交互使用。`claude-auto` 是无人值守修复档，
`pipi-flow issue run` 会通过 `[runtime].automation` 默认使用它；它会绕过
Claude Code 权限提示，只应在可信工作区里使用。

自定义 agent：

```bash
pipi-flow setup --agent my-agent --agent-command "my-agent-command {instructions}"
```

可用命令模板变量：

- `{instructions}`：`.pipi-flow/runs/<run>/agent.md` 的绝对路径。
- `{issue}` / `{issueId}`：数字 issue id。
- `{title}`：issue 标题。
- `{branch}`：修复分支。
- `{runDir}`：运行目录的绝对路径。

### 可选 Pipi Flow Check

`check_command` 默认不配置。大多数 coding agent 会自己运行验证；只有当你希望
Pipi Flow 额外运行一层带重试的验证 loop 时，才需要添加：

```toml
[agent]
check_command = "npm test"
```

不写或设为空字符串都会跳过这层额外 check。

### 调度器配置

`issues run` 和 `watch` 会读取 `config.toml` 中的 `[scheduler]`。

- `issue_label`：用于筛选 open issues 的标签。CLI 里可以传 `all`、`*` 或空值来扫描所有 open issues。
- `interval_seconds`：`watch` 的默认轮询间隔。
- `limit`：每次扫描最多处理多少个 issue。除非开启自动 ship，否则建议保持为 `1`。
- `auto_ship`：为 true 时，agent loop 后会自动运行 `issue ship`。
- `ready`：为 false 时，ship 出来的 change request 默认是 draft。
- `auto_merge`：显式 opt-in；为 true 时调度器会继续运行 `issue merge`。
- `merge_method`：可选 `squash`、`merge` 或 `rebase`。

### 认证

Git 认证和 forge API 认证是两回事：

- Git SSH key 用于 `fetch`、`pull`、`push` 等 Git 命令。
- `token_env` 只用于 forge HTTP API 调用。
- 公开仓库通常可以不配置 token 直接运行 `forge sync`。
- 私有仓库、更严格的 Gitea/Forgejo 实例、更高的 GitHub API 限流，以及 forge 写操作需要 token。
- token 不会写入 `.pipi-flow/config.toml`；配置里只保存环境变量名。

Pipi Flow 按下面顺序解析 forge 凭据：

1. 配置好的环境变量，例如 `GITHUB_TOKEN` 或 `GITEA_TOKEN`。
2. `.pipi-flow/cache/token.json`。
3. 当 API 返回认证错误时，尝试 OAuth 恢复。

token 文件使用统一格式：

```json
{
  "provider": "github",
  "access_token": "...",
  "expires_at": "2026-05-14T12:00:00Z",
  "refresh_token": "..."
}
```

当 `expires_at` 距离过期不足 60 秒，或者已经过期，并且存在
`refresh_token` 时，Pipi Flow 会在 forge API 请求前通过配置的 OAuth token
endpoint 自动刷新 token。也可以手动强制刷新：

```bash
pipi-flow auth refresh
```

GitHub 已内置 OAuth Device Flow endpoint。先把
`PIPI_FLOW_GITHUB_CLIENT_ID` 设置为 GitHub OAuth App client id，然后可以直接
运行 `pipi-flow auth login`，也可以让 `pipi-flow issue fix <id>` 在需要认证时
自动触发登录：

```bash
export PIPI_FLOW_GITHUB_CLIENT_ID=your-oauth-app-client-id
pipi-flow auth login
pipi-flow issue fix 42
```

Gitea、Forgejo 或其他支持 OAuth Device Flow 的 forge，需要显式配置 endpoint：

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

如果 provider 不支持 Device Flow，可以先把带 `refresh_token` 的 OAuth token
写入 `.pipi-flow/cache/token.json`，并配置 `token_url`；后续 Pipi Flow 会自动刷新。
作为兜底，导出配置好的 `token_env` 仍然可用。

## 安全模型

- 修复工作发生在专用分支上。
- 如果 `.pipi-flow/` 之外存在用户未提交文件，`issue fix` 默认拒绝启动；可显式传 `--allow-dirty`。
- 创建修复分支前要求仓库至少已有一个 Git commit。
- Pipi Flow 只会在 `issue ship`、调度器 `auto_ship` 或用户直接执行 Git push 时 push。
- `issue merge` 必须显式执行，并且默认拒绝 draft change request 或未通过的 checks。
- 调度器 merge 需要通过 `--auto-merge` 或 `[scheduler].auto_merge` 显式开启。
- evidence 文件写入 `.pipi-flow/runs/`，便于审计和恢复。

## 协议目录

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

## Forge Sync 证据

`pipi-flow forge sync` 会写入：

- `.pipi-flow/state/forge-capabilities.json`
- `.pipi-flow/state/current.json`
- `.pipi-flow/runs/<timestamp>-sync/sync.md`

列表接口会分页读取，因此 sync evidence 不会被静默限制在 forge 结果第一页。

## 开发

运行完整本地验证：

```bash
npm run verify
```

发布前检查 npm 包内容：

```bash
npm pack --dry-run
```

GitHub Actions 会在 push 到 `main` 和 pull request 时运行同样的验证：

- `npm install`
- `npm run verify`
- `npm pack --dry-run`

修改插件文件后，验证 Claude Code plugin manifest：

```bash
claude plugin validate .
claude plugin validate plugins/pipi-flow
```
