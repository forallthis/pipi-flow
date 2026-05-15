import fs from "node:fs";
import path from "node:path";

export const PROTOCOL_DIR = ".pipi-flow";
export const CONFIG_PATH = path.join(PROTOCOL_DIR, "config.toml");

export function ensureProtocolDirs(root = process.cwd()) {
  for (const relative of [
    PROTOCOL_DIR,
    path.join(PROTOCOL_DIR, "state"),
    path.join(PROTOCOL_DIR, "runs"),
    path.join(PROTOCOL_DIR, "cache"),
    path.join(PROTOCOL_DIR, "locks"),
    path.join(PROTOCOL_DIR, "archive")
  ]) {
    fs.mkdirSync(path.join(root, relative), { recursive: true });
  }
}

export function writeDefaultConfig(options, root = process.cwd()) {
  validateInitOptions(options);
  ensureProtocolDirs(root);
  const provider = options.provider ?? "github";
  const baseUrl = options.baseUrl ?? (provider === "github" ? "https://github.com" : "");
  const tokenEnv = options.tokenEnv ?? (provider === "github" ? "GITHUB_TOKEN" : "GITEA_TOKEN");
  const authMethod = options.authMethod ?? (provider === "github" ? "oauth" : "env");
  const remote = options.remote ?? "origin";
  const defaultBranch = options.defaultBranch ?? "main";
  const owner = options.owner ?? "OWNER";
  const repo = options.repo ?? "REPO";
  const runtime = options.runtime ?? options.agent ?? "codex";
  const automation = options.automation ?? runtime;
  const authConfig = renderAuthConfig({
    provider,
    method: authMethod,
    tokenEnv,
    clientIdEnv: options.clientIdEnv,
    clientSecretEnv: options.clientSecretEnv,
    tokenUrl: options.tokenUrl,
    deviceCodeUrl: options.deviceCodeUrl,
    scope: options.scope,
    apiScheme: options.apiScheme
  });

  const config = `[project]
name = "${repo}"

[git]
remote = "${remote}"
default_branch = "${defaultBranch}"
automation_branch_prefix = "pipi-flow/"
protected_branches = ["main", "master", "develop"]

[forge]
provider = "${provider}"
base_url = "${baseUrl}"
owner = "${owner}"
repo = "${repo}"

# Optional API authentication. Git SSH keys are used by Git itself; this token is
# only for forge HTTP API calls such as private repository sync or higher rate limits.
[forge.auth]
${authConfig}

[runtime]
interactive = "${runtime}"
automation = "${automation}"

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
`;

  fs.writeFileSync(path.join(root, CONFIG_PATH), config, "utf8");
  const roadmapPath = path.join(root, PROTOCOL_DIR, "ROADMAP.md");
  if (!fs.existsSync(roadmapPath)) {
    fs.writeFileSync(roadmapPath, "# Pipi Flow Roadmap\n\n## Active\n\n- No active items yet.\n", "utf8");
  }
  writeJson(path.join(root, PROTOCOL_DIR, "state", "current.json"), {
    status: "initialized",
    currentRun: null,
    currentPhase: null,
    nextCommand: "pipi-flow forge sync",
    updatedAt: new Date().toISOString()
  });
}

function renderAuthConfig(options) {
  const lines = [
    `method = "${options.method}"`,
    `token_env = "${options.tokenEnv}"`
  ];
  const usesOAuth = options.method === "oauth" || options.method === "oauth_device" || options.provider === "github";
  if (usesOAuth || options.clientIdEnv) {
    lines.push(`client_id_env = "${options.clientIdEnv ?? defaultOAuthEnv(options.provider, "CLIENT_ID")}"`);
  }
  if (usesOAuth || options.clientSecretEnv) {
    lines.push(`client_secret_env = "${options.clientSecretEnv ?? defaultOAuthEnv(options.provider, "CLIENT_SECRET")}"`);
  }
  if (options.deviceCodeUrl) lines.push(`device_code_url = "${escapeTomlString(options.deviceCodeUrl)}"`);
  if (options.tokenUrl) lines.push(`token_url = "${escapeTomlString(options.tokenUrl)}"`);
  if (options.scope) lines.push(`scope = "${escapeTomlString(options.scope)}"`);
  if (options.apiScheme) lines.push(`api_scheme = "${escapeTomlString(options.apiScheme)}"`);
  return lines.join("\n");
}

function defaultOAuthEnv(provider, suffix) {
  const prefix = String(provider ?? "forge").toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  return `PIPI_FLOW_${prefix}_${suffix}`;
}

export function validateInitOptions(options) {
  const provider = options.provider ?? "github";
  if (!["github", "gitea", "forgejo"].includes(provider)) {
    throw new Error(`Unsupported provider: ${provider}`);
  }

  for (const key of ["owner", "repo"]) {
    if (!options[key]) {
      throw new Error(`Missing required option: --${key}`);
    }
  }

  if ((provider === "gitea" || provider === "forgejo") && !options.baseUrl) {
    throw new Error(`${provider} requires --base-url`);
  }
}

export function readConfig(root = process.cwd()) {
  const file = path.join(root, CONFIG_PATH);
  if (!fs.existsSync(file)) {
    throw new Error(`Missing ${CONFIG_PATH}. Run: pipi-flow setup`);
  }
  return parseTomlSubset(fs.readFileSync(file, "utf8"));
}

export function parseTomlSubset(source) {
  const result = {};
  let section = result;
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const sectionMatch = line.match(/^\[([^\]]+)\]$/);
    if (sectionMatch) {
      section = result;
      for (const part of sectionMatch[1].split(".")) {
        section[part] ??= {};
        section = section[part];
      }
      continue;
    }
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    section[key] = parseTomlValue(line.slice(eq + 1).trim());
  }
  return result;
}

function parseTomlValue(value) {
  if (value.startsWith("\"") && value.endsWith("\"")) {
    return unescapeTomlString(value.slice(1, -1));
  }
  if (value === "true") return true;
  if (value === "false") return false;
  if (value.startsWith("[") && value.endsWith("]")) {
    const inner = value.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(",").map((item) => parseTomlValue(item.trim()));
  }
  return value;
}

function unescapeTomlString(value) {
  return value.replace(/\\([\\nt"])/g, (_, char) => {
    switch (char) {
      case "n":
        return "\n";
      case "t":
        return "\t";
      default:
        return char;
    }
  });
}

function escapeTomlString(value) {
  return String(value)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}
