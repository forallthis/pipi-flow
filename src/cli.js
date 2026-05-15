#!/usr/bin/env node
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { loginForgeAuth, recoverForgeAuth, refreshForgeToken } from "./core/auth.js";
import { ensureProtocolDirs, parseTomlSubset, PROTOCOL_DIR, readConfig, writeDefaultConfig, writeJson } from "./core/config.js";
import { git, inspectGit } from "./core/git.js";
import { inferForgeFromRemoteUrl } from "./core/remote.js";
import { createForgeAdapter } from "./forge/index.js";

const args = process.argv.slice(2);

try {
  await main(args);
} catch (error) {
  console.error(`pipi-flow: ${error.message}`);
  process.exit(1);
}

async function main(argv) {
  const [command, subcommand, ...rest] = argv;
  if (!command || command === "help" || command === "--help" || command === "-h") {
    printHelp();
    return;
  }

  if (command === "init") {
    const options = parseOptions([subcommand, ...rest].filter(Boolean), {
      allowed: initOptionNames()
    });
    const resolved = await resolveInitOptions(options);
    writeDefaultConfig(resolved);
    console.log("Initialized .pipi-flow protocol files.");
    console.log("Next: pipi-flow forge sync");
    return;
  }

  if (command === "setup") {
    const options = parseOptions([subcommand, ...rest].filter(Boolean), {
      allowed: [
        "runtime",
        "agent",
        "agentCommand",
        "provider",
        "baseUrl",
        "owner",
        "repo",
        "tokenEnv",
        "remote",
        "defaultBranch",
        "check",
        "login",
        "force",
        ...authOptionNames()
      ],
      flags: ["force", "login"]
    });
    await setup(options);
    return;
  }

  if (command === "auth" && subcommand === "login") {
    await authLogin();
    return;
  }

  if (command === "auth" && subcommand === "refresh") {
    await authRefresh();
    return;
  }

  if (command === "status") {
    await status();
    return;
  }

  if (command === "next") {
    await next();
    return;
  }

  if (command === "forge" && subcommand === "sync") {
    await forgeSync();
    return;
  }

  if (command === "issues" && subcommand === "run") {
    const options = parseOptions(rest, {
      allowed: schedulerOptionNames(),
      flags: schedulerFlagNames()
    });
    await issuesRun(options);
    return;
  }

  if (command === "watch") {
    const options = parseOptions([subcommand, ...rest].filter(Boolean), {
      allowed: ["interval", "once", "cycles", ...schedulerOptionNames()],
      flags: ["once", ...schedulerFlagNames()]
    });
    await watchIssues(options);
    return;
  }

  if (command === "issue" && subcommand === "fix") {
    const [issueId, ...optionArgs] = rest;
    const options = parseOptions(optionArgs, {
      allowed: ["branch", "allowDirty", "exec"],
      flags: ["allowDirty"]
    });
    await issueFix(issueId, options);
    return;
  }

  if (command === "issue" && subcommand === "review") {
    const [issueId] = rest;
    await issueReview(issueId);
    return;
  }

  if (command === "issue" && subcommand === "run") {
    const [issueId, ...optionArgs] = rest;
    const options = parseOptions(optionArgs, {
      allowed: ["command", "agent", "check", "maxAttempts"]
    });
    await issueRun(issueId, options);
    return;
  }

  if (command === "issue" && subcommand === "commit") {
    const [issueId, ...optionArgs] = rest;
    const options = parseOptions(optionArgs, {
      allowed: ["message"]
    });
    await issueCommit(issueId, options);
    return;
  }

  if (command === "issue" && subcommand === "pr") {
    const [issueId, ...optionArgs] = rest;
    const options = parseOptions(optionArgs, {
      allowed: ["title", "body", "draft", "ready", "targetBranch", "dryRun"],
      flags: ["draft", "ready", "dryRun"]
    });
    await issuePr(issueId, options);
    return;
  }

  if (command === "issue" && subcommand === "ship") {
    const [issueId, ...optionArgs] = rest;
    const options = parseOptions(optionArgs, {
      allowed: ["message", "title", "body", "draft", "ready", "targetBranch", "dryRun"],
      flags: ["draft", "ready", "dryRun"]
    });
    await issueShip(issueId, options);
    return;
  }

  if (command === "issue" && subcommand === "merge") {
    const [issueId, ...optionArgs] = rest;
    const options = parseOptions(optionArgs, {
      allowed: ["method", "deleteBranch", "ignoreChecks", "allowDraft", "dryRun"],
      flags: ["deleteBranch", "ignoreChecks", "allowDraft", "dryRun"]
    });
    await issueMerge(issueId, options);
    return;
  }

  throw new Error(`Unknown command: ${argv.join(" ")}`);
}

async function status() {
  const config = readConfig();
  const git = inspectGit();
  const currentPath = path.join(PROTOCOL_DIR, "state", "current.json");
  const current = fs.existsSync(currentPath)
    ? JSON.parse(fs.readFileSync(currentPath, "utf8"))
    : null;

  console.log(`Project: ${config.project?.name ?? config.forge.repo}`);
  console.log(`Protocol: ${PROTOCOL_DIR}`);
  console.log(`Forge: ${config.forge.provider} ${config.forge.owner}/${config.forge.repo}`);
  console.log(`Runtime interactive: ${config.runtime?.interactive ?? "unset"}`);
  console.log(`Runtime automation: ${config.runtime?.automation ?? "unset"}`);
  console.log(`Git branch: ${git.branch ?? "unknown"}`);
  console.log(`Git upstream: ${git.upstream ?? "none"}`);
  console.log(`Worktree: ${git.statusShort ? "dirty or untracked" : "clean"}`);
  console.log(`Next: ${current?.nextCommand ?? "pipi-flow forge sync"}`);
}

async function setup(options = {}) {
  const root = process.cwd();
  const configPath = path.join(root, PROTOCOL_DIR, "config.toml");
  const configExists = fs.existsSync(configPath);
  const agent = resolveSetupAgent(options);
  let resolved = null;
  if (!configExists) {
    resolved = {
      ...(await resolveInitOptions(options)),
      runtime: agent.interactiveName,
      automation: agent.automationName
    };
    try {
      writeDefaultConfig(resolved, root);
    } catch (error) {
      if (/Missing required option: --(owner|repo)/.test(error.message)) {
        throw new Error(
          "Could not create .pipi-flow/config.toml automatically. " +
            "Configure a Git origin remote or pass --provider, --owner, and --repo."
        );
      }
      throw error;
    }
    console.log("Created .pipi-flow/config.toml.");
  } else {
    ensureProtocolDirs(root);
    console.log("Found existing .pipi-flow/config.toml.");
    resolved = await tryResolveInitOptions(options);
  }

  const checkCommand = typeof options.check === "string" && options.check.trim() ? options.check : null;
  let configSource = fs.readFileSync(configPath, "utf8");
  if (resolved) {
    const completed = upsertInferredConfiguration(configSource, resolved, { force: Boolean(options.force) });
    if (completed !== configSource) {
      configSource = completed;
      console.log("Completed forge config from Git remote metadata.");
    }
  }
  const updated = upsertAgentConfiguration(configSource, {
    agent,
    checkCommand,
    force: Boolean(options.force)
  });
  fs.writeFileSync(configPath, updated, "utf8");
  const finalConfig = readConfig(root);
  if (options.login && !hasUsableSetupToken(finalConfig, root)) {
    await loginForgeAuth(finalConfig, { root });
  }

  console.log("Pipi Flow setup complete.");
  console.log(`Config: ${path.join(PROTOCOL_DIR, "config.toml")}`);
  console.log(`Forge: ${finalConfig.forge?.provider ?? "unset"} ${finalConfig.forge?.owner ?? "OWNER"}/${finalConfig.forge?.repo ?? "REPO"}`);
  console.log(setupAuthStatus(finalConfig, root));
  console.log(`Interactive agent: ${agent.interactiveName}`);
  console.log(`Automation agent: ${agent.automationName}`);
  console.log(`Default agent: ${agent.defaultName}`);
  for (const command of agent.commands) {
    console.log(`Agent command (${command.name}): ${command.command}`);
  }
  console.log(`Pipi Flow check: ${checkCommand ? checkCommand : "skipped"}`);
  console.log("Next: pipi-flow forge sync");
}

function setupAuthStatus(config, root) {
  const tokenEnv = setupTokenEnvName(config);
  if (process.env[tokenEnv]) {
    return `Forge auth: ${tokenEnv} is set.`;
  }
  const cached = readJsonIfExists(path.join(root, PROTOCOL_DIR, "cache", "token.json"));
  if (cached?.access_token && (!cached.provider || cached.provider === config.forge?.provider)) {
    return `Forge auth: using cached ${config.forge?.provider ?? "forge"} token.`;
  }
  if (config.forge?.provider === "github" || config.forge?.auth?.device_code_url || config.forge?.auth?.deviceCodeUrl) {
    return `Forge auth: ${tokenEnv} is missing; run pipi-flow auth login when private or write API access is required.`;
  }
  return `Forge auth: ${tokenEnv} is missing; export it when private or write API access is required.`;
}

function hasUsableSetupToken(config, root) {
  const tokenEnv = setupTokenEnvName(config);
  if (process.env[tokenEnv]) return true;
  const cached = readJsonIfExists(path.join(root, PROTOCOL_DIR, "cache", "token.json"));
  return Boolean(cached?.access_token && (!cached.provider || cached.provider === config.forge?.provider));
}

function setupTokenEnvName(config) {
  return config.forge?.auth?.token_env ?? (config.forge?.provider === "github" ? "GITHUB_TOKEN" : "GITEA_TOKEN");
}

async function next() {
  readConfig();
  const currentPath = path.join(PROTOCOL_DIR, "state", "current.json");
  const current = fs.existsSync(currentPath)
    ? JSON.parse(fs.readFileSync(currentPath, "utf8"))
    : null;
  const nextCommand = current?.nextCommand ?? "pipi-flow forge sync";
  console.log(`Status: ${current?.status ?? "unknown"}`);
  console.log(`Current phase: ${current?.currentPhase ?? "none"}`);
  console.log(`Next command: ${nextCommand}`);
}

