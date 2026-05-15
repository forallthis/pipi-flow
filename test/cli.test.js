import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cliPath = path.join(repoRoot, "src", "cli.js");
const execFileAsync = promisify(execFile);

test("CLI init and forge sync write protocol state and evidence", async () => {
  const { baseUrl, close } = await createJsonServer({
    "/repos/octo/repo": {
      name: "repo",
      full_name: "octo/repo",
      default_branch: "main",
      html_url: "https://github.example/octo/repo"
    },
    "/repos/octo/repo/issues?state=open&per_page=100&page=1": [
      {
        number: 10,
        title: "Document the sync lane",
        state: "open",
        labels: [{ name: "docs" }],
        html_url: "https://github.example/octo/repo/issues/10",
        updated_at: "2026-05-13T00:00:00Z"
      }
    ],
    "/repos/octo/repo/pulls?state=open&per_page=100&page=1": [
      {
        number: 11,
        title: "Add adapter coverage",
        state: "open",
        head: { ref: "coverage" },
        base: { ref: "main" },
        html_url: "https://github.example/octo/repo/pull/11",
        updated_at: "2026-05-13T00:00:00Z"
      }
    ]
  });
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));

  try {
    execFileSync("git", ["init"], { cwd, stdio: "ignore" });
    const initOutput = await runCli(
      [
        "init",
        "--provider",
        "github",
        "--base-url",
        baseUrl,
        "--owner",
        "octo",
        "--repo",
        "repo",
        "--token-env",
        "NO_TOKEN"
      ],
      cwd
    );
    assert.match(initOutput, /Initialized \.pipi-flow protocol files\./);

    const syncOutput = await runCli(["forge", "sync"], cwd);
    assert.match(syncOutput, /Forge synced: octo\/repo/);
    assert.match(syncOutput, /Open issues: 1/);
    assert.match(syncOutput, /Open change requests: 1/);

    const current = readJson(path.join(cwd, ".pipi-flow", "state", "current.json"));
    assert.equal(current.status, "forge-synced");
    assert.equal(current.currentPhase, "sync");
    assert.equal(current.nextCommand, "pipi-flow status");

    const capabilities = readJson(path.join(cwd, ".pipi-flow", "state", "forge-capabilities.json"));
    assert.equal(capabilities.issues, true);
    assert.equal(capabilities.changeRequests, true);
    assert.equal(capabilities.draftChangeRequests, true);

    const report = fs.readFileSync(
      path.join(cwd, ".pipi-flow", "runs", current.currentRun, "sync.md"),
      "utf8"
    );
    assert.match(report, /# Forge Sync/);
    assert.match(report, /Document the sync lane/);
    assert.match(report, /Add adapter coverage/);

    const nextOutput = await runCli(["next"], cwd);
    assert.match(nextOutput, /Status: forge-synced/);
    assert.match(nextOutput, /Next command: pipi-flow status/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

test("CLI rejects unknown init options", () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));
  try {
    const result = runCliFailure(
      ["init", "--provider", "github", "--owner", "octo", "--repo", "repo", "--unknown", "value"],
      cwd
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unknown option: --unknown/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("CLI rejects missing option values", () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));
  try {
    const result = runCliFailure(["init", "--provider", "github", "--owner"], cwd);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Missing value for option: --owner/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("CLI setup explains how to configure repositories without inferable remotes", () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));
  try {
    execFileSync("git", ["init"], { cwd, stdio: "ignore" });
    const result = runCliFailure(["setup", "--runtime", "codex"], cwd);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Could not create \.pipi-flow\/config\.toml automatically/);
    assert.match(result.stderr, /--provider, --owner, and --repo/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("CLI init infers GitHub configuration from origin remote", () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));
  try {
    execFileSync("git", ["init"], { cwd, stdio: "ignore" });
    execFileSync("git", ["remote", "add", "origin", "git@github.com:octo/repo.git"], {
      cwd,
      stdio: "ignore"
    });

    const output = execFileSync(process.execPath, [cliPath, "init"], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, NO_TOKEN: "" }
    });
    assert.match(output, /Initialized \.pipi-flow protocol files\./);

    const config = fs.readFileSync(path.join(cwd, ".pipi-flow", "config.toml"), "utf8");
    assert.match(config, /provider = "github"/);
    assert.match(config, /base_url = "https:\/\/github.com"/);
    assert.match(config, /owner = "octo"/);
    assert.match(config, /repo = "repo"/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("CLI setup infers forge config and writes a default agent without check command", () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));
  try {
    execFileSync("git", ["init"], { cwd, stdio: "ignore" });
    execFileSync("git", ["remote", "add", "origin", "git@github.com:octo/repo.git"], {
      cwd,
      stdio: "ignore"
    });

    const output = execFileSync(process.execPath, [cliPath, "setup", "--runtime", "codex"], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, NO_TOKEN: "" }
    });
    assert.match(output, /Created \.pipi-flow\/config\.toml/);
    assert.match(output, /Pipi Flow setup complete/);
    assert.match(output, /Default agent: codex/);
    assert.match(output, /Pipi Flow check: skipped/);

    const config = fs.readFileSync(path.join(cwd, ".pipi-flow", "config.toml"), "utf8");
    assert.match(config, /provider = "github"/);
    assert.match(config, /owner = "octo"/);
    assert.match(config, /repo = "repo"/);
    assert.match(config, /interactive = "codex"/);
    assert.match(config, /automation = "codex"/);
    assert.match(config, /\[agent\]/);
    assert.match(config, /default = "codex"/);
    assert.match(config, /\[agent\.commands\]/);
    assert.match(config, /codex = ".*Pipi Flow issue repair instructions/);
    assert.doesNotMatch(config, /check_command/);

    const current = readJson(path.join(cwd, ".pipi-flow", "state", "current.json"));
    assert.equal(current.nextCommand, "pipi-flow forge sync");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("CLI setup writes selected runtime into new config", () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));
  try {
    execFileSync("git", ["init"], { cwd, stdio: "ignore" });
    execFileSync("git", ["remote", "add", "origin", "git@github.com:octo/repo.git"], {
      cwd,
      stdio: "ignore"
    });

    execFileSync(process.execPath, [cliPath, "setup", "--runtime", "claude"], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, NO_TOKEN: "" }
    });

    const config = fs.readFileSync(path.join(cwd, ".pipi-flow", "config.toml"), "utf8");
    assert.match(config, /interactive = "claude"/);
    assert.match(config, /automation = "claude-auto"/);
    assert.match(config, /default = "claude-auto"/);
    assert.match(config, /claude = ".*--permission-mode acceptEdits/);
    assert.match(config, /claude-auto = ".*--dangerously-skip-permissions/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("CLI setup completes placeholder forge config from Git remote", async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));
  try {
    execFileSync("git", ["init"], { cwd, stdio: "ignore" });
    execFileSync("git", ["remote", "add", "origin", "git@github.com:octo/repo.git"], {
      cwd,
      stdio: "ignore"
    });
    fs.mkdirSync(path.join(cwd, ".pipi-flow"), { recursive: true });
    fs.writeFileSync(
      path.join(cwd, ".pipi-flow", "config.toml"),
      `[project]
name = "placeholder"

[git]
remote = "origin"
default_branch = "main"

[forge]
provider = "github"
base_url = "https://github.com"
owner = "OWNER"
repo = "REPO"
`,
      "utf8"
    );

    const output = await runCli(["setup", "--runtime", "codex"], cwd);
    assert.match(output, /Completed forge config from Git remote metadata/);
    assert.match(output, /Forge: github octo\/repo/);

    const config = fs.readFileSync(path.join(cwd, ".pipi-flow", "config.toml"), "utf8");
    assert.match(config, /owner = "octo"/);
    assert.match(config, /repo = "repo"/);
    assert.match(config, /automation = "codex"/);
    assert.match(config, /default = "codex"/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("CLI init infers Gitea configuration when provider is supplied", () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));
  try {
    execFileSync("git", ["init"], { cwd, stdio: "ignore" });
    execFileSync("git", ["remote", "add", "origin", "git@git.example.com:team/service.git"], {
      cwd,
      stdio: "ignore"
    });

    const output = execFileSync(process.execPath, [cliPath, "init", "--provider", "gitea"], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, NO_TOKEN: "" }
    });
    assert.match(output, /Initialized \.pipi-flow protocol files\./);

    const config = fs.readFileSync(path.join(cwd, ".pipi-flow", "config.toml"), "utf8");
    assert.match(config, /provider = "gitea"/);
    assert.match(config, /base_url = "https:\/\/git.example.com"/);
    assert.match(config, /owner = "team"/);
    assert.match(config, /repo = "service"/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("CLI setup auto-detects Gitea-compatible HTTP remotes", async () => {
  const { baseUrl, close } = await createJsonServer({
    "/api/v1/version": {
      version: "1.22.0"
    }
  });
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));

  try {
    execFileSync("git", ["init"], { cwd, stdio: "ignore" });
    execFileSync("git", ["remote", "add", "origin", `${baseUrl}/team/service.git`], {
      cwd,
      stdio: "ignore"
    });

    const output = await runCli(["setup", "--runtime", "claude"], cwd);
    assert.match(output, /Created \.pipi-flow\/config\.toml/);
    assert.match(output, /Forge: gitea team\/service/);
    assert.match(output, /Forge auth: GITEA_TOKEN/);
    assert.match(output, /Automation agent: claude-auto/);

    const config = fs.readFileSync(path.join(cwd, ".pipi-flow", "config.toml"), "utf8");
    assert.match(config, /provider = "gitea"/);
    assert.match(config, new RegExp(`base_url = "${baseUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
    assert.match(config, /owner = "team"/);
    assert.match(config, /repo = "service"/);
    assert.match(config, /default_branch = "master"|default_branch = "main"/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

test("CLI init asks for provider when remote host is not recognizable", () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));
  try {
    execFileSync("git", ["init"], { cwd, stdio: "ignore" });
    execFileSync("git", ["remote", "add", "origin", "git@git.example.com:team/service.git"], {
      cwd,
      stdio: "ignore"
    });

    const result = runCliFailure(["init"], cwd);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Could not infer forge provider/);
    assert.match(result.stderr, /--provider gitea/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("CLI issue fix prepares branch, evidence, and next command", async () => {
  const { baseUrl, close } = await createJsonServer(issueRoutes());
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));

  try {
    initGitRepo(cwd);
    await runCli(
      ["init", "--provider", "github", "--base-url", baseUrl, "--owner", "octo", "--repo", "repo"],
      cwd
    );
    commitAll(cwd, "Initialize Pipi Flow");

    const output = await runCli(["issue", "fix", "42"], cwd);
    assert.match(output, /Issue fix lane prepared: #42 Fix login bug/);
    assert.match(output, /Branch: pipi-flow\/issue-42-fix-login-bug/);
    assert.match(output, /Next: pipi-flow issue review 42/);

    const branch = execFileSync("git", ["branch", "--show-current"], {
      cwd,
      encoding: "utf8"
    }).trim();
    assert.equal(branch, "pipi-flow/issue-42-fix-login-bug");

    const current = readJson(path.join(cwd, ".pipi-flow", "state", "current.json"));
    assert.equal(current.status, "issue-fix-ready");
    assert.equal(current.currentPhase, "fix");
    assert.equal(current.activeIssue, 42);
    assert.equal(current.branch, "pipi-flow/issue-42-fix-login-bug");
    assert.equal(current.nextCommand, "pipi-flow issue review 42");

    const runDir = path.join(cwd, ".pipi-flow", "runs", current.currentRun);
    const issueReport = fs.readFileSync(path.join(runDir, "issue.md"), "utf8");
    const instructions = fs.readFileSync(path.join(runDir, "agent.md"), "utf8");
    assert.match(issueReport, /Fix login bug/);
    assert.match(issueReport, /Users cannot sign in with valid passwords/);
    assert.match(instructions, /Pipi Flow Issue Fix Agent/);
    assert.match(instructions, /pipi-flow issue review 42/);

    const nextOutput = await runCli(["next"], cwd);
    assert.match(nextOutput, /Status: issue-fix-ready/);
    assert.match(nextOutput, /Next command: pipi-flow issue review 42/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

test("CLI issue fix runs GitHub Device Flow when repository access requires authentication", async () => {
  const requests = [];
  const { baseUrl, close } = await createJsonServer(githubDeviceFlowRoutes({ requests }));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));

  try {
    initGitRepo(cwd);
    await runCli(
      [
        "init",
        "--provider",
        "github",
        "--base-url",
        baseUrl,
        "--owner",
        "octo",
        "--repo",
        "repo",
        "--token-env",
        "NO_TOKEN"
      ],
      cwd
    );
    commitAll(cwd, "Initialize Pipi Flow");

    const output = await runCli(["issue", "fix", "42"], cwd, {
      PIPI_FLOW_GITHUB_CLIENT_ID: "client-1"
    });
    assert.match(output, /GitHub authentication required/);
    assert.match(output, /Code: TEST-CODE/);
    assert.match(output, /GitHub token saved/);
    assert.match(output, /Issue fix lane prepared: #42 Fix login bug/);

    const deviceRequest = requests.find((request) => request.url === "/login/device/code");
    assert.deepEqual(deviceRequest.body, {
      client_id: "client-1",
      scope: "repo"
    });

    const repoRequests = requests.filter((request) => request.url === "/repos/octo/repo");
    assert.equal(repoRequests[0].headers.authorization, undefined);
    assert.equal(repoRequests.at(-1).headers.authorization, "Bearer gh-device-token");

    const issueRequest = requests.find((request) => request.url === "/repos/octo/repo/issues/42");
    assert.equal(issueRequest.headers.authorization, "Bearer gh-device-token");

    const token = readJson(path.join(cwd, ".pipi-flow", "cache", "token.json"));
    assert.deepEqual(token, {
      provider: "github",
      access_token: "gh-device-token",
      expires_at: null,
      refresh_token: null
    });
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

test("CLI issue fix runs configured OAuth Device Flow for Gitea-compatible providers", async () => {
  const requests = [];
  const { baseUrl, close } = await createJsonServer(giteaDeviceFlowRoutes({ requests }));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));

  try {
    initGitRepo(cwd);
    await runCli(
      [
        "init",
        "--provider",
        "gitea",
        "--base-url",
        baseUrl,
        "--owner",
        "team",
        "--repo",
        "service",
        "--token-env",
        "NO_TOKEN",
        "--auth-method",
        "oauth",
        "--device-code-url",
        `${baseUrl}/login/device/code`,
        "--token-url",
        `${baseUrl}/login/oauth/access_token`,
        "--scope",
        "repo"
      ],
      cwd
    );
    commitAll(cwd, "Initialize Pipi Flow");

    const output = await runCli(["issue", "fix", "42"], cwd, {
      PIPI_FLOW_GITEA_CLIENT_ID: "gitea-client"
    });
    assert.match(output, /Gitea authentication required/);
    assert.match(output, /Code: GITEA-CODE/);
    assert.match(output, /Gitea token saved/);
    assert.match(output, /Issue fix lane prepared: #42 Fix service bug/);

    const repoRequests = requests.filter((request) => request.url === "/api/v1/repos/team/service");
    assert.equal(repoRequests[0].headers.authorization, undefined);
    assert.equal(repoRequests.at(-1).headers.authorization, "Bearer gitea-device-token");

    const token = readJson(path.join(cwd, ".pipi-flow", "cache", "token.json"));
    assert.deepEqual(token, {
      provider: "gitea",
      access_token: "gitea-device-token",
      expires_at: "2999-01-01T00:00:00.000Z",
      refresh_token: "gitea-refresh-token"
    });
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

test("CLI auth refresh updates token.json using refresh_token", async () => {
  const requests = [];
  const { baseUrl, close } = await createJsonServer({
    "/login/oauth/access_token": (requestBody) => {
      requests.push(requestBody);
      return {
        access_token: "gh-refreshed-token",
        expires_in: 3600,
        refresh_token: "gh-refresh-2"
      };
    }
  });
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));

  try {
    initGitRepo(cwd);
    await runCli(
      [
        "init",
        "--provider",
        "github",
        "--base-url",
        baseUrl,
        "--owner",
        "octo",
        "--repo",
        "repo",
        "--token-env",
        "NO_TOKEN"
      ],
      cwd
    );
    fs.mkdirSync(path.join(cwd, ".pipi-flow", "cache"), { recursive: true });
    fs.writeFileSync(
      path.join(cwd, ".pipi-flow", "cache", "token.json"),
      `${JSON.stringify(
        {
          provider: "github",
          access_token: "old-token",
          expires_at: "2000-01-01T00:00:00Z",
          refresh_token: "gh-refresh-1"
        },
        null,
        2
      )}\n`,
      "utf8"
    );

    const output = await runCli(["auth", "refresh"], cwd, {
      PIPI_FLOW_GITHUB_CLIENT_ID: "client-1"
    });
    assert.match(output, /GitHub token refreshed/);
    assert.match(output, /Authentication refreshed/);
    assert.deepEqual(requests[0], {
      grant_type: "refresh_token",
      refresh_token: "gh-refresh-1",
      client_id: "client-1"
    });

    const token = readJson(path.join(cwd, ".pipi-flow", "cache", "token.json"));
    assert.equal(token.access_token, "gh-refreshed-token");
    assert.equal(token.refresh_token, "gh-refresh-2");
    assert.ok(Date.parse(token.expires_at) > Date.now());
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

test("CLI issue fix asks for manual token refresh on Gitea authentication failures", async () => {
  const { baseUrl, close } = await createJsonServer({
    "/api/v1/repos/team/service": {
      statusCode: 401,
      body: { message: "Unauthorized" }
    }
  });
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));

  try {
    initGitRepo(cwd);
    await runCli(
      ["init", "--provider", "gitea", "--base-url", baseUrl, "--owner", "team", "--repo", "service"],
      cwd
    );
    commitAll(cwd, "Initialize Pipi Flow");

    const result = await runCliFailureAsync(["issue", "fix", "42"], cwd);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /gitea authentication is required/);
    assert.match(result.stderr, /GITEA_TOKEN/);
    assert.match(result.stderr, /device_code_url/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

test("CLI issue fix rejects dirty user files by default", async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));
  try {
    initGitRepo(cwd);
    await runCli(["init", "--provider", "github", "--owner", "octo", "--repo", "repo"], cwd);
    commitAll(cwd, "Initialize Pipi Flow");
    fs.writeFileSync(path.join(cwd, "dirty.txt"), "work in progress\n", "utf8");

    const result = runCliFailure(["issue", "fix", "42"], cwd);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Refusing to start fix lane with a dirty worktree/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("CLI issue review writes diff evidence", async () => {
  const { baseUrl, close } = await createJsonServer(issueRoutes());
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));

  try {
    initGitRepo(cwd);
    await runCli(
      ["init", "--provider", "github", "--base-url", baseUrl, "--owner", "octo", "--repo", "repo"],
      cwd
    );
    commitAll(cwd, "Initialize Pipi Flow");
    await runCli(["issue", "fix", "42"], cwd);

    fs.writeFileSync(path.join(cwd, "README.md"), "# Fixed\n", "utf8");
    const output = await runCli(["issue", "review", "42"], cwd);
    assert.match(output, /Issue review evidence written:/);

    const current = readJson(path.join(cwd, ".pipi-flow", "state", "current.json"));
    assert.equal(current.status, "issue-review-ready");
    assert.equal(current.currentPhase, "review");
    assert.equal(current.nextCommand, "pipi-flow issue pr 42");

    const review = fs.readFileSync(
      path.join(cwd, ".pipi-flow", "runs", current.currentRun, "review.md"),
      "utf8"
    );
    assert.match(review, /# Issue Review/);
    assert.match(review, /README.md/);
    assert.match(review, /# Fixed/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

test("CLI issue run executes an agent command and validation check", async () => {
  const { baseUrl, close } = await createJsonServer(issueRoutes());
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));

  try {
    initGitRepo(cwd);
    await runCli(
      ["init", "--provider", "github", "--base-url", baseUrl, "--owner", "octo", "--repo", "repo"],
      cwd
    );
    commitAll(cwd, "Initialize Pipi Flow");
    await runCli(["issue", "fix", "42"], cwd);

    const agentScript = path.join(cwd, "agent.js");
    const checkScript = path.join(cwd, "check.js");
    fs.writeFileSync(
      agentScript,
      "const fs = require('fs'); fs.writeFileSync('agent-done.txt', process.env.PIPI_FLOW_AGENT_ATTEMPT + '\\n');\n",
      "utf8"
    );
    fs.writeFileSync(
      checkScript,
      "const fs = require('fs'); if (!fs.existsSync('agent-done.txt')) process.exit(1);\n",
      "utf8"
    );

    const output = await runCli(
      [
        "issue",
        "run",
        "42",
        "--command",
        `${shellQuote(process.execPath)} ${shellQuote(agentScript)}`,
        "--check",
        `${shellQuote(process.execPath)} ${shellQuote(checkScript)}`,
        "--max-attempts",
        "2"
      ],
      cwd
    );
    assert.match(output, /Agent loop passed after 1 attempt\(s\)/);

    const current = readJson(path.join(cwd, ".pipi-flow", "state", "current.json"));
    assert.equal(current.status, "issue-run-passed");
    assert.equal(current.currentPhase, "run");
    assert.equal(current.nextCommand, "pipi-flow issue review 42");

    const runDir = path.join(cwd, ".pipi-flow", "runs", current.currentRun);
    const report = fs.readFileSync(path.join(runDir, "agent-run.md"), "utf8");
    assert.match(report, /# Agent Run/);
    assert.match(report, /Status: passed/);
    assert.ok(fs.existsSync(path.join(runDir, "agent-attempt-1.txt")));
    assert.ok(fs.existsSync(path.join(runDir, "check-attempt-1.txt")));
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

test("CLI issue run retries failed validation checks and records failure evidence", async () => {
  const { baseUrl, close } = await createJsonServer(issueRoutes());
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));

  try {
    initGitRepo(cwd);
    await runCli(
      ["init", "--provider", "github", "--base-url", baseUrl, "--owner", "octo", "--repo", "repo"],
      cwd
    );
    commitAll(cwd, "Initialize Pipi Flow");
    await runCli(["issue", "fix", "42"], cwd);

    const agentScript = path.join(cwd, "agent.js");
    const checkScript = path.join(cwd, "check.js");
    fs.writeFileSync(
      agentScript,
      "const fs = require('fs'); fs.appendFileSync('attempts.txt', `${process.env.PIPI_FLOW_AGENT_ATTEMPT}:${process.env.PIPI_FLOW_LAST_CHECK_OUTPUT}\\n`);\n",
      "utf8"
    );
    fs.writeFileSync(checkScript, "console.error('still failing'); process.exit(1);\n", "utf8");

    const result = runCliFailure(
      [
        "issue",
        "run",
        "42",
        "--command",
        `${shellQuote(process.execPath)} ${shellQuote(agentScript)}`,
        "--check",
        `${shellQuote(process.execPath)} ${shellQuote(checkScript)}`,
        "--max-attempts",
        "2"
      ],
      cwd
    );
    assert.equal(result.status, 1);
    assert.match(result.stdout, /Agent loop failed after 2 attempt\(s\)/);
    assert.match(result.stderr, /Agent loop failed after 2 attempt\(s\)/);

    const current = readJson(path.join(cwd, ".pipi-flow", "state", "current.json"));
    assert.equal(current.status, "issue-run-failed");
    assert.equal(current.currentPhase, "run");

    const runDir = path.join(cwd, ".pipi-flow", "runs", current.currentRun);
    const report = fs.readFileSync(path.join(runDir, "agent-run.md"), "utf8");
    assert.match(report, /Status: failed/);
    assert.ok(fs.existsSync(path.join(runDir, "agent-attempt-2.txt")));
    assert.ok(fs.existsSync(path.join(runDir, "check-attempt-2.txt")));
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

test("CLI issue run skips Pipi Flow check when no check command is configured", async () => {
  const { baseUrl, close } = await createJsonServer(issueRoutes());
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));

  try {
    initGitRepo(cwd);
    await runCli(
      ["init", "--provider", "github", "--base-url", baseUrl, "--owner", "octo", "--repo", "repo"],
      cwd
    );
    commitAll(cwd, "Initialize Pipi Flow");
    await runCli(["issue", "fix", "42"], cwd);

    const agentScript = path.join(cwd, "default-agent.js");
    fs.writeFileSync(
      agentScript,
      "const fs = require('fs'); fs.writeFileSync('default-agent.txt', process.env.PIPI_FLOW_AGENT_INSTRUCTIONS + '\\n');\n",
      "utf8"
    );
    fs.appendFileSync(
      path.join(cwd, ".pipi-flow", "config.toml"),
      `
[agent]
default = "local"
check_command = ""

[agent.commands]
local = "${tomlEscape(`${shellQuote(toCommandPath(process.execPath))} ${shellQuote(toCommandPath(agentScript))}`)}"
`,
      "utf8"
    );

    const output = await runCli(["issue", "run", "42"], cwd);
    assert.match(output, /Agent loop completed after 1 attempt\(s\)/);
    assert.match(output, /Pipi Flow check skipped/);

    const current = readJson(path.join(cwd, ".pipi-flow", "state", "current.json"));
    assert.equal(current.status, "issue-run-executed");
    const runDir = path.join(cwd, ".pipi-flow", "runs", current.currentRun);
    const report = fs.readFileSync(path.join(runDir, "agent-run.md"), "utf8");
    assert.match(report, /Status: executed/);
    assert.match(report, /none/);
    assert.ok(fs.existsSync(path.join(runDir, "agent-attempt-1.txt")));
    assert.equal(fs.existsSync(path.join(runDir, "check-attempt-1.txt")), false);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

test("CLI issue run uses configured default agent and check command", async () => {
  const { baseUrl, close } = await createJsonServer(issueRoutes());
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));

  try {
    initGitRepo(cwd);
    await runCli(
      ["init", "--provider", "github", "--base-url", baseUrl, "--owner", "octo", "--repo", "repo"],
      cwd
    );
    commitAll(cwd, "Initialize Pipi Flow");
    await runCli(["issue", "fix", "42"], cwd);

    const agentScript = path.join(cwd, "default-agent.js");
    const checkScript = path.join(cwd, "default-check.js");
    fs.writeFileSync(
      agentScript,
      "const fs = require('fs'); fs.writeFileSync('default-agent.txt', process.env.PIPI_FLOW_AGENT_INSTRUCTIONS + '\\n');\n",
      "utf8"
    );
    fs.writeFileSync(
      checkScript,
      "const fs = require('fs'); if (!fs.existsSync('default-agent.txt')) process.exit(1);\n",
      "utf8"
    );
    fs.appendFileSync(
      path.join(cwd, ".pipi-flow", "config.toml"),
      `
[agent]
default = "local"
check_command = "${tomlEscape(`${shellQuote(toCommandPath(process.execPath))} ${shellQuote(toCommandPath(checkScript))}`)}"

[agent.commands]
local = "${tomlEscape(`${shellQuote(toCommandPath(process.execPath))} ${shellQuote(toCommandPath(agentScript))}`)}"
`,
      "utf8"
    );

    const output = await runCli(["issue", "run", "42"], cwd);
    assert.match(output, /Agent loop passed after 1 attempt\(s\)/);

    const current = readJson(path.join(cwd, ".pipi-flow", "state", "current.json"));
    assert.equal(current.status, "issue-run-passed");
    const runDir = path.join(cwd, ".pipi-flow", "runs", current.currentRun);
    const report = fs.readFileSync(path.join(runDir, "agent-run.md"), "utf8");
    assert.match(report, /default-agent\.js/);
    assert.match(report, /default-check\.js/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

test("CLI issue run prefers runtime automation agent over default agent", async () => {
  const { baseUrl, close } = await createJsonServer(issueRoutes());
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));

  try {
    initGitRepo(cwd);
    await runCli(
      ["init", "--provider", "github", "--base-url", baseUrl, "--owner", "octo", "--repo", "repo"],
      cwd
    );
    commitAll(cwd, "Initialize Pipi Flow");
    await runCli(["issue", "fix", "42"], cwd);

    const supervisedScript = path.join(cwd, "supervised-agent.js");
    const automationScript = path.join(cwd, "automation-agent.js");
    fs.writeFileSync(
      supervisedScript,
      "const fs = require('fs'); fs.writeFileSync('selected-agent.txt', 'supervised\\n');\n",
      "utf8"
    );
    fs.writeFileSync(
      automationScript,
      "const fs = require('fs'); fs.writeFileSync('selected-agent.txt', 'automation\\n');\n",
      "utf8"
    );
    fs.appendFileSync(
      path.join(cwd, ".pipi-flow", "config.toml"),
      `
[runtime]
automation = "local-auto"

[agent]
default = "local"

[agent.commands]
local = "${tomlEscape(`${shellQuote(toCommandPath(process.execPath))} ${shellQuote(toCommandPath(supervisedScript))}`)}"
local-auto = "${tomlEscape(`${shellQuote(toCommandPath(process.execPath))} ${shellQuote(toCommandPath(automationScript))}`)}"
`,
      "utf8"
    );

    const output = await runCli(["issue", "run", "42"], cwd);
    assert.match(output, /Agent loop completed after 1 attempt\(s\)/);
    assert.equal(fs.readFileSync(path.join(cwd, "selected-agent.txt"), "utf8"), "automation\n");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

test("CLI issue commit commits business changes and ignores protocol evidence", async () => {
  const { baseUrl, close } = await createJsonServer(issueRoutes());
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));

  try {
    initGitRepo(cwd);
    await runCli(
      ["init", "--provider", "github", "--base-url", baseUrl, "--owner", "octo", "--repo", "repo"],
      cwd
    );
    commitAll(cwd, "Initialize Pipi Flow");
    await runCli(["issue", "fix", "42"], cwd);
    fs.writeFileSync(path.join(cwd, "fix.txt"), "fixed\n", "utf8");
    fs.writeFileSync(path.join(cwd, ".pipi-flow", "cache", "scratch.txt"), "ignore me\n", "utf8");

    const output = await runCli(["issue", "commit", "42", "--message", "fix: test issue 42"], cwd);
    assert.match(output, /Committed issue #42/);
    assert.match(output, /Message: fix: test issue 42/);

    const committedFiles = execFileSync("git", ["show", "--name-only", "--pretty=", "HEAD"], {
      cwd,
      encoding: "utf8"
    })
      .split(/\r?\n/)
      .filter(Boolean);
    assert.deepEqual(committedFiles, ["fix.txt"]);

    const status = execFileSync("git", ["status", "--short"], { cwd, encoding: "utf8" });
    assert.match(status, /\?\? \.pipi-flow\//);

    const current = readJson(path.join(cwd, ".pipi-flow", "state", "current.json"));
    assert.equal(current.status, "issue-committed");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

test("CLI issue ship reviews, commits, pushes, and creates a ready change request", async () => {
  const requests = [];
  const { baseUrl, close } = await createJsonServer(issueRoutes({ requests }));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-remote-"));

  try {
    execFileSync("git", ["init", "--bare"], { cwd: remote, stdio: "ignore" });
    initGitRepo(cwd);
    execFileSync("git", ["remote", "add", "origin", remote], { cwd, stdio: "ignore" });
    execFileSync("git", ["push", "-u", "origin", "HEAD:main"], { cwd, stdio: "ignore" });

    await runCli(
      ["init", "--provider", "github", "--base-url", baseUrl, "--owner", "octo", "--repo", "repo"],
      cwd
    );
    commitAll(cwd, "Initialize Pipi Flow");
    await runCli(["issue", "fix", "42"], cwd);
    fs.writeFileSync(path.join(cwd, "README.md"), "# Shipped\n", "utf8");

    const output = await runCli(["issue", "ship", "42", "--message", "fix: ship issue 42", "--ready"], cwd);
    assert.match(output, /Pushed branch: pipi-flow\/issue-42-fix-login-bug/);
    assert.match(output, /Change request created: #7 Fix #42: Fix login bug/);
    assert.match(output, /Shipped issue #42/);

    const createRequest = requests.find(
      (request) => request.method === "POST" && request.url === "/repos/octo/repo/pulls"
    );
    assert.equal(createRequest.body.draft, false);

    const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], {
      cwd,
      encoding: "utf8"
    }).trim();
    assert.equal(branch, "origin/pipi-flow/issue-42-fix-login-bug");

    const current = readJson(path.join(cwd, ".pipi-flow", "state", "current.json"));
    assert.equal(current.status, "issue-shipped");
    assert.equal(current.changeRequest, 7);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(remote, { recursive: true, force: true });
    await close();
  }
});

test("CLI issue ship dry-run previews without committing, pushing, or creating a change request", async () => {
  const requests = [];
  const { baseUrl, close } = await createJsonServer(issueRoutes({ requests }));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));

  try {
    initGitRepo(cwd);
    await runCli(
      ["init", "--provider", "github", "--base-url", baseUrl, "--owner", "octo", "--repo", "repo"],
      cwd
    );
    commitAll(cwd, "Initialize Pipi Flow");
    await runCli(["issue", "fix", "42"], cwd);
    const headBefore = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
    fs.writeFileSync(path.join(cwd, "README.md"), "# Dry Run\n", "utf8");

    const output = await runCli(
      ["issue", "ship", "42", "--dry-run", "--message", "fix: dry run issue 42", "--ready"],
      cwd
    );
    assert.match(output, /Dry run: issue ship preview for #42/);
    assert.match(output, /Would write review evidence: yes/);
    assert.match(output, /Would commit: yes/);
    assert.match(output, /Commit message: fix: dry run issue 42/);
    assert.match(output, /- README.md/);
    assert.match(output, /Would push: git push -u origin HEAD/);
    assert.match(output, /Would create change request: ready/);
    assert.match(output, /No changes made/);

    const createRequest = requests.find(
      (request) => request.method === "POST" && request.url === "/repos/octo/repo/pulls"
    );
    assert.equal(createRequest, undefined);
    const headAfter = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
    assert.equal(headAfter, headBefore);
    assert.match(execFileSync("git", ["status", "--short"], { cwd, encoding: "utf8" }), /README.md/);

    const current = readJson(path.join(cwd, ".pipi-flow", "state", "current.json"));
    assert.equal(current.status, "issue-fix-ready");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

test("CLI issue pr rejects fix branches without upstream", async () => {
  const { baseUrl, close } = await createJsonServer(issueRoutes());
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));

  try {
    initGitRepo(cwd);
    await runCli(
      ["init", "--provider", "github", "--base-url", baseUrl, "--owner", "octo", "--repo", "repo"],
      cwd
    );
    commitAll(cwd, "Initialize Pipi Flow");
    await runCli(["issue", "fix", "42"], cwd);
    await runCli(["issue", "review", "42"], cwd);

    const result = runCliFailure(["issue", "pr", "42"], cwd);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /has no upstream/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

test("CLI issue pr creates a draft change request and writes evidence", async () => {
  const requests = [];
  const { baseUrl, close } = await createJsonServer(issueRoutes({ requests }));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-remote-"));

  try {
    execFileSync("git", ["init", "--bare"], { cwd: remote, stdio: "ignore" });
    initGitRepo(cwd);
    execFileSync("git", ["remote", "add", "origin", remote], { cwd, stdio: "ignore" });
    execFileSync("git", ["push", "-u", "origin", "HEAD:main"], { cwd, stdio: "ignore" });

    await runCli(
      ["init", "--provider", "github", "--base-url", baseUrl, "--owner", "octo", "--repo", "repo"],
      cwd
    );
    commitAll(cwd, "Initialize Pipi Flow");
    await runCli(["issue", "fix", "42"], cwd);
    fs.writeFileSync(path.join(cwd, "README.md"), "# Fixed\n", "utf8");
    commitAll(cwd, "Fix issue 42");
    execFileSync("git", ["push", "-u", "origin", "HEAD"], { cwd, stdio: "ignore" });
    await runCli(["issue", "review", "42"], cwd);

    const output = await runCli(["issue", "pr", "42"], cwd);
    assert.match(output, /Change request created: #7 Fix #42: Fix login bug/);
    assert.match(output, /URL: https:\/\/github.example\/octo\/repo\/pull\/7/);

    const createRequest = requests.find(
      (request) => request.method === "POST" && request.url === "/repos/octo/repo/pulls"
    );
    assert.ok(createRequest);
    assert.deepEqual(createRequest.body, {
      title: "Fix #42: Fix login bug",
      body: createRequest.body.body,
      head: "pipi-flow/issue-42-fix-login-bug",
      base: "main",
      draft: true
    });
    assert.match(createRequest.body.body, /Fixes #42: Fix login bug/);

    const current = readJson(path.join(cwd, ".pipi-flow", "state", "current.json"));
    assert.equal(current.status, "issue-pr-created");
    assert.equal(current.currentPhase, "pr");
    assert.equal(current.changeRequest, 7);

    const runDir = path.join(cwd, ".pipi-flow", "runs", current.currentRun);
    const prEvidence = fs.readFileSync(path.join(runDir, "pr.md"), "utf8");
    assert.match(prEvidence, /# Issue Change Request/);
    assert.match(prEvidence, /https:\/\/github.example\/octo\/repo\/pull\/7/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(remote, { recursive: true, force: true });
    await close();
  }
});

test("CLI issue merge merges an open ready change request with passing checks", async () => {
  const requests = [];
  const { baseUrl, close } = await createJsonServer({
    ...issueRoutes({ requests }),
    "/repos/octo/repo/pulls/7": {
      number: 7,
      title: "Fix #42: Fix login bug",
      state: "open",
      draft: false,
      head: { ref: "pipi-flow/issue-42-fix-login-bug" },
      base: { ref: "main" },
      html_url: "https://github.example/octo/repo/pull/7",
      updated_at: "2026-05-13T00:00:00Z"
    },
    "/repos/octo/repo/commits/pipi-flow%2Fissue-42-fix-login-bug/status": {
      statuses: [
        {
          context: "ci/test",
          state: "success",
          target_url: "https://ci.example/1"
        }
      ]
    },
    "/repos/octo/repo/pulls/7/merge": {
      merged: true,
      sha: "merge-sha",
      message: "Pull Request successfully merged"
    }
  });
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-remote-"));

  try {
    execFileSync("git", ["init", "--bare"], { cwd: remote, stdio: "ignore" });
    initGitRepo(cwd);
    execFileSync("git", ["remote", "add", "origin", remote], { cwd, stdio: "ignore" });
    execFileSync("git", ["push", "-u", "origin", "HEAD:main"], { cwd, stdio: "ignore" });

    await runCli(
      ["init", "--provider", "github", "--base-url", baseUrl, "--owner", "octo", "--repo", "repo"],
      cwd
    );
    commitAll(cwd, "Initialize Pipi Flow");
    await runCli(["issue", "fix", "42"], cwd);
    fs.writeFileSync(path.join(cwd, "README.md"), "# Fixed\n", "utf8");
    commitAll(cwd, "Fix issue 42");
    execFileSync("git", ["push", "-u", "origin", "HEAD"], { cwd, stdio: "ignore" });
    await runCli(["issue", "review", "42"], cwd);
    await runCli(["issue", "pr", "42", "--ready"], cwd);

    const output = await runCli(["issue", "merge", "42", "--method", "squash"], cwd);
    assert.match(output, /Merged change request #7 with squash/);
    assert.match(output, /Merge SHA: merge-sha/);

    const mergeRequest = requests.find(
      (request) => request.method === "PUT" && request.url === "/repos/octo/repo/pulls/7/merge"
    );
    assert.deepEqual(mergeRequest.body, {
      merge_method: "squash",
      commit_title: "Merge #7: Fix #42: Fix login bug"
    });

    const current = readJson(path.join(cwd, ".pipi-flow", "state", "current.json"));
    assert.equal(current.status, "issue-merged");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(remote, { recursive: true, force: true });
    await close();
  }
});

test("CLI issue merge dry-run previews without merging or deleting the branch", async () => {
  const requests = [];
  const { baseUrl, close } = await createJsonServer({
    ...issueRoutes({ requests }),
    "/repos/octo/repo/pulls/7": {
      number: 7,
      title: "Fix #42: Fix login bug",
      state: "open",
      draft: false,
      head: { ref: "pipi-flow/issue-42-fix-login-bug" },
      base: { ref: "main" },
      html_url: "https://github.example/octo/repo/pull/7",
      updated_at: "2026-05-13T00:00:00Z"
    },
    "/repos/octo/repo/commits/pipi-flow%2Fissue-42-fix-login-bug/status": {
      statuses: [
        {
          context: "ci/test",
          state: "success",
          target_url: "https://ci.example/1"
        }
      ]
    },
    "/repos/octo/repo/pulls/7/merge": {
      merged: true,
      sha: "merge-sha",
      message: "Pull Request successfully merged"
    }
  });
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-remote-"));

  try {
    execFileSync("git", ["init", "--bare"], { cwd: remote, stdio: "ignore" });
    initGitRepo(cwd);
    execFileSync("git", ["remote", "add", "origin", remote], { cwd, stdio: "ignore" });
    execFileSync("git", ["push", "-u", "origin", "HEAD:main"], { cwd, stdio: "ignore" });

    await runCli(
      ["init", "--provider", "github", "--base-url", baseUrl, "--owner", "octo", "--repo", "repo"],
      cwd
    );
    commitAll(cwd, "Initialize Pipi Flow");
    await runCli(["issue", "fix", "42"], cwd);
    fs.writeFileSync(path.join(cwd, "README.md"), "# Fixed\n", "utf8");
    commitAll(cwd, "Fix issue 42");
    execFileSync("git", ["push", "-u", "origin", "HEAD"], { cwd, stdio: "ignore" });
    await runCli(["issue", "review", "42"], cwd);
    await runCli(["issue", "pr", "42", "--ready"], cwd);

    const output = await runCli(["issue", "merge", "42", "--method", "squash", "--delete-branch", "--dry-run"], cwd);
    assert.match(output, /Dry run: issue merge preview for change request #7/);
    assert.match(output, /Method: squash/);
    assert.match(output, /Checks: passing/);
    assert.match(output, /Would delete remote branch: yes/);
    assert.match(output, /No changes made/);

    const mergeRequest = requests.find(
      (request) => request.method === "PUT" && request.url === "/repos/octo/repo/pulls/7/merge"
    );
    assert.equal(mergeRequest, undefined);
    const current = readJson(path.join(cwd, ".pipi-flow", "state", "current.json"));
    assert.equal(current.status, "issue-pr-created");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(remote, { recursive: true, force: true });
    await close();
  }
});

test("CLI issues run scans labeled issues, runs the agent, and ships a draft change request", async () => {
  const requests = [];
  const { baseUrl, close } = await createJsonServer(schedulerRoutes({ requests }));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-remote-"));

  try {
    execFileSync("git", ["init", "--bare"], { cwd: remote, stdio: "ignore" });
    initGitRepo(cwd);
    const baseBranch = execFileSync("git", ["branch", "--show-current"], { cwd, encoding: "utf8" }).trim();
    execFileSync("git", ["remote", "add", "origin", remote], { cwd, stdio: "ignore" });
    execFileSync("git", ["push", "-u", "origin", "HEAD:main"], { cwd, stdio: "ignore" });

    await runCli(
      ["init", "--provider", "github", "--base-url", baseUrl, "--owner", "octo", "--repo", "repo"],
      cwd
    );
    commitAll(cwd, "Initialize Pipi Flow");

    const agentPath = path.join(cwd, ".pipi-flow", "cache", "scheduler-agent.cjs");
    fs.writeFileSync(
      agentPath,
      "const fs = require('fs'); fs.writeFileSync('scheduler-fix.txt', `fixed ${process.env.PIPI_FLOW_ISSUE_ID}\\n`);\n",
      "utf8"
    );
    const output = await runCli(
      [
        "issues",
        "run",
        "--label",
        "pipi-flow:fix",
        "--command",
        `${shellQuote(process.execPath)} ${shellQuote(agentPath)}`
      ],
      cwd
    );

    assert.match(output, /Issue scheduler scanned 1 matching issue/);
    assert.match(output, /Processed: 1/);
    assert.match(output, /Failed: 0/);

    const createRequest = requests.find(
      (request) => request.method === "POST" && request.url === "/repos/octo/repo/pulls"
    );
    assert.equal(createRequest.body.head, "pipi-flow/issue-42-fix-login-bug");
    assert.equal(createRequest.body.base, "main");
    assert.equal(createRequest.body.draft, true);

    const branch = execFileSync("git", ["branch", "--show-current"], { cwd, encoding: "utf8" }).trim();
    assert.equal(branch, baseBranch);

    const current = readJson(path.join(cwd, ".pipi-flow", "state", "current.json"));
    assert.equal(current.status, "issues-run-completed");
    assert.deepEqual(current.processedIssues, [42]);
    const report = fs.readFileSync(path.join(cwd, ".pipi-flow", "runs", current.currentRun, "scheduler.md"), "utf8");
    assert.match(report, /# Issue Scheduler/);
    assert.match(report, /Auto ship: true/);
    assert.match(report, /#42 Fix login bug: shipped/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(remote, { recursive: true, force: true });
    await close();
  }
});

test("CLI issues run dry-run previews labeled work without creating a branch or PR", async () => {
  const requests = [];
  const { baseUrl, close } = await createJsonServer(schedulerRoutes({ requests }));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));

  try {
    initGitRepo(cwd);
    const baseBranch = execFileSync("git", ["branch", "--show-current"], { cwd, encoding: "utf8" }).trim();
    await runCli(
      ["init", "--provider", "github", "--base-url", baseUrl, "--owner", "octo", "--repo", "repo"],
      cwd
    );

    const output = await runCli(["issues", "run", "--label", "pipi-flow:fix", "--dry-run"], cwd);
    assert.match(output, /Dry run: scheduler preview/);
    assert.match(output, /Would run agent: yes/);
    assert.match(output, /Would ship: yes/);
    assert.match(output, /Would merge: no/);
    assert.match(output, /#42 Fix login bug: would ship/);
    assert.match(output, /Issue scheduler scanned 1 matching issue/);
    assert.match(output, /Processed: 1/);

    const createRequest = requests.find(
      (request) => request.method === "POST" && request.url === "/repos/octo/repo/pulls"
    );
    assert.equal(createRequest, undefined);
    assert.equal(execFileSync("git", ["branch", "--show-current"], { cwd, encoding: "utf8" }).trim(), baseBranch);
    assert.equal(
      execFileSync("git", ["branch", "--list", "pipi-flow/issue-42-fix-login-bug"], { cwd, encoding: "utf8" }).trim(),
      ""
    );

    const current = readJson(path.join(cwd, ".pipi-flow", "state", "current.json"));
    assert.equal(current.status, "initialized");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

test("CLI watch --once performs one scheduler scan", async () => {
  const { baseUrl, close } = await createJsonServer({
    "/repos/octo/repo": {
      name: "repo",
      full_name: "octo/repo",
      default_branch: "main",
      html_url: "https://github.example/octo/repo"
    },
    "/repos/octo/repo/issues?state=open&per_page=100&page=1": [],
    "/repos/octo/repo/pulls?state=open&per_page=100&page=1": []
  });
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-cli-"));

  try {
    initGitRepo(cwd);
    await runCli(
      ["init", "--provider", "github", "--base-url", baseUrl, "--owner", "octo", "--repo", "repo"],
      cwd
    );

    const output = await runCli(["watch", "--once", "--interval", "1"], cwd);
    assert.match(output, /Pipi Flow watch started/);
    assert.match(output, /Watch scan 1 started/);
    assert.match(output, /Issue scheduler scanned 0 matching issue/);

    const current = readJson(path.join(cwd, ".pipi-flow", "state", "current.json"));
    assert.equal(current.status, "issues-run-completed");
    assert.equal(current.schedulerSource, "watch");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

async function runCli(args, cwd, env = {}) {
  const { stdout } = await execFileAsync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, NO_TOKEN: "", ...env }
  });
  return stdout;
}

function runCliFailure(args, cwd) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, NO_TOKEN: "" }
  });
}

async function runCliFailureAsync(args, cwd, env = {}) {
  try {
    await execFileAsync(process.execPath, [cliPath, ...args], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, NO_TOKEN: "", ...env }
    });
  } catch (error) {
    return {
      status: error.code,
      stdout: error.stdout,
      stderr: error.stderr
    };
  }
  assert.fail(`Expected command to fail: ${args.join(" ")}`);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function initGitRepo(cwd) {
  execFileSync("git", ["init"], { cwd, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Pipi Flow"], { cwd, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "pipi-flow@example.com"], { cwd, stdio: "ignore" });
  fs.writeFileSync(path.join(cwd, "README.md"), "# Test Repo\n", "utf8");
  commitAll(cwd, "Initial commit");
}

function commitAll(cwd, message) {
  execFileSync("git", ["add", "."], { cwd, stdio: "ignore" });
  execFileSync(
    "git",
    ["-c", "user.name=Pipi Flow", "-c", "user.email=pipi-flow@example.com", "commit", "-m", message],
    { cwd, stdio: "ignore" }
  );
}

function shellQuote(value) {
  return `"${value.replace(/"/g, '\\"')}"`;
}

function tomlEscape(value) {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function toCommandPath(value) {
  return value.replace(/\\/g, "/");
}

function issueRoutes({ requests = [] } = {}) {
  return {
    "/repos/octo/repo": {
      name: "repo",
      full_name: "octo/repo",
      default_branch: "main",
      html_url: "https://github.example/octo/repo"
    },
    "/repos/octo/repo/issues/42": {
      number: 42,
      title: "Fix login bug",
      state: "open",
      labels: [{ name: "bug" }],
      html_url: "https://github.example/octo/repo/issues/42",
      updated_at: "2026-05-13T00:00:00Z",
      body: "Users cannot sign in with valid passwords."
    },
    "/repos/octo/repo/pulls": (requestBody) => ({
      number: 7,
      title: requestBody.title,
      state: "open",
      head: { ref: requestBody.head },
      base: { ref: requestBody.base },
      html_url: "https://github.example/octo/repo/pull/7",
      updated_at: "2026-05-13T00:00:00Z"
    }),
    requests
  };
}

function schedulerRoutes({ requests = [] } = {}) {
  return {
    "/repos/octo/repo": {
      name: "repo",
      full_name: "octo/repo",
      default_branch: "main",
      html_url: "https://github.example/octo/repo"
    },
    "/repos/octo/repo/issues?state=open&per_page=100&page=1": [
      {
        number: 42,
        title: "Fix login bug",
        state: "open",
        labels: [{ name: "pipi-flow:fix" }],
        html_url: "https://github.example/octo/repo/issues/42",
        updated_at: "2026-05-13T00:00:00Z"
      },
      {
        number: 43,
        title: "Ignore unlabeled issue",
        state: "open",
        labels: [{ name: "docs" }],
        html_url: "https://github.example/octo/repo/issues/43",
        updated_at: "2026-05-13T00:00:00Z"
      }
    ],
    "/repos/octo/repo/issues/42": {
      number: 42,
      title: "Fix login bug",
      state: "open",
      labels: [{ name: "pipi-flow:fix" }],
      html_url: "https://github.example/octo/repo/issues/42",
      updated_at: "2026-05-13T00:00:00Z",
      body: "Users cannot sign in with valid passwords."
    },
    "/repos/octo/repo/pulls?state=open&per_page=100&page=1": [],
    "/repos/octo/repo/pulls": (requestBody) => ({
      number: 8,
      title: requestBody.title,
      state: "open",
      head: { ref: requestBody.head },
      base: { ref: requestBody.base },
      html_url: "https://github.example/octo/repo/pull/8",
      updated_at: "2026-05-13T00:00:00Z"
    }),
    requests
  };
}

function githubDeviceFlowRoutes({ requests = [] } = {}) {
  const authenticated = (request) => request.headers.authorization === "Bearer gh-device-token";
  return {
    "/repos/octo/repo": (_requestBody, request) =>
      authenticated(request)
        ? {
            name: "repo",
            full_name: "octo/repo",
            default_branch: "main",
            html_url: "https://github.example/octo/repo"
          }
        : {
            statusCode: 404,
            body: { message: "Not Found" }
          },
    "/repos/octo/repo/issues/42": (_requestBody, request) => {
      assert.equal(request.headers.authorization, "Bearer gh-device-token");
      return {
        number: 42,
        title: "Fix login bug",
        state: "open",
        labels: [{ name: "bug" }],
        html_url: "https://github.example/octo/repo/issues/42",
        updated_at: "2026-05-13T00:00:00Z",
        body: "Users cannot sign in with valid passwords."
      };
    },
    "/login/device/code": (requestBody) => {
      assert.equal(requestBody.client_id, "client-1");
      assert.equal(requestBody.scope, "repo");
      return {
        device_code: "device-1",
        user_code: "TEST-CODE",
        verification_uri: "https://github.com/login/device",
        expires_in: 30,
        interval: 0
      };
    },
    "/login/oauth/access_token": (requestBody) => {
      assert.equal(requestBody.client_id, "client-1");
      assert.equal(requestBody.device_code, "device-1");
      assert.equal(requestBody.grant_type, "urn:ietf:params:oauth:grant-type:device_code");
      return {
        access_token: "gh-device-token",
        token_type: "bearer",
        scope: "repo"
      };
    },
    requests
  };
}

function giteaDeviceFlowRoutes({ requests = [] } = {}) {
  const authenticated = (request) => request.headers.authorization === "Bearer gitea-device-token";
  return {
    "/api/v1/repos/team/service": (_requestBody, request) =>
      authenticated(request)
        ? {
            name: "service",
            full_name: "team/service",
            default_branch: "main",
            html_url: "https://git.example/team/service"
          }
        : {
            statusCode: 401,
            body: { message: "Unauthorized" }
          },
    "/api/v1/repos/team/service/issues/42": (_requestBody, request) => {
      assert.equal(request.headers.authorization, "Bearer gitea-device-token");
      return {
        number: 42,
        title: "Fix service bug",
        state: "open",
        labels: [{ name: "bug" }],
        html_url: "https://git.example/team/service/issues/42",
        updated_at: "2026-05-13T00:00:00Z",
        body: "Service users need this bug fixed."
      };
    },
    "/login/device/code": (requestBody) => {
      assert.equal(requestBody.client_id, "gitea-client");
      assert.equal(requestBody.scope, "repo");
      return {
        device_code: "gitea-device-1",
        user_code: "GITEA-CODE",
        verification_uri: "https://git.example/login/device",
        expires_in: 30,
        interval: 0
      };
    },
    "/login/oauth/access_token": (requestBody) => {
      assert.equal(requestBody.client_id, "gitea-client");
      assert.equal(requestBody.device_code, "gitea-device-1");
      assert.equal(requestBody.grant_type, "urn:ietf:params:oauth:grant-type:device_code");
      return {
        access_token: "gitea-device-token",
        expires_at: "2999-01-01T00:00:00.000Z",
        refresh_token: "gitea-refresh-token",
        token_type: "bearer"
      };
    },
    requests
  };
}

async function createJsonServer(routes) {
  const requestLog = routes.requests;
  delete routes.requests;
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      const parsedBody = parseRequestBody(body, request.headers["content-type"]);
      requestLog?.push({ method: request.method, url: request.url, body: parsedBody, headers: request.headers });

    if (!Object.hasOwn(routes, request.url)) {
      response.writeHead(404, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ message: `No route for ${request.url}` }));
      return;
    }

      const payload = typeof routes[request.url] === "function" ? routes[request.url](parsedBody, request) : routes[request.url];
      const statusCode = payload?.statusCode ?? 200;
      const responseBody = payload?.statusCode ? payload.body : payload;
    response.writeHead(statusCode, { "Content-Type": "application/json" });
      response.end(JSON.stringify(responseBody));
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.closeAllConnections?.();
        server.close((error) => (error ? reject(error) : resolve()));
      })
  };
}

function parseRequestBody(body, contentType = "") {
  if (!body) return null;
  if (contentType.includes("application/x-www-form-urlencoded")) {
    return Object.fromEntries(new URLSearchParams(body));
  }
  return JSON.parse(body);
}