async function forgeSync() {
  ensureProtocolDirs();
  const config = readConfig();
  const adapter = createForgeAdapter(config);
  const [repository, capabilities, issues, changeRequests] = await Promise.all([
    adapter.getRepository(),
    adapter.getCapabilities(),
    adapter.listIssues({ state: "open" }),
    adapter.listChangeRequests({ state: "open" })
  ]);

  writeJson(path.join(PROTOCOL_DIR, "state", "forge-capabilities.json"), capabilities);

  const runId = `${timestamp()}-sync`;
  const runDir = path.join(PROTOCOL_DIR, "runs", runId);
  fs.mkdirSync(runDir, { recursive: true });
  const report = renderSyncReport({ repository, capabilities, issues, changeRequests });
  fs.writeFileSync(path.join(runDir, "sync.md"), report, "utf8");
  writeJson(path.join(PROTOCOL_DIR, "state", "current.json"), {
    status: "forge-synced",
    currentRun: runId,
    currentPhase: "sync",
    nextCommand: "pipi-flow status",
    updatedAt: new Date().toISOString()
  });

  console.log(`Forge synced: ${repository.fullName}`);
  console.log(`Open issues: ${issues.length}`);
  console.log(`Open change requests: ${changeRequests.length}`);
  console.log(`Evidence: ${path.join(runDir, "sync.md")}`);
}

async function authLogin() {
  ensureProtocolDirs();
  const config = readConfig();
  await loginForgeAuth(config);
  console.log("Authentication complete.");
}

async function authRefresh() {
  ensureProtocolDirs();
  const config = readConfig();
  await refreshForgeToken(config, { force: true });
  console.log("Authentication refreshed.");
}

async function issuesRun(options = {}) {
  ensureProtocolDirs();
  const root = process.cwd();
  const config = readConfig();
  const scheduler = resolveSchedulerRunOptions(config, options);
  if (scheduler.dryRun) {
    const result = await previewSchedulerOnce({ root, config, scheduler, source: "issues run" });
    printSchedulerSummary(result);
    return;
  }
  const result = await runSchedulerOnce({ root, config, scheduler, source: "issues run" });

  printSchedulerSummary(result);
  if (result.failures.length) {
    throw new Error(`Scheduler failed for ${result.failures.length} issue(s). Evidence: ${result.reportPath}`);
  }
}

async function watchIssues(options = {}) {
  ensureProtocolDirs();
  const root = process.cwd();
  const config = readConfig();
  const scheduler = resolveSchedulerRunOptions(config, options);
  const intervalSeconds = parsePositiveInteger(
    options.interval ?? config.scheduler?.interval_seconds ?? config.scheduler?.intervalSeconds ?? "300",
    "--interval"
  );
  const cycles = options.once ? 1 : options.cycles ? parsePositiveInteger(options.cycles, "--cycles") : null;

  console.log(
    `Pipi Flow watch started: label ${scheduler.label || "all"}, interval ${intervalSeconds}s, ` +
      `auto ship ${scheduler.autoShip ? "on" : "off"}, auto merge ${scheduler.autoMerge ? "on" : "off"}${
        scheduler.dryRun ? ", dry run on" : ""
      }.`
  );

  for (let cycle = 1; cycles === null || cycle <= cycles; cycle += 1) {
    console.log(`Watch scan ${cycle} started.`);
    const result = scheduler.dryRun
      ? await previewSchedulerOnce({ root, config, scheduler, source: "watch" })
      : await runSchedulerOnce({ root, config, scheduler, source: "watch" });
    printSchedulerSummary(result);
    if (result.failures.length && options.once) {
      throw new Error(`Watch scan failed for ${result.failures.length} issue(s). Evidence: ${result.reportPath}`);
    }
    if (cycles !== null && cycle >= cycles) break;
    await sleep(intervalSeconds * 1000);
  }
}

async function runSchedulerOnce({ root, config, scheduler, source }) {
  const gitInfo = inspectGit(root);
  if (!gitInfo.inside) {
    throw new Error(`${source} must run inside a Git worktree.`);
  }
  if (businessWorktreeStatus(root)) {
    throw new Error(`${source} requires a clean business worktree before scanning issues.`);
  }

  const baseBranch = resolveSchedulerBaseBranch(config, gitInfo, root);
  const runId = `${timestamp()}-${source.replace(/\s+/g, "-")}`;
  const runDir = path.join(PROTOCOL_DIR, "runs", runId);
  fs.mkdirSync(runDir, { recursive: true });

  const backlog = await loadSchedulerBacklog(config, root);
  const openChangeRequestBranches = new Set(
    backlog.changeRequests
      .filter((changeRequest) => !changeRequest.state || changeRequest.state === "open")
      .map((changeRequest) => changeRequest.sourceBranch)
      .filter(Boolean)
  );
  const candidates = backlog.issues.filter((issue) => matchesSchedulerLabel(issue, scheduler.label));
  const selected = candidates.slice(0, scheduler.limit);
  const skipped = [];
  const processed = [];
  const failures = [];

  for (const issue of selected) {
    const branch = defaultIssueBranch(config, issue);
    if (openChangeRequestBranches.has(branch)) {
      skipped.push({ issue, branch, reason: "open change request already exists" });
      continue;
    }
    if (localBranchExists(branch, root)) {
      skipped.push({ issue, branch, reason: "local repair branch already exists" });
      continue;
    }

    try {
      const item = await processSchedulerIssue({ issue, branch, config, root, scheduler, baseBranch });
      if (item.status === "skipped") {
        skipped.push(item);
      } else {
        processed.push(item);
      }
      if (scheduler.autoShip || scheduler.autoMerge) {
        switchToSchedulerBaseBranch(root, baseBranch);
      }
    } catch (error) {
      failures.push({ issue, branch, error: error.message });
      if (!scheduler.continueOnError) break;
      if (!businessWorktreeStatus(root)) {
        switchToSchedulerBaseBranch(root, baseBranch);
      }
    }
  }

  const report = renderSchedulerReport({
    source,
    repository: backlog.repository,
    scheduler,
    baseBranch,
    candidates,
    selected,
    processed,
    skipped,
    failures
  });
  const reportPath = path.join(runDir, "scheduler.md");
  fs.writeFileSync(reportPath, report, "utf8");

  writeJson(path.join(PROTOCOL_DIR, "state", "current.json"), {
    status: failures.length ? "issues-run-failed" : "issues-run-completed",
    currentRun: runId,
    currentPhase: "scheduler",
    schedulerSource: source,
    processedIssues: processed.map((item) => item.issue.id),
    skippedIssues: skipped.map((item) => item.issue.id),
    failedIssues: failures.map((item) => item.issue.id),
    nextCommand: failures.length ? "pipi-flow status" : "pipi-flow issues run",
    updatedAt: new Date().toISOString()
  });

  return {
    reportPath,
    repository: backlog.repository,
    candidates,
    selected,
    processed,
    skipped,
    failures
  };
}

async function previewSchedulerOnce({ root, config, scheduler, source }) {
  const gitInfo = inspectGit(root);
  if (!gitInfo.inside) {
    throw new Error(`${source} --dry-run must run inside a Git worktree.`);
  }

  const baseBranch = previewSchedulerBaseBranch(config, gitInfo, root);
  const dirtyBusinessFiles = businessWorktreeFiles(root);
  const backlog = await loadSchedulerBacklog(config, root);
  const openChangeRequestBranches = new Set(
    backlog.changeRequests
      .filter((changeRequest) => !changeRequest.state || changeRequest.state === "open")
      .map((changeRequest) => changeRequest.sourceBranch)
      .filter(Boolean)
  );
  const candidates = backlog.issues.filter((issue) => matchesSchedulerLabel(issue, scheduler.label));
  const selected = candidates.slice(0, scheduler.limit);
  const skipped = [];
  const processed = [];
  const failures = [];

  if (dirtyBusinessFiles.length) {
    failures.push({
      issue: { id: "-", title: "scheduler dry run" },
      branch: gitInfo.branch ?? "unknown",
      error: `real run would stop because business files are dirty: ${dirtyBusinessFiles.join(", ")}`
    });
  }

  for (const issue of selected) {
    const branch = defaultIssueBranch(config, issue);
    if (openChangeRequestBranches.has(branch)) {
      skipped.push({ issue, branch, reason: "open change request already exists" });
      continue;
    }
    if (localBranchExists(branch, root)) {
      skipped.push({ issue, branch, reason: "local repair branch already exists" });
      continue;
    }
    processed.push({
      issue,
      branch,
      status: scheduler.autoMerge ? "would merge" : scheduler.autoShip ? "would ship" : "would run",
      changeRequestId: null,
      changeRequestUrl: null
    });
  }

  printSchedulerDryRunDetails({ scheduler, baseBranch, processed, skipped, failures });
  return {
    dryRun: true,
    reportPath: null,
    repository: backlog.repository,
    candidates,
    selected,
    processed,
    skipped,
    failures
  };
}

async function loadSchedulerBacklog(config, root) {
  let adapter = createForgeAdapter(config);
  try {
    const [repository, issues, changeRequests] = await Promise.all([
      adapter.getRepository(),
      adapter.listIssues({ state: "open" }),
      adapter.listChangeRequests({ state: "open" })
    ]);
    return { repository, issues, changeRequests };
  } catch (error) {
    if (error.status !== 401 && error.status !== 403) throw error;
    await recoverForgeAuth(config, error, { root });
    adapter = createForgeAdapter(config);
    const [repository, issues, changeRequests] = await Promise.all([
      adapter.getRepository(),
      adapter.listIssues({ state: "open" }),
      adapter.listChangeRequests({ state: "open" })
    ]);
    return { repository, issues, changeRequests };
  }
}

async function processSchedulerIssue({ issue, branch, config, root, scheduler, baseBranch }) {
  const lock = acquireIssueLock(root, issue, branch);
  if (!lock.acquired) {
    return {
      issue,
      branch,
      status: "skipped",
      reason: `issue lock exists: ${path.relative(root, lock.path)}`
    };
  }

  try {
    switchToSchedulerBaseBranch(root, baseBranch);
    await issueFix(String(issue.id), { allowDirty: scheduler.allowDirty });
    await issueRun(String(issue.id), schedulerIssueRunOptions(scheduler));

    let changeRequest = null;
    if (scheduler.autoShip || scheduler.autoMerge) {
      changeRequest = await issueShip(String(issue.id), schedulerIssueShipOptions(scheduler));
    }

    if (scheduler.autoMerge) {
      await issueMerge(String(issue.id), schedulerIssueMergeOptions(scheduler));
    }

    return {
      issue,
      branch,
      status: scheduler.autoMerge ? "merged" : scheduler.autoShip ? "shipped" : "ran",
      changeRequestId: changeRequest?.id ?? null,
      changeRequestUrl: changeRequest?.url ?? null
    };
  } finally {
    releaseIssueLock(lock);
  }
}

async function issueFix(issueId, options = {}) {
  const id = normalizeIssueId(issueId);
  ensureProtocolDirs();
  const root = process.cwd();
  const config = readConfig();
  const gitInfo = inspectGit(root);
  assertFixWorktree(gitInfo, root, options);

  const { repository, issue } = await loadIssueForFix(config, id, { root });
  if (issue.state && issue.state !== "open") {
    throw new Error(`Issue #${id} is ${issue.state}; refusing to start an automatic fix lane.`);
  }

  const branch = options.branch ?? defaultIssueBranch(config, issue);
  validateBranchName(branch);
  if (gitInfo.branch !== branch) {
    ensureBranchAvailable(branch, root);
    git(["switch", "-c", branch], root);
  }

  const runId = `${timestamp()}-issue-${id}-fix`;
  const runDir = path.join(PROTOCOL_DIR, "runs", runId);
  fs.mkdirSync(runDir, { recursive: true });

  const issueReport = renderIssueFixReport({ repository, issue, branch, gitInfo });
  const instructions = renderAgentInstructions({ repository, issue, branch, runDir });
  fs.writeFileSync(path.join(runDir, "issue.md"), issueReport, "utf8");
  fs.writeFileSync(path.join(runDir, "agent.md"), instructions, "utf8");

  let status = "issue-fix-ready";
  if (options.exec) {
    runAgentCommand(options.exec, {
      root,
      runDir,
      issue,
      branch
    });
    status = "issue-fix-executed";
  }

  writeJson(path.join(runDir, "metadata.json"), {
    issueId: id,
    issueTitle: issue.title,
    branch,
    status,
    agentCommand: options.exec ?? null,
    createdAt: new Date().toISOString()
  });
  writeJson(path.join(PROTOCOL_DIR, "state", "current.json"), {
    status,
    currentRun: runId,
    currentPhase: "fix",
    activeIssue: id,
    branch,
    nextCommand: `pipi-flow issue review ${id}`,
    updatedAt: new Date().toISOString()
  });

  console.log(`Issue fix lane prepared: #${id} ${issue.title}`);
  console.log(`Branch: ${branch}`);
  console.log(`Instructions: ${path.join(runDir, "agent.md")}`);
  if (options.exec) {
    console.log(`Agent output: ${path.join(runDir, "agent-output.txt")}`);
  }
  console.log(`Next: pipi-flow issue review ${id}`);
}

async function loadIssueForFix(config, id, { root }) {
  let adapter = createForgeAdapter(config);
  let repository;
  try {
    repository = await adapter.getRepository();
  } catch (error) {
    await recoverForgeAuth(config, error, { issueId: id, root });
    adapter = createForgeAdapter(config);
    repository = await adapter.getRepository();
  }

  try {
    return {
      repository,
      issue: await adapter.getIssue(id)
    };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      await recoverForgeAuth(config, error, { issueId: id, root });
      adapter = createForgeAdapter(config);
      return {
        repository: await adapter.getRepository(),
        issue: await adapter.getIssue(id)
      };
    }
    throw error;
  }
}

async function issueReview(issueId) {
  const id = normalizeIssueId(issueId);
  ensureProtocolDirs();
  const root = process.cwd();
  const gitInfo = inspectGit(root);
  if (!gitInfo.inside) {
    throw new Error("issue review must run inside a Git worktree.");
  }

  const runDir = findIssueRunDir(id);
  const review = renderIssueReview({
    issueId: id,
    gitInfo,
    statusShort: git(["status", "--short"], root, { allowFailure: true }),
    diffStat: git(["diff", "--stat", "--", ".", ":(exclude).pipi-flow"], root, { allowFailure: true }),
    diff: git(["diff", "--", ".", ":(exclude).pipi-flow"], root, { allowFailure: true })
  });
  fs.writeFileSync(path.join(runDir, "review.md"), review, "utf8");

  const currentPath = path.join(PROTOCOL_DIR, "state", "current.json");
  const current = fs.existsSync(currentPath)
    ? JSON.parse(fs.readFileSync(currentPath, "utf8"))
    : {};
  writeJson(currentPath, {
    ...current,
    status: "issue-review-ready",
    currentRun: path.basename(runDir),
    currentPhase: "review",
    activeIssue: id,
    nextCommand: `pipi-flow issue pr ${id}`,
    updatedAt: new Date().toISOString()
  });

  console.log(`Issue review evidence written: ${path.join(runDir, "review.md")}`);
  console.log(`Next: inspect the review evidence, then run pipi-flow issue pr ${id} when ready.`);
}

async function issueRun(issueId, options = {}) {
  const id = normalizeIssueId(issueId);
  ensureProtocolDirs();
  const root = process.cwd();
  const config = readConfig();
  const gitInfo = inspectGit(root);
  if (!gitInfo.inside) {
    throw new Error("issue run must run inside a Git worktree.");
  }

  const runDir = findIssueRunDir(id);
  const metadataPath = path.join(runDir, "metadata.json");
  const metadata = readJsonIfExists(metadataPath) ?? {};
  const branch = metadata.branch ?? gitInfo.branch;
  if (!gitInfo.branch || gitInfo.branch !== branch) {
    throw new Error(`issue run must run on the fix branch: ${branch}`);
  }

  const command = expandAgentCommand(resolveAgentCommand(config, options), {
    issueId: id,
    issueTitle: metadata.issueTitle ?? "",
    branch,
    runDir
  });
  const checkCommand = resolveCheckCommand(config, options);
  const maxAttempts = parsePositiveInteger(options.maxAttempts ?? "1", "--max-attempts");
  const result = runAgentLoop({
    root,
    runDir,
    issueId: id,
    issueTitle: metadata.issueTitle ?? "",
    branch,
    command,
    checkCommand,
    maxAttempts
  });

  writeJson(metadataPath, {
    ...metadata,
    status: result.status,
    agentLoop: {
      command,
      checkCommand,
      maxAttempts,
      attempts: result.attempts.map((attempt) => ({
        attempt: attempt.attempt,
        agentExitCode: attempt.agent.exitCode,
        checkExitCode: attempt.check?.exitCode ?? null
      }))
    },
    agentLoopUpdatedAt: new Date().toISOString()
  });

  const currentPath = path.join(PROTOCOL_DIR, "state", "current.json");
  const current = readJsonIfExists(currentPath) ?? {};
  writeJson(currentPath, {
    ...current,
    status: result.status,
    currentRun: path.basename(runDir),
    currentPhase: "run",
    activeIssue: id,
    branch,
    nextCommand: result.ok ? `pipi-flow issue review ${id}` : `pipi-flow issue run ${id}`,
    updatedAt: new Date().toISOString()
  });

  const outcome = result.ok ? (checkCommand ? "passed" : "completed") : "failed";
  const checkNote = result.ok && !checkCommand ? " Pipi Flow check skipped." : "";
  console.log(`Agent loop ${outcome} after ${result.attempts.length} attempt(s).${checkNote}`);
  console.log(`Evidence: ${path.join(runDir, "agent-run.md")}`);
  console.log(`Next: ${result.ok ? `pipi-flow issue review ${id}` : `inspect ${path.join(runDir, "agent-run.md")}`}`);
  if (!result.ok) {
    throw new Error(`Agent loop failed after ${result.attempts.length} attempt(s).`);
  }
}

async function issueCommit(issueId, options = {}) {
  const id = normalizeIssueId(issueId);
  ensureProtocolDirs();
  const root = process.cwd();
  const gitInfo = inspectGit(root);
  if (!gitInfo.inside) {
    throw new Error("issue commit must run inside a Git worktree.");
  }

  const runDir = findIssueRunDir(id);
  const metadataPath = path.join(runDir, "metadata.json");
  const metadata = readJsonIfExists(metadataPath) ?? {};
  const branch = metadata.branch ?? gitInfo.branch;
  assertOnIssueBranch("issue commit", gitInfo, branch);

  const message = options.message ?? defaultCommitMessage(id, metadata);
  const commit = commitBusinessChanges({ root, issueId: id, runDir, metadata, message, required: true });

  writeJson(metadataPath, {
    ...metadata,
    status: "issue-committed",
    commit: commit.sha,
    commitMessage: message,
    committedAt: new Date().toISOString()
  });

  const currentPath = path.join(PROTOCOL_DIR, "state", "current.json");
  const current = readJsonIfExists(currentPath) ?? {};
  writeJson(currentPath, {
    ...current,
    status: "issue-committed",
    currentRun: path.basename(runDir),
    currentPhase: "commit",
    activeIssue: id,
    branch,
    nextCommand: `git push -u ${readConfig().git?.remote ?? "origin"} HEAD && pipi-flow issue pr ${id}`,
    updatedAt: new Date().toISOString()
  });

  console.log(`Committed issue #${id}: ${commit.sha}`);
  console.log(`Message: ${message}`);
  console.log(`Evidence: ${path.join(runDir, "commit.md")}`);
  console.log(`Next: git push -u ${readConfig().git?.remote ?? "origin"} HEAD && pipi-flow issue pr ${id}`);
}

async function issueShip(issueId, options = {}) {
  const id = normalizeIssueId(issueId);
  ensureProtocolDirs();
  const root = process.cwd();
  const config = readConfig();
  const gitInfo = inspectGit(root);
  if (!gitInfo.inside) {
    throw new Error("issue ship must run inside a Git worktree.");
  }

  const runDir = findIssueRunDir(id);
  const metadataPath = path.join(runDir, "metadata.json");
  const metadata = readJsonIfExists(metadataPath) ?? {};
  const branch = metadata.branch ?? gitInfo.branch;
  assertOnIssueBranch("issue ship", gitInfo, branch);

  if (options.dryRun) {
    await previewIssueShip({ id, root, config, runDir, metadata, branch, options });
    return null;
  }

  if (hasBusinessChanges(root)) {
    await issueReview(id);
    const message = options.message ?? defaultCommitMessage(id, metadata);
    const commit = commitBusinessChanges({ root, issueId: id, runDir, metadata, message, required: true });
    writeJson(metadataPath, {
      ...readJsonIfExists(metadataPath),
      status: "issue-committed",
      commit: commit.sha,
      commitMessage: message,
      committedAt: new Date().toISOString()
    });
  } else {
    console.log("No uncommitted business changes to commit.");
  }

  const remote = config.git?.remote ?? "origin";
  git(["push", "-u", remote, "HEAD"], root);
  console.log(`Pushed branch: ${branch}`);

  const changeRequest = await issuePr(id, {
    title: options.title,
    body: options.body,
    targetBranch: options.targetBranch,
    draft: options.ready ? false : options.draft ?? true,
    ready: options.ready
  });

  const currentPath = path.join(PROTOCOL_DIR, "state", "current.json");
  const current = readJsonIfExists(currentPath) ?? {};
  writeJson(currentPath, {
    ...current,
    status: "issue-shipped",
    currentRun: path.basename(runDir),
    currentPhase: "ship",
    activeIssue: id,
    branch,
    changeRequest: changeRequest.id,
    nextCommand: `pipi-flow issue merge ${id}`,
    updatedAt: new Date().toISOString()
  });

  console.log(`Shipped issue #${id}.`);
  console.log(`Change request: ${changeRequest.url}`);
  console.log(`Next: pipi-flow issue merge ${id}`);
  return changeRequest;
}

async function previewIssueShip({ id, root, config, runDir, metadata, branch, options }) {
  const message = options.message ?? defaultCommitMessage(id, metadata);
  const businessFiles = businessWorktreeFiles(root);
  const reviewPath = path.join(runDir, "review.md");
  const { repository, issue } = await loadIssueForFix(config, id, { root });
  const targetBranch = options.targetBranch ?? repository.defaultBranch ?? config.git?.default_branch ?? "main";
  const title = options.title ?? `Fix #${id}: ${issue.title}`;
  const body = options.body ?? renderChangeRequestBody({ issue, runDir, reviewPath });
  const draft = options.ready ? false : options.draft ?? true;
  const remote = config.git?.remote ?? "origin";
  const reviewWillExist = Boolean(businessFiles.length || fs.existsSync(reviewPath));

  console.log(`Dry run: issue ship preview for #${id}`);
  console.log(`Branch: ${branch}`);
  console.log(`Business changes: ${businessFiles.length ? "yes" : "no"}`);
  if (businessFiles.length) {
    console.log("Would write review evidence: yes");
    console.log("Would commit: yes");
    console.log(`Commit message: ${message}`);
    console.log("Files:");
    for (const file of businessFiles) {
      console.log(`- ${file}`);
    }
  } else {
    console.log(`Existing review evidence: ${fs.existsSync(reviewPath) ? "yes" : "no"}`);
    console.log("Would commit: no");
  }
  console.log(`Would push: git push -u ${remote} HEAD`);
  console.log(
    `Would create change request: ${reviewWillExist ? (draft ? "draft" : "ready") : "blocked (missing review evidence)"}`
  );
  console.log(`Title: ${title}`);
  console.log(`Source branch: ${branch}`);
  console.log(`Target branch: ${targetBranch}`);
  console.log(`Body bytes: ${Buffer.byteLength(body, "utf8")}`);
  console.log("No changes made.");
}

async function issuePr(issueId, options = {}) {
  const id = normalizeIssueId(issueId);
  ensureProtocolDirs();
  const root = process.cwd();
  const config = readConfig();
  const gitInfo = inspectGit(root);
  if (!gitInfo.inside) {
    throw new Error("issue pr must run inside a Git worktree.");
  }

  const runDir = findIssueRunDir(id);
  const metadata = readJsonIfExists(path.join(runDir, "metadata.json")) ?? {};
  const currentBranch = gitInfo.branch;
  const branch = metadata.branch ?? currentBranch;
  if (!currentBranch || currentBranch !== branch) {
    throw new Error(`issue pr must run on the fix branch: ${branch}`);
  }

  const upstream = git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], root, {
    allowFailure: true
  }).trim();
  if (!upstream) {
    throw new Error(`Fix branch ${branch} has no upstream. Push it first, then rerun: pipi-flow issue pr ${id}`);
  }

  const reviewPath = path.join(runDir, "review.md");
  if (!fs.existsSync(reviewPath)) {
    throw new Error(`Missing review evidence. Run: pipi-flow issue review ${id}`);
  }

  const adapter = createForgeAdapter(config);
  if (metadata.changeRequestId) {
    const existing = await adapter.getChangeRequest(metadata.changeRequestId);
    console.log(`Change request already exists: #${existing.id} ${existing.title}`);
    console.log(`URL: ${existing.url}`);
    console.log("Next: pipi-flow status");
    return existing;
  }

  if (options.ready && options.draft) {
    throw new Error("Use either --ready or --draft, not both.");
  }

  const [repository, issue] = await Promise.all([adapter.getRepository(), adapter.getIssue(id)]);
  const title = options.title ?? `Fix #${id}: ${issue.title}`;
  const body = options.body ?? renderChangeRequestBody({ issue, runDir, reviewPath });
  const targetBranch = options.targetBranch ?? repository.defaultBranch ?? config.git?.default_branch ?? "main";
  const draft = options.ready ? false : options.draft ?? true;
  if (options.dryRun) {
    printIssuePrDryRun({
      id,
      title,
      body,
      sourceBranch: branch,
      targetBranch,
      draft,
      upstream
    });
    return null;
  }
  const changeRequest = await adapter.createChangeRequest({
    title,
    body,
    sourceBranch: branch,
    targetBranch,
    draft
  });

  const prReport = renderIssuePrReport({
    issue,
    changeRequest,
    branch,
    targetBranch,
    upstream,
    draft
  });
  fs.writeFileSync(path.join(runDir, "pr.md"), prReport, "utf8");
  writeJson(path.join(runDir, "metadata.json"), {
    ...metadata,
    status: "issue-pr-created",
    changeRequestId: changeRequest.id,
    changeRequestUrl: changeRequest.url,
    changeRequestDraft: draft,
    prCreatedAt: new Date().toISOString()
  });

  const currentPath = path.join(PROTOCOL_DIR, "state", "current.json");
  const current = readJsonIfExists(currentPath) ?? {};
  writeJson(currentPath, {
    ...current,
    status: "issue-pr-created",
    currentRun: path.basename(runDir),
    currentPhase: "pr",
    activeIssue: id,
    branch,
    changeRequest: changeRequest.id,
    nextCommand: "pipi-flow status",
    updatedAt: new Date().toISOString()
  });

  console.log(`Change request created: #${changeRequest.id} ${changeRequest.title}`);
  console.log(`URL: ${changeRequest.url}`);
  console.log(`Evidence: ${path.join(runDir, "pr.md")}`);
  console.log("Next: pipi-flow status");
  return changeRequest;
}

async function issueMerge(issueId, options = {}) {
  const id = normalizeIssueId(issueId);
  ensureProtocolDirs();
  const root = process.cwd();
  const config = readConfig();
  const gitInfo = inspectGit(root);
  if (!gitInfo.inside) {
    throw new Error("issue merge must run inside a Git worktree.");
  }

  const runDir = findIssueRunDir(id);
  const metadataPath = path.join(runDir, "metadata.json");
  const metadata = readJsonIfExists(metadataPath) ?? {};
  if (!metadata.changeRequestId) {
    throw new Error(`Missing change request. Run: pipi-flow issue pr ${id}`);
  }

  const branch = metadata.branch ?? gitInfo.branch;
  if (businessWorktreeStatus(root)) {
    throw new Error("Refusing to merge with dirty business files. Commit, stash, or clean them first.");
  }

  const adapter = createForgeAdapter(config);
  const changeRequest = await adapter.getChangeRequest(metadata.changeRequestId);
  if (changeRequest.state && changeRequest.state !== "open") {
    throw new Error(`Change request #${changeRequest.id} is ${changeRequest.state}; refusing to merge.`);
  }
  if (changeRequest.draft && !options.allowDraft) {
    throw new Error(`Change request #${changeRequest.id} is draft. Mark it ready or pass --allow-draft.`);
  }

  const checks = options.ignoreChecks ? [] : await adapter.getChecks(branch);
  if (!options.ignoreChecks) {
    assertChecksPassed(checks);
  }

  const method = normalizeMergeMethod(options.method ?? config.workflow?.merge_method ?? "squash");
  if (options.dryRun) {
    printIssueMergeDryRun({
      changeRequest,
      branch,
      method,
      checks,
      deleteBranch: Boolean(options.deleteBranch),
      ignoreChecks: Boolean(options.ignoreChecks)
    });
    return;
  }
  const result = await adapter.mergeChangeRequest(changeRequest.id, {
    method,
    title: `Merge #${changeRequest.id}: ${changeRequest.title}`
  });
  const deleteBranchResult = options.deleteBranch ? deleteRemoteBranch(config, branch, root) : null;

  const report = renderIssueMergeReport({
    issueId: id,
    changeRequest,
    method,
    result,
    checks,
    deleteBranchResult
  });
  fs.writeFileSync(path.join(runDir, "merge.md"), report, "utf8");
  writeJson(metadataPath, {
    ...metadata,
    status: "issue-merged",
    mergeMethod: method,
    mergeSha: result.sha ?? null,
    mergedAt: new Date().toISOString(),
    branchDeleted: deleteBranchResult?.ok ?? false
  });

  const currentPath = path.join(PROTOCOL_DIR, "state", "current.json");
  const current = readJsonIfExists(currentPath) ?? {};
  writeJson(currentPath, {
    ...current,
    status: "issue-merged",
    currentRun: path.basename(runDir),
    currentPhase: "merge",
    activeIssue: id,
    branch,
    changeRequest: changeRequest.id,
    nextCommand: "pipi-flow status",
    updatedAt: new Date().toISOString()
  });

  console.log(`Merged change request #${changeRequest.id} with ${method}.`);
  if (result.sha) console.log(`Merge SHA: ${result.sha}`);
  if (deleteBranchResult) {
    console.log(`Remote branch delete: ${deleteBranchResult.ok ? "deleted" : "failed"}`);
  }
  console.log(`Evidence: ${path.join(runDir, "merge.md")}`);
  console.log("Next: pipi-flow status");
}

function renderSyncReport({ repository, capabilities, issues, changeRequests }) {
  return `# Forge Sync

## Repository

- Provider: ${repository.provider}
- Name: ${repository.fullName}
- Default branch: ${repository.defaultBranch}
- URL: ${repository.webUrl}

## Capabilities

\`\`\`json
${JSON.stringify(capabilities, null, 2)}
\`\`\`

## Open Issues

${issues.length ? issues.map((issue) => `- #${issue.id} ${issue.title} (${issue.url})`).join("\n") : "- None"}

## Open Change Requests

${changeRequests.length ? changeRequests.map((cr) => `- #${cr.id} ${cr.title} (${cr.url})`).join("\n") : "- None"}

## Next

- Review this evidence before enabling code-changing lanes.
`;
}

function renderIssueFixReport({ repository, issue, branch, gitInfo }) {
  return `# Issue Fix

## Repository

- Provider: ${repository.provider}
- Name: ${repository.fullName}
- Default branch: ${repository.defaultBranch}
- URL: ${repository.webUrl}

## Issue

- ID: #${issue.id}
- Title: ${issue.title}
- State: ${issue.state}
- Labels: ${issue.labels.length ? issue.labels.join(", ") : "none"}
- URL: ${issue.url}
- Updated: ${issue.updatedAt ?? "unknown"}

## Git Safety

- Starting branch: ${gitInfo.branch ?? "unknown"}
- Starting head: ${gitInfo.head ?? "unknown"}
- Fix branch: ${branch}

## Issue Body

${issue.body?.trim() || "_No issue body provided._"}
`;
}

function renderAgentInstructions({ repository, issue, branch, runDir }) {
  return `# Pipi Flow Issue Fix Agent

You are fixing issue #${issue.id} in ${repository.fullName}.

## Objective

${issue.title}

${issue.body?.trim() || "_No issue body provided._"}

## Working Branch

${branch}

## Rules

1. Stay on the working branch. Do not merge, push, or edit protected branches.
2. Keep the change focused on issue #${issue.id}.
3. Inspect the codebase before editing.
4. Run the smallest useful validation command before finishing.
5. Do not modify \`.pipi-flow/\` except for evidence created by Pipi Flow commands.
6. After implementation, run \`pipi-flow issue review ${issue.id}\`.

## Evidence

- Issue evidence: ${path.join(runDir, "issue.md")}
- Review command: pipi-flow issue review ${issue.id}
`;
}

function renderIssueReview({ issueId, gitInfo, statusShort, diffStat, diff }) {
  return `# Issue Review

## Issue

- ID: #${issueId}

## Git

- Branch: ${gitInfo.branch ?? "unknown"}
- Head: ${gitInfo.head ?? "unknown"}

## Status

\`\`\`text
${statusShort.trim() || "clean"}
\`\`\`

## Diff Stat

\`\`\`text
${diffStat.trim() || "No tracked file diff."}
\`\`\`

## Diff

\`\`\`diff
${diff.trim() || "No tracked file diff."}
\`\`\`
`;
}

function renderAgentRunReport({ issueId, command, checkCommand, maxAttempts, attempts, ok }) {
  const status = ok ? (checkCommand ? "passed" : "executed") : "failed";
  const sections = attempts
    .map(
      (attempt) => `## Attempt ${attempt.attempt}

### Agent

- Exit code: ${attempt.agent.exitCode}

\`\`\`text
${attempt.agent.output.trim() || "(no output)"}
\`\`\`

${attempt.check ? `### Check

- Command: ${checkCommand}
- Exit code: ${attempt.check.exitCode}

\`\`\`text
${attempt.check.output.trim() || "(no output)"}
\`\`\`
` : ""}
`
    )
    .join("\n");

  return `# Agent Run

## Issue

- ID: #${issueId}

## Command

\`\`\`text
${command}
\`\`\`

## Check

\`\`\`text
${checkCommand ?? "none"}
\`\`\`

## Result

- Status: ${status}
- Attempts: ${attempts.length} / ${maxAttempts}

${sections}`;
}

function renderChangeRequestBody({ issue, runDir, reviewPath }) {
  return `## Summary

Fixes #${issue.id}: ${issue.title}

## Pipi Flow Evidence

- Issue evidence: ${path.join(runDir, "issue.md")}
- Review evidence: ${reviewPath}

## Safety

- Created from a Pipi Flow issue repair lane.
- Please review the diff and validation evidence before merging.
`;
}

function renderIssuePrReport({ issue, changeRequest, branch, targetBranch, upstream, draft }) {
  return `# Issue Change Request

## Issue

- ID: #${issue.id}
- Title: ${issue.title}

## Change Request

- ID: #${changeRequest.id}
- Title: ${changeRequest.title}
- URL: ${changeRequest.url}
- Draft: ${draft}

## Branches

- Source: ${branch}
- Target: ${targetBranch}
- Upstream: ${upstream}
`;
}

function renderIssueCommitReport({ issueId, message, sha, files }) {
  return `# Issue Commit

## Issue

- ID: #${issueId}

## Commit

- SHA: ${sha}
- Message: ${message}

## Files

${files.length ? files.map((file) => `- ${file}`).join("\n") : "- None"}
`;
}

function renderIssueMergeReport({ issueId, changeRequest, method, result, checks, deleteBranchResult }) {
  return `# Issue Merge

## Issue

- ID: #${issueId}

## Change Request

- ID: #${changeRequest.id}
- Title: ${changeRequest.title}
- URL: ${changeRequest.url}

## Merge

- Method: ${method}
- SHA: ${result.sha ?? "unknown"}
- Message: ${result.message || "merged"}

## Checks

${checks.length ? checks.map((check) => `- ${check.name}: ${check.status}${check.url ? ` (${check.url})` : ""}`).join("\n") : "- No checks reported."}

## Branch Cleanup

${deleteBranchResult ? `- Remote branch delete: ${deleteBranchResult.ok ? "deleted" : `failed (${deleteBranchResult.output.trim() || "unknown error"})`}` : "- Not requested."}
`;
}

function printIssuePrDryRun({ id, title, body, sourceBranch, targetBranch, draft, upstream }) {
  console.log(`Dry run: issue pr preview for #${id}`);
  console.log(`Would create change request: ${draft ? "draft" : "ready"}`);
  console.log(`Title: ${title}`);
  console.log(`Source branch: ${sourceBranch}`);
  console.log(`Target branch: ${targetBranch}`);
  console.log(`Upstream: ${upstream}`);
  console.log(`Body bytes: ${Buffer.byteLength(body, "utf8")}`);
  console.log("No changes made.");
}

function printIssueMergeDryRun({ changeRequest, branch, method, checks, deleteBranch, ignoreChecks }) {
  console.log(`Dry run: issue merge preview for change request #${changeRequest.id}`);
  console.log(`Title: ${changeRequest.title}`);
  console.log(`URL: ${changeRequest.url}`);
  console.log(`Source branch: ${branch}`);
  console.log(`Target branch: ${changeRequest.targetBranch ?? "unknown"}`);
  console.log(`Method: ${method}`);
  console.log(`Checks: ${ignoreChecks ? "ignored" : checks.length ? "passing" : "none reported"}`);
  if (!ignoreChecks && checks.length) {
    for (const check of checks) {
      console.log(`- ${check.name}: ${check.status}${check.url ? ` (${check.url})` : ""}`);
    }
  }
  console.log(`Would delete remote branch: ${deleteBranch ? "yes" : "no"}`);
  console.log("No changes made.");
}

function printSchedulerDryRunDetails({ scheduler, baseBranch, processed, skipped, failures }) {
  console.log("Dry run: scheduler preview");
  console.log(`Base branch: ${baseBranch}`);
  console.log(`Label: ${scheduler.label || "all"}`);
  console.log(`Limit: ${scheduler.limit}`);
  console.log(`Would run agent: yes`);
  console.log(`Would ship: ${scheduler.autoShip || scheduler.autoMerge ? "yes" : "no"}`);
  console.log(`Would merge: ${scheduler.autoMerge ? "yes" : "no"}`);
  if (processed.length) {
    console.log("Issues:");
    for (const item of processed) {
      console.log(`- #${item.issue.id} ${item.issue.title}: ${item.status} on ${item.branch}`);
    }
  }
  if (skipped.length) {
    console.log("Skipped:");
    for (const item of skipped) {
      console.log(`- #${item.issue.id} ${item.issue.title}: ${item.reason}`);
    }
  }
  if (failures.length) {
    console.log("Blocking conditions:");
    for (const item of failures) {
      console.log(`- ${item.error}`);
    }
  }
  console.log("No changes made.");
}

function renderSchedulerReport({ source, repository, scheduler, baseBranch, candidates, selected, processed, skipped, failures }) {
  return `# Issue Scheduler

## Source

- Command: ${source}
- Repository: ${repository.fullName}
- Base branch: ${baseBranch}
- Label: ${scheduler.label || "all"}
- Limit: ${scheduler.limit}
- Auto ship: ${scheduler.autoShip}
- Auto merge: ${scheduler.autoMerge}
- Ready change request: ${scheduler.ready || scheduler.autoMerge}
- Merge method: ${scheduler.mergeMethod}

## Scan

- Matching issues: ${candidates.length}
- Selected issues: ${selected.length}
- Processed issues: ${processed.length}
- Skipped issues: ${skipped.length}
- Failed issues: ${failures.length}

## Processed

${processed.length ? processed.map((item) => `- #${item.issue.id} ${item.issue.title}: ${item.status}${item.changeRequestUrl ? ` (${item.changeRequestUrl})` : ""}`).join("\n") : "- None"}

## Skipped

${skipped.length ? skipped.map((item) => `- #${item.issue.id} ${item.issue.title}: ${item.reason}`).join("\n") : "- None"}

## Failures

${failures.length ? failures.map((item) => `- #${item.issue.id} ${item.issue.title}: ${item.error}`).join("\n") : "- None"}
`;
}

function commitBusinessChanges({ root, issueId, runDir, metadata, message, required }) {
  stageBusinessChanges(root);
  const files = stagedBusinessFiles(root);
  if (!files.length) {
    if (required) {
      throw new Error("No business changes to commit outside .pipi-flow.");
    }
    return null;
  }

  git(["commit", "-m", message], root);
  const sha = git(["rev-parse", "--short", "HEAD"], root).trim();
  fs.writeFileSync(
    path.join(runDir, "commit.md"),
    renderIssueCommitReport({ issueId, message, sha, files, metadata }),
    "utf8"
  );
  return { sha, files };
}

function stageBusinessChanges(root) {
  git(["add", "--all", "--", ".", ":(exclude).pipi-flow"], root);
  git(["reset", "-q", "--", ".pipi-flow"], root, { allowFailure: true });
}

function stagedBusinessFiles(root) {
  return git(["diff", "--cached", "--name-only"], root)
    .split(/\r?\n/)
    .filter(Boolean)
    .filter((file) => !file.replace(/\\/g, "/").startsWith(".pipi-flow/"));
}

function hasBusinessChanges(root) {
  return Boolean(businessWorktreeStatus(root));
}

function businessWorktreeStatus(root) {
  return git(["status", "--short"], root, { allowFailure: true })
    .split(/\r?\n/)
    .filter(Boolean)
    .filter((line) => !statusPath(line).startsWith(".pipi-flow/"))
    .join("\n");
}

function businessWorktreeFiles(root) {
  return businessWorktreeStatus(root)
    .split(/\r?\n/)
    .filter(Boolean)
    .map(statusPath);
}

function defaultCommitMessage(issueId, metadata) {
  const title = metadata.issueTitle ? `: ${metadata.issueTitle}` : "";
  return `fix: resolve issue ${issueId}${title}`;
}

function assertOnIssueBranch(command, gitInfo, branch) {
  if (!gitInfo.branch || gitInfo.branch !== branch) {
    throw new Error(`${command} must run on the fix branch: ${branch}`);
  }
}

function normalizeMergeMethod(method) {
  if (!["merge", "squash", "rebase"].includes(method)) {
    throw new Error(`Unsupported merge method: ${method}`);
  }
  return method;
}

function assertChecksPassed(checks) {
  const failing = checks.filter((check) => !isPassingCheckStatus(check.status));
  if (failing.length) {
    throw new Error(
      `Refusing to merge because checks are not passing: ${failing
        .map((check) => `${check.name}=${check.status}`)
        .join(", ")}. Pass --ignore-checks to override.`
    );
  }
}

function isPassingCheckStatus(status) {
  return ["success", "successful", "passed", "passing", "ok", "neutral", "skipped"].includes(
    String(status ?? "").toLowerCase()
  );
}

function deleteRemoteBranch(config, branch, root) {
  const remote = config.git?.remote ?? "origin";
  try {
    const output = git(["push", remote, "--delete", branch], root);
    return { ok: true, output };
  } catch (error) {
    return {
      ok: false,
      output: `${error.stdout ?? ""}${error.stderr ?? ""}` || error.message
    };
  }
}

function resolveSchedulerRunOptions(config, options) {
  const scheduler = config.scheduler ?? {};
  const limit = parsePositiveInteger(options.limit ?? scheduler.limit ?? "1", "--limit");
  const autoShip = resolveBooleanFlagPair(options, "autoShip", "noShip", scheduler.auto_ship ?? scheduler.autoShip ?? true);
  const autoMerge = resolveBooleanFlagPair(
    options,
    "autoMerge",
    "noMerge",
    scheduler.auto_merge ?? scheduler.autoMerge ?? false
  );
  const ready = resolveBooleanValue(options.ready ?? scheduler.ready ?? scheduler.ready_change_requests ?? scheduler.readyChangeRequests, false);
  const draft = Boolean(options.draft);
  if (ready && draft) {
    throw new Error("Use either --ready or --draft, not both.");
  }
  if (autoMerge && draft && !options.allowDraft) {
    throw new Error("Automatic merge needs a ready change request. Use --ready or remove --draft.");
  }
  if (!autoShip && !autoMerge && limit > 1) {
    throw new Error("Processing multiple issues requires auto ship. Pass --auto-ship or lower --limit to 1.");
  }

  return {
    label: normalizeSchedulerLabel(options.label ?? scheduler.issue_label ?? scheduler.issueLabel ?? scheduler.label ?? "pipi-flow:fix"),
    limit,
    command: options.command,
    agent: options.agent,
    check: options.check,
    maxAttempts: options.maxAttempts ?? scheduler.max_attempts ?? scheduler.maxAttempts ?? "1",
    autoShip,
    autoMerge,
    ready: autoMerge ? true : ready,
    draft,
    dryRun: Boolean(options.dryRun),
    targetBranch: options.targetBranch,
    mergeMethod: normalizeMergeMethod(options.method ?? scheduler.merge_method ?? scheduler.mergeMethod ?? config.workflow?.merge_method ?? "squash"),
    deleteBranch: resolveBooleanValue(options.deleteBranch ?? scheduler.delete_branch ?? scheduler.deleteBranch, false),
    ignoreChecks: resolveBooleanValue(options.ignoreChecks ?? scheduler.ignore_checks ?? scheduler.ignoreChecks, false),
    allowDraft: resolveBooleanValue(options.allowDraft ?? scheduler.allow_draft ?? scheduler.allowDraft, false),
    allowDirty: resolveBooleanValue(options.allowDirty ?? scheduler.allow_dirty ?? scheduler.allowDirty, false),
    continueOnError: resolveBooleanValue(options.continueOnError ?? scheduler.continue_on_error ?? scheduler.continueOnError, false)
  };
}

function schedulerIssueRunOptions(scheduler) {
  return {
    ...(scheduler.command ? { command: scheduler.command } : {}),
    ...(scheduler.agent ? { agent: scheduler.agent } : {}),
    ...(scheduler.check !== undefined ? { check: scheduler.check } : {}),
    maxAttempts: String(scheduler.maxAttempts)
  };
}

function schedulerIssueShipOptions(scheduler) {
  return {
    ...(scheduler.targetBranch ? { targetBranch: scheduler.targetBranch } : {}),
    ready: scheduler.ready,
    ...(scheduler.draft && !scheduler.autoMerge ? { draft: true } : {})
  };
}

function schedulerIssueMergeOptions(scheduler) {
  return {
    method: scheduler.mergeMethod,
    deleteBranch: scheduler.deleteBranch,
    ignoreChecks: scheduler.ignoreChecks,
    allowDraft: scheduler.allowDraft
  };
}

function resolveBooleanFlagPair(options, trueKey, falseKey, fallback) {
  if (options[trueKey] && options[falseKey]) {
    throw new Error(`Use either --${kebabCase(trueKey)} or --${kebabCase(falseKey)}, not both.`);
  }
  if (options[trueKey]) return true;
  if (options[falseKey]) return false;
  return resolveBooleanValue(fallback, false);
}

function resolveBooleanValue(value, fallback) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === "boolean") return value;
  const normalized = String(value).trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "off", ""].includes(normalized)) return false;
  throw new Error(`Invalid boolean value: ${value}`);
}

function normalizeSchedulerLabel(value) {
  const label = String(value ?? "").trim();
  if (!label || label.toLowerCase() === "all" || label === "*") return "";
  return label;
}

function matchesSchedulerLabel(issue, label) {
  if (!label) return true;
  const expected = label.toLowerCase();
  return (issue.labels ?? []).some((item) => String(item).toLowerCase() === expected);
}

function resolveSchedulerBaseBranch(config, gitInfo, root) {
  const current = gitInfo.branch;
  const desired = config.git?.default_branch ?? "main";
  if (localBranchExists(desired, root)) return desired;
  if (current && !isAutomationBranch(config, current)) return current;

  const remote = config.git?.remote ?? "origin";
  const remoteRef = `${remote}/${desired}`;
  const hasRemoteDefault = git(["rev-parse", "--verify", `refs/remotes/${remoteRef}`], root, {
    allowFailure: true
  }).trim();
  if (hasRemoteDefault) {
    git(["switch", "-c", desired, "--track", remoteRef], root);
    return desired;
  }

  throw new Error(
    `Cannot find a safe scheduler base branch. Create local branch ${desired} or run from a non-automation branch.`
  );
}

function previewSchedulerBaseBranch(config, gitInfo, root) {
  const current = gitInfo.branch;
  const desired = config.git?.default_branch ?? "main";
  if (localBranchExists(desired, root)) return desired;
  if (current && !isAutomationBranch(config, current)) return current;

  const remote = config.git?.remote ?? "origin";
  const remoteRef = `${remote}/${desired}`;
  const hasRemoteDefault = git(["rev-parse", "--verify", `refs/remotes/${remoteRef}`], root, {
    allowFailure: true
  }).trim();
  if (hasRemoteDefault) return `${desired} (would track ${remoteRef})`;
  return `${desired} (missing)`;
}

function switchToSchedulerBaseBranch(root, branch) {
  const current = git(["branch", "--show-current"], root, { allowFailure: true }).trim();
  if (current === branch) return;
  if (businessWorktreeStatus(root)) {
    throw new Error(`Cannot switch back to ${branch} with dirty business files.`);
  }
  git(["switch", branch], root);
}

function localBranchExists(branch, root) {
  return Boolean(git(["branch", "--list", branch], root, { allowFailure: true }).trim());
}

function isAutomationBranch(config, branch) {
  const prefix = config.git?.automation_branch_prefix ?? "pipi-flow/";
  return branch.startsWith(prefix);
}

function acquireIssueLock(root, issue, branch) {
  const lockPath = path.join(root, PROTOCOL_DIR, "locks", `issue-${issue.id}.json`);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const lock = {
    issueId: issue.id,
    issueTitle: issue.title,
    branch,
    pid: process.pid,
    createdAt: new Date().toISOString()
  };
  try {
    fs.writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    return { acquired: true, path: lockPath };
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    return { acquired: false, path: lockPath };
  }
}

function releaseIssueLock(lock) {
  if (lock?.acquired) {
    fs.rmSync(lock.path, { force: true });
  }
}

function printSchedulerSummary(result) {
  console.log(`Issue scheduler scanned ${result.candidates.length} matching issue(s).`);
  console.log(`Selected: ${result.selected.length}`);
  console.log(`Processed: ${result.processed.length}`);
  console.log(`Skipped: ${result.skipped.length}`);
  console.log(`Failed: ${result.failures.length}`);
  if (result.reportPath) {
    console.log(`Evidence: ${result.reportPath}`);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveAgentCommand(config, options) {
  if (options.command) return options.command;
  const candidates = options.agent
    ? [options.agent]
    : [
        config.runtime?.automation,
        config.agent?.default,
        config.agent?.default_agent,
        config.agent?.defaultAgent
      ].filter(Boolean);
  if (!candidates.length) {
    throw new Error(
      "Missing agent command. Pass --command COMMAND, pass --agent NAME, set [runtime].automation, or set [agent].default in config.toml."
    );
  }

  for (const agentName of unique(candidates)) {
    const configured =
      config.agent?.commands?.[agentName] ??
      config.agent?.[agentName]?.command ??
      config.agents?.[agentName]?.command;
    if (configured) return configured;
  }

  throw new Error(`No configured command for agent: ${unique(candidates).join(", ")}`);
}

function resolveSetupAgent(options) {
  const name = normalizeAgentName(options.agent ?? options.runtime ?? detectPreferredAgent());
  if (options.agentCommand) {
    return singleSetupAgent(name, options.agentCommand);
  }
  if (name === "claude") {
    const executable = commandExists("claude") ? "claude" : "npx -y @anthropic-ai/claude-code";
    return {
      interactiveName: "claude",
      automationName: "claude-auto",
      defaultName: "claude-auto",
      commands: [
        {
          name: "claude",
          command: defaultClaudeCommand(executable, "supervised")
        },
        {
          name: "claude-auto",
          command: defaultClaudeCommand(executable, "automation")
        }
      ]
    };
  }
  return singleSetupAgent(name, defaultAgentCommand(name));
}

function normalizeAgentName(name) {
  const normalized = String(name ?? "").trim().toLowerCase();
  if (!normalized) {
    throw new Error("Missing setup agent. Pass --runtime codex|claude or --agent NAME.");
  }
  if (!/^[a-z][a-z0-9_-]*$/.test(normalized)) {
    throw new Error(`Invalid agent name: ${name}`);
  }
  return normalized;
}

function detectPreferredAgent() {
  if (commandExists("codex")) return "codex";
  if (commandExists("claude")) return "claude";
  return "codex";
}

function defaultAgentCommand(agentName) {
  const prompt = `Read and follow the Pipi Flow issue repair instructions in {instructions}.`;
  if (agentName === "codex") {
    const executable = commandExists("codex") ? "codex" : "npx -y @openai/codex";
    return `${executable} exec --sandbox workspace-write --ask-for-approval never --cd . "${prompt}"`;
  }
  if (agentName === "claude-auto") {
    const executable = commandExists("claude") ? "claude" : "npx -y @anthropic-ai/claude-code";
    return defaultClaudeCommand(executable, "automation");
  }
  if (agentName === "claude") {
    const executable = commandExists("claude") ? "claude" : "npx -y @anthropic-ai/claude-code";
    return defaultClaudeCommand(executable, "supervised");
  }
  throw new Error(`Missing command for custom agent ${agentName}. Pass --agent-command COMMAND.`);
}

function singleSetupAgent(name, command) {
  return {
    interactiveName: name,
    automationName: name,
    defaultName: name,
    commands: [{ name, command }]
  };
}

function defaultClaudeCommand(executable, mode) {
  const prompt = `Read and follow the Pipi Flow issue repair instructions in {instructions}.`;
  if (mode === "automation") {
    return `${executable} -p --dangerously-skip-permissions "${prompt}"`;
  }
  return `${executable} -p --permission-mode acceptEdits "${prompt}"`;
}

function unique(values) {
  return [...new Set(values)];
}

function commandExists(command) {
  try {
    execSync(process.platform === "win32" ? `where ${command}` : `command -v ${command}`, {
      stdio: "ignore"
    });
    return true;
  } catch {
    return false;
  }
}

function upsertAgentConfiguration(source, { agent, checkCommand, force }) {
  let updated = source.trimEnd();
  updated = upsertTomlValue(updated, "runtime", "interactive", agent.interactiveName, { force });
  updated = upsertTomlValue(updated, "runtime", "automation", agent.automationName, { force });
  updated = upsertTomlValue(updated, "agent", "default", agent.defaultName, { force });
  if (checkCommand) {
    updated = upsertTomlValue(updated, "agent", "check_command", checkCommand, { force });
  }
  for (const command of agent.commands) {
    updated = upsertTomlValue(updated, "agent.commands", command.name, command.command, { force });
  }
  return `${updated}\n`;
}

function upsertInferredConfiguration(source, inferred, { force }) {
  const config = parseTomlSubset(source);
  const provider = inferred.provider ?? config.forge?.provider ?? "github";
  const tokenEnv = inferred.tokenEnv ?? config.forge?.auth?.token_env ?? (provider === "github" ? "GITHUB_TOKEN" : "GITEA_TOKEN");
  const authMethod = inferred.authMethod ?? config.forge?.auth?.method ?? (provider === "github" ? "oauth" : "env");
  const values = [
    ["git", "remote", inferred.remote ?? "origin", config.git?.remote],
    ["git", "default_branch", inferred.defaultBranch, config.git?.default_branch],
    ["forge", "provider", inferred.provider, config.forge?.provider],
    ["forge", "base_url", inferred.baseUrl, config.forge?.base_url],
    ["forge", "owner", inferred.owner, config.forge?.owner],
    ["forge", "repo", inferred.repo, config.forge?.repo],
    ["forge.auth", "method", authMethod, config.forge?.auth?.method],
    ["forge.auth", "token_env", tokenEnv, config.forge?.auth?.token_env]
  ];

  let updated = source.trimEnd();
  for (const [section, key, value, current] of values) {
    if (value === undefined || value === null || value === "") continue;
    if (force || shouldFillConfigValue(current, key)) {
      updated = upsertTomlValue(updated, section, key, value, { force: true });
    }
  }
  return `${updated}\n`;
}

function shouldFillConfigValue(value, key) {
  if (value === undefined || value === null || value === "") return true;
  const normalized = String(value).trim();
  if (key === "owner" && normalized === "OWNER") return true;
  if (key === "repo" && normalized === "REPO") return true;
  return false;
}

function upsertTomlValue(source, sectionName, key, value, { force }) {
  const section = findTomlSection(source, sectionName);
  const line = `${key} = "${escapeTomlString(value)}"`;
  if (!section) {
    return `${source}\n\n[${sectionName}]\n${line}`;
  }

  const sectionBody = source.slice(section.bodyStart, section.bodyEnd);
  const keyPattern = new RegExp(`(^|\\r?\\n)(\\s*${escapeRegExp(key)}\\s*=\\s*.*)(?=\\r?\\n|$)`);
  const match = sectionBody.match(keyPattern);
  if (match) {
    if (!force) return source;
    const replacement = `${match[1]}${line}`;
    return `${source.slice(0, section.bodyStart)}${sectionBody.replace(keyPattern, replacement)}${source.slice(section.bodyEnd)}`;
  }

  const insertion = sectionBody.endsWith("\n") || sectionBody.endsWith("\r\n") ? line : `\n${line}`;
  return `${source.slice(0, section.bodyEnd)}${insertion}${source.slice(section.bodyEnd)}`;
}

function findTomlSection(source, sectionName) {
  const headerPattern = new RegExp(`(^|\\r?\\n)\\[${escapeRegExp(sectionName)}\\]\\s*(?=\\r?\\n|$)`, "g");
  const match = headerPattern.exec(source);
  if (!match) return null;
  const headerStart = match.index + match[1].length;
  const bodyStart = headerPattern.lastIndex;
  const nextSectionPattern = /\r?\n\[[^\]]+\]\s*(?=\r?\n|$)/g;
  nextSectionPattern.lastIndex = bodyStart;
  const next = nextSectionPattern.exec(source);
  return {
    headerStart,
    bodyStart,
    bodyEnd: next ? next.index : source.length
  };
}

function escapeTomlString(value) {
  return String(value)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function kebabCase(value) {
  return String(value).replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);
}

function resolveCheckCommand(config, options) {
  const command = options.check ?? config.agent?.check_command ?? config.agent?.checkCommand ?? null;
  if (typeof command === "string" && command.trim() === "") return null;
  return command;
}

function expandAgentCommand(command, { issueId, issueTitle, branch, runDir }) {
  const replacements = {
    "{issue}": String(issueId),
    "{issueId}": String(issueId),
    "{title}": issueTitle,
    "{branch}": branch,
    "{runDir}": path.resolve(runDir),
    "{instructions}": path.resolve(runDir, "agent.md")
  };
  let expanded = command;
  for (const [token, value] of Object.entries(replacements)) {
    expanded = expanded.split(token).join(value);
  }
  return expanded;
}

function parsePositiveInteger(value, label) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`${label} must be a positive integer.`);
  }
  return parsed;
}

function runAgentLoop({ root, runDir, issueId, issueTitle, branch, command, checkCommand, maxAttempts }) {
  const attempts = [];
  let lastCheckOutput = "";

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const agent = runShellCommand(command, {
      root,
      env: agentEnv({ runDir, issueId, issueTitle, branch, attempt, lastCheckOutput })
    });
    fs.writeFileSync(path.join(runDir, `agent-attempt-${attempt}.txt`), agent.output || "(no output)\n", "utf8");

    const result = { attempt, agent };
    if (agent.ok && checkCommand) {
      const check = runShellCommand(checkCommand, {
        root,
        env: agentEnv({ runDir, issueId, issueTitle, branch, attempt, lastCheckOutput })
      });
      result.check = check;
      fs.writeFileSync(path.join(runDir, `check-attempt-${attempt}.txt`), check.output || "(no output)\n", "utf8");
      lastCheckOutput = check.output;
      attempts.push(result);
      if (check.ok) {
        return finishAgentLoop({ issueId, command, checkCommand, maxAttempts, attempts, runDir, ok: true });
      }
      continue;
    }

    attempts.push(result);
    if (agent.ok && !checkCommand) {
      return finishAgentLoop({ issueId, command, checkCommand, maxAttempts, attempts, runDir, ok: true });
    }
  }

  return finishAgentLoop({ issueId, command, checkCommand, maxAttempts, attempts, runDir, ok: false });
}

function finishAgentLoop({ issueId, command, checkCommand, maxAttempts, attempts, runDir, ok }) {
  const report = renderAgentRunReport({
    issueId,
    command,
    checkCommand,
    maxAttempts,
    attempts,
    ok
  });
  fs.writeFileSync(path.join(runDir, "agent-run.md"), report, "utf8");
  return {
    ok,
    status: ok ? (checkCommand ? "issue-run-passed" : "issue-run-executed") : "issue-run-failed",
    attempts
  };
}

function runShellCommand(command, { root, env }) {
  try {
    const output = execSync(command, {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        ...env
      }
    });
    return {
      ok: true,
      exitCode: 0,
      output: output || ""
    };
  } catch (error) {
    return {
      ok: false,
      exitCode: error.status ?? 1,
      output: `${error.stdout ?? ""}${error.stderr ?? ""}` || error.message
    };
  }
}

function agentEnv({ runDir, issueId, issueTitle, branch, attempt, lastCheckOutput }) {
  return {
    PIPI_FLOW_RUN_DIR: path.resolve(runDir),
    PIPI_FLOW_ISSUE_ID: String(issueId),
    PIPI_FLOW_ISSUE_TITLE: issueTitle,
    PIPI_FLOW_FIX_BRANCH: branch,
    PIPI_FLOW_AGENT_INSTRUCTIONS: path.resolve(runDir, "agent.md"),
    PIPI_FLOW_AGENT_ATTEMPT: String(attempt),
    PIPI_FLOW_LAST_CHECK_OUTPUT: lastCheckOutput
  };
}

async function resolveInitOptions(options) {
  const remoteName = options.remote ?? "origin";
  const remoteUrl = git(["remote", "get-url", remoteName], process.cwd(), { allowFailure: true }).trim();
  const defaultBranch = options.defaultBranch ?? inferDefaultBranch(remoteName, process.cwd());
  if (!remoteUrl) return { ...options, ...(defaultBranch ? { defaultBranch } : {}) };

  const inferred = inferForgeFromRemoteUrl(remoteUrl, options.provider);
  if (!inferred) return { ...options, ...(defaultBranch ? { defaultBranch } : {}) };
  if (!options.provider && !inferred.provider) {
    const detected = await detectForgeProvider(inferred);
    if (detected) {
      inferred.provider = detected;
    } else {
      throw new Error(
        `Could not infer forge provider from ${remoteName} remote host ${inferred.host}. ` +
          "Pass --provider gitea or --provider forgejo."
      );
    }
  }

  const { host, ...inferredOptions } = inferred;
  return { ...inferredOptions, ...(defaultBranch ? { defaultBranch } : {}), ...options };
}

async function tryResolveInitOptions(options) {
  try {
    return await resolveInitOptions(options);
  } catch {
    return null;
  }
}

function inferDefaultBranch(remoteName, root) {
  const symbolic = git(["symbolic-ref", "--quiet", "--short", `refs/remotes/${remoteName}/HEAD`], root, {
    allowFailure: true
  }).trim();
  if (symbolic) {
    const prefix = `${remoteName}/`;
    return symbolic.startsWith(prefix) ? symbolic.slice(prefix.length) : symbolic;
  }

  const current = git(["branch", "--show-current"], root, { allowFailure: true }).trim();
  return current || null;
}

async function detectForgeProvider(inferred) {
  if (!inferred?.baseUrl) return null;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    try {
      const response = await fetch(`${inferred.baseUrl.replace(/\/$/, "")}/api/v1/version`, {
        headers: { Accept: "application/json" },
        signal: controller.signal
      });
      if (!response.ok) return null;
      const body = await response.json().catch(() => null);
      return body?.version ? "gitea" : null;
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    return null;
  }
}

function initOptionNames() {
  return ["provider", "baseUrl", "owner", "repo", "tokenEnv", "remote", "defaultBranch", ...authOptionNames()];
}

function authOptionNames() {
  return ["authMethod", "clientIdEnv", "clientSecretEnv", "tokenUrl", "deviceCodeUrl", "scope", "apiScheme"];
}

function schedulerOptionNames() {
  return [
    "label",
    "limit",
    "command",
    "agent",
    "check",
    "maxAttempts",
    "autoShip",
    "noShip",
    "ready",
    "draft",
    "targetBranch",
    "autoMerge",
    "noMerge",
    "method",
    "deleteBranch",
    "ignoreChecks",
    "allowDraft",
    "allowDirty",
    "continueOnError",
    "dryRun"
  ];
}

function schedulerFlagNames() {
  return [
    "autoShip",
    "noShip",
    "ready",
    "draft",
    "autoMerge",
    "noMerge",
    "deleteBranch",
    "ignoreChecks",
    "allowDraft",
    "allowDirty",
    "continueOnError",
    "dryRun"
  ];
}

function parseOptions(argv, { allowed = [], flags = [] } = {}) {
  const options = {};
  const allowedSet = new Set(allowed);
  const flagSet = new Set(flags);
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (!item?.startsWith("--")) {
      throw new Error(`Unexpected argument: ${item}`);
    }
    const key = item.slice(2).replace(/-([a-z])/g, (_, char) => char.toUpperCase());
    if (allowedSet.size && !allowedSet.has(key)) {
      throw new Error(`Unknown option: ${item}`);
    }
    if (flagSet.has(key)) {
      options[key] = true;
      continue;
    }
    if (!argv[index + 1] || argv[index + 1].startsWith("--")) {
      throw new Error(`Missing value for option: ${item}`);
    }
    options[key] = argv[index + 1];
    index += 1;
  }
  return options;
}

function normalizeIssueId(issueId) {
  if (!issueId || !/^\d+$/.test(issueId)) {
    throw new Error("Missing or invalid issue id.");
  }
  return Number.parseInt(issueId, 10);
}

function assertFixWorktree(gitInfo, root, options) {
  if (!gitInfo.inside) {
    throw new Error("issue fix must run inside a Git worktree.");
  }
  if (!gitInfo.head) {
    throw new Error("issue fix requires at least one Git commit before creating a fix branch.");
  }
  const dirtyUserFiles = userWorktreeStatus(root);
  if (dirtyUserFiles && !options.allowDirty) {
    throw new Error(
      "Refusing to start fix lane with a dirty worktree outside .pipi-flow. " +
        "Commit, stash, or pass --allow-dirty."
    );
  }
}

function userWorktreeStatus(root) {
  return git(["status", "--short"], root, { allowFailure: true })
    .split(/\r?\n/)
    .filter(Boolean)
    .filter((line) => !statusPath(line).startsWith(".pipi-flow/"))
    .join("\n");
}

function statusPath(line) {
  const value = line.slice(3).trim();
  return (value.includes(" -> ") ? value.split(" -> ").at(-1) : value).replace(/\\/g, "/");
}

function defaultIssueBranch(config, issue) {
  const prefix = config.git?.automation_branch_prefix ?? "pipi-flow/";
  return `${prefix}issue-${issue.id}-${slugify(issue.title)}`;
}

function slugify(value) {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "fix";
}

function validateBranchName(branch) {
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch) ||
    branch.includes("..") ||
    branch.includes("//") ||
    branch.endsWith(".") ||
    branch.endsWith("/")
  ) {
    throw new Error(`Invalid fix branch name: ${branch}`);
  }
}

function ensureBranchAvailable(branch, root) {
  const existing = git(["branch", "--list", branch], root, { allowFailure: true }).trim();
  if (existing) {
    throw new Error(`Branch already exists: ${branch}`);
  }
}

function runAgentCommand(command, { root, runDir, issue, branch }) {
  const outputPath = path.join(runDir, "agent-output.txt");
  fs.writeFileSync(path.join(runDir, "agent-command.txt"), `${command}\n`, "utf8");
  try {
    const output = execSync(command, {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        PIPI_FLOW_RUN_DIR: path.resolve(runDir),
        PIPI_FLOW_ISSUE_ID: String(issue.id),
        PIPI_FLOW_ISSUE_TITLE: issue.title,
        PIPI_FLOW_FIX_BRANCH: branch,
        PIPI_FLOW_AGENT_INSTRUCTIONS: path.resolve(runDir, "agent.md")
      }
    });
    fs.writeFileSync(outputPath, output || "(agent command produced no output)\n", "utf8");
  } catch (error) {
    const output = `${error.stdout ?? ""}${error.stderr ?? ""}` || error.message;
    fs.writeFileSync(outputPath, output, "utf8");
    throw new Error(`Agent command failed. Output written to ${outputPath}`);
  }
}

function readJsonIfExists(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
}

function findIssueRunDir(issueId) {
  const runsDir = path.join(PROTOCOL_DIR, "runs");
  const currentPath = path.join(PROTOCOL_DIR, "state", "current.json");
  if (fs.existsSync(currentPath)) {
    const current = JSON.parse(fs.readFileSync(currentPath, "utf8"));
    if (current.activeIssue === issueId && current.currentRun) {
      const runDir = path.join(runsDir, current.currentRun);
      if (fs.existsSync(runDir)) return runDir;
    }
  }

  const prefix = `issue-${issueId}-fix`;
  const runs = fs
    .readdirSync(runsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.includes(prefix))
    .map((entry) => entry.name)
    .sort();
  if (!runs.length) {
    throw new Error(`No issue fix run found for #${issueId}. Run: pipi-flow issue fix ${issueId}`);
  }
  return path.join(runsDir, runs.at(-1));
}

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function printHelp() {
  console.log(`pipi-flow

Commands:
  init --provider github|gitea|forgejo --owner OWNER --repo REPO [--base-url URL] [--token-env ENV]
  setup [--runtime codex|claude] [--agent NAME] [--agent-command COMMAND] [--login] [--force]
  auth login
  auth refresh
  status
  next
  forge sync
  issues run [--label LABEL] [--limit N] [--no-ship|--auto-ship] [--auto-merge] [--dry-run]
  watch [--interval SECONDS] [--once] [--label LABEL] [--dry-run]
  issue fix ISSUE_ID [--branch BRANCH] [--exec COMMAND] [--allow-dirty]
  issue run ISSUE_ID [--command COMMAND|--agent NAME] [--check COMMAND] [--max-attempts N]
  issue commit ISSUE_ID [--message MESSAGE]
  issue review ISSUE_ID
  issue pr ISSUE_ID [--title TITLE] [--body BODY] [--target-branch BRANCH] [--draft|--ready] [--dry-run]
  issue ship ISSUE_ID [--message MESSAGE] [--ready] [--dry-run]
  issue merge ISSUE_ID [--method squash|merge|rebase] [--delete-branch] [--ignore-checks] [--allow-draft] [--dry-run]

Options:
  --token-env ENV  Optional forge API token environment variable. Git SSH auth is separate.
  --auth-method env|oauth  Authentication mode written to config.toml.
  --client-id-env ENV      OAuth client id environment variable name.
  --client-secret-env ENV  OAuth client secret environment variable name.
  --device-code-url URL    OAuth Device Flow device-code endpoint for non-GitHub providers.
  --token-url URL          OAuth token endpoint used for refresh_token grants.
  --scope SCOPE            OAuth scope requested by Device Flow.
  --api-scheme SCHEME      Authorization scheme: bearer, token, or a template containing {token}.
  --login                  During setup, run OAuth Device Flow when no usable token is available.

Notes:
  setup creates or completes .pipi-flow/config.toml from Git remote metadata and default agent settings.
  setup auto-detects GitHub and Gitea/Forgejo-compatible HTTP remotes when possible.
  issue run uses [runtime].automation from .pipi-flow/config.toml when neither --command nor --agent is passed.
  Pipi Flow check is skipped unless --check or [agent].check_command is configured.
  OAuth tokens are cached in .pipi-flow/cache/token.json and refreshed automatically when refresh_token is available.
  issues run scans open issues with the scheduler label, runs the agent, and ships draft change requests by default.
  watch repeats issues run locally on an interval; use --once for one scan.
  issue ship runs review, commits business changes, pushes the branch, and creates a change request.
  issue merge is explicit and refuses draft PRs or failing checks unless overridden.
  --dry-run previews ship, PR, merge, and scheduler actions without changing Git, forge, or Pipi Flow state.
`);
}
