import fs from "node:fs";
import path from "node:path";
import { PROTOCOL_DIR, writeJson } from "./config.js";
import { HttpError } from "../forge/http.js";

const TOKEN_PATH = path.join(PROTOCOL_DIR, "cache", "token.json");
const OAUTH_DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const OAUTH_REFRESH_GRANT = "refresh_token";
const TOKEN_REFRESH_SKEW_MS = 60 * 1000;

export async function getForgeToken(config, root = process.cwd()) {
  const tokenEnv = forgeTokenEnv(config);
  if (process.env[tokenEnv]) return process.env[tokenEnv];

  const token = readTokenFile(root);
  if (!isProviderToken(config, token)) return null;
  if (!tokenExpiresSoon(token)) return token.access_token;
  if (!token.refresh_token) return null;
  return refreshForgeToken(config, { root, force: true });
}

export async function getForgeAuthorization(config, { root = process.cwd(), defaultScheme = "bearer" } = {}) {
  const token = await getForgeToken(config, root);
  if (!token) return {};
  return {
    Authorization: formatAuthorization(forgeApiScheme(config, defaultScheme), token)
  };
}

export async function loginForgeAuth(config, { root = process.cwd() } = {}) {
  const token = await authenticateOAuthDeviceFlow(config, { root });
  process.env[forgeTokenEnv(config)] = token;
  return token;
}

export async function refreshForgeToken(config, { root = process.cwd(), force = true } = {}) {
  const token = readTokenFile(root);
  if (!isProviderToken(config, token)) {
    throw new Error(`No cached ${config.forge?.provider ?? "forge"} token found at ${TOKEN_PATH}.`);
  }
  if (!token.refresh_token) {
    throw new Error(`Cached ${config.forge?.provider ?? "forge"} token has no refresh_token.`);
  }
  if (!force && !tokenExpiresSoon(token)) return token.access_token;

  const refreshed = await refreshOAuthToken(config, token, root);
  process.env[forgeTokenEnv(config)] = refreshed;
  return refreshed;
}

export async function recoverForgeAuth(config, error, { issueId = null, root = process.cwd() } = {}) {
  if (!isAuthError(error)) {
    throw error;
  }

  const refreshError = await tryRefreshForgeToken(config, { root });
  if (refreshError.ok) return refreshError.token;

  if (hasOAuthDeviceFlow(config)) {
    try {
      return await loginForgeAuth(config, { root });
    } catch (loginError) {
      if (refreshError.error) {
        throw new Error(`${refreshError.error.message} ${loginError.message}`);
      }
      throw loginError;
    }
  }

  throw new Error(manualTokenMessage(config, { issueId, refreshError: refreshError.error }));
}

export function isAuthError(error) {
  return error instanceof HttpError && [401, 403, 404].includes(error.status);
}

async function authenticateOAuthDeviceFlow(config, { root }) {
  const providerName = displayProvider(config);
  const clientId = oauthClientId(config);
  if (!clientId) {
    throw new Error(
      `${providerName} authentication is required, but no OAuth client id is configured. ` +
        `Set ${oauthClientIdEnv(config)} or configure [forge.auth].client_id.`
    );
  }

  const deviceCodeUrl = oauthDeviceCodeUrl(config);
  const tokenUrl = oauthTokenUrl(config);
  if (!deviceCodeUrl || !tokenUrl) {
    throw new Error(
      `${providerName} OAuth Device Flow is not configured. ` +
        "Set [forge.auth].device_code_url and [forge.auth].token_url, or provide a token manually."
    );
  }

  const scope = oauthScope(config);
  const device = await requestOAuthForm(deviceCodeUrl, {
    client_id: clientId,
    scope
  });

  console.log(`${providerName} authentication required.`);
  console.log(`Open: ${device.verification_uri}`);
  console.log(`Code: ${device.user_code}`);
  console.log(`Waiting for ${providerName} authorization...`);

  const interval = Number(device.interval ?? 5);
  const expiresAt = Date.now() + Number(device.expires_in ?? 900) * 1000;
  let waitSeconds = interval;

  while (Date.now() < expiresAt) {
    await sleep(waitSeconds * 1000);
    const token = await requestOAuthForm(tokenUrl, {
      client_id: clientId,
      client_secret: oauthClientSecret(config),
      device_code: device.device_code,
      grant_type: OAUTH_DEVICE_GRANT
    });

    if (token.access_token) {
      writeCachedToken(config, token, root);
      console.log(`${providerName} token saved to ${TOKEN_PATH}.`);
      return token.access_token;
    }

    if (token.error === "authorization_pending") {
      continue;
    }
    if (token.error === "slow_down") {
      waitSeconds += 5;
      continue;
    }
    if (token.error === "expired_token") {
      throw new Error(`${providerName} device authorization expired. Rerun the command to start a new login.`);
    }
    if (token.error === "access_denied") {
      throw new Error(`${providerName} device authorization was denied.`);
    }
    throw new Error(`${providerName} device authorization failed: ${token.error ?? "unknown error"}`);
  }

  throw new Error(`${providerName} device authorization expired. Rerun the command to start a new login.`);
}

async function refreshOAuthToken(config, previousToken, root) {
  const providerName = displayProvider(config);
  const tokenUrl = oauthTokenUrl(config);
  if (!tokenUrl) {
    throw new Error(`${providerName} OAuth token refresh requires [forge.auth].token_url.`);
  }

  const clientId = oauthClientId(config);
  if (!clientId) {
    throw new Error(
      `${providerName} OAuth token refresh requires a client id. ` +
        `Set ${oauthClientIdEnv(config)} or configure [forge.auth].client_id.`
    );
  }

  const token = await requestOAuthForm(
    tokenUrl,
    {
      grant_type: OAUTH_REFRESH_GRANT,
      refresh_token: previousToken.refresh_token,
      ...oauthRefreshClientFields(config, clientId)
    },
    {
      headers: oauthRefreshHeaders(config, clientId)
    }
  );
  if (!token.access_token) {
    throw new Error(`${providerName} OAuth token refresh did not return an access_token.`);
  }
  writeCachedToken(config, token, root, previousToken);
  console.log(`${providerName} token refreshed in ${TOKEN_PATH}.`);
  return token.access_token;
}

async function tryRefreshForgeToken(config, { root }) {
  const token = readTokenFile(root);
  if (!isProviderToken(config, token) || !token.refresh_token) {
    return { ok: false, error: null };
  }
  try {
    return {
      ok: true,
      token: await refreshForgeToken(config, { root, force: true })
    };
  } catch (error) {
    return { ok: false, error };
  }
}

function oauthClientId(config) {
  const direct = config.forge?.auth?.client_id ?? config.forge?.auth?.clientId;
  if (direct) return direct;
  const envName = oauthClientIdEnv(config);
  return process.env[envName];
}

function oauthClientIdEnv(config) {
  return config.forge?.auth?.client_id_env ?? config.forge?.auth?.clientIdEnv ?? `PIPI_FLOW_${providerEnvPrefix(config)}_CLIENT_ID`;
}

function oauthClientSecret(config) {
  const direct = config.forge?.auth?.client_secret ?? config.forge?.auth?.clientSecret;
  if (direct) return direct;
  const envName =
    config.forge?.auth?.client_secret_env ??
    config.forge?.auth?.clientSecretEnv ??
    `PIPI_FLOW_${providerEnvPrefix(config)}_CLIENT_SECRET`;
  return process.env[envName];
}

function providerEnvPrefix(config) {
  return String(config.forge?.provider ?? "FORGE").toUpperCase().replace(/[^A-Z0-9]+/g, "_");
}

function displayProvider(config) {
  switch (config.forge?.provider) {
    case "github":
      return "GitHub";
    case "gitea":
      return "Gitea";
    case "forgejo":
      return "Forgejo";
    default:
      return config.forge?.provider ?? "forge";
  }
}

function githubWebBase(config) {
  return (config.forge?.base_url || "https://github.com").replace(/\/$/, "");
}

function oauthDeviceCodeUrl(config) {
  const configured = config.forge?.auth?.device_code_url ?? config.forge?.auth?.deviceCodeUrl;
  if (configured) return absoluteForgeUrl(config, configured);
  if (config.forge?.provider === "github") return `${githubWebBase(config)}/login/device/code`;
  return null;
}

function oauthTokenUrl(config) {
  const configured = config.forge?.auth?.token_url ?? config.forge?.auth?.tokenUrl;
  if (configured) return absoluteForgeUrl(config, configured);
  if (config.forge?.provider === "github") return `${githubWebBase(config)}/login/oauth/access_token`;
  if (config.forge?.base_url) return `${config.forge.base_url.replace(/\/$/, "")}/login/oauth/access_token`;
  return null;
}

function oauthScope(config) {
  const scope = config.forge?.auth?.scope ?? (config.forge?.provider === "github" ? "repo" : null);
  return scope || null;
}

function oauthRefreshClientFields(config, clientId) {
  if (oauthClientAuthMethod(config) === "basic" && oauthClientSecret(config)) return {};
  return {
    client_id: clientId,
    client_secret: oauthClientSecret(config)
  };
}

function oauthRefreshHeaders(config, clientId) {
  const clientSecret = oauthClientSecret(config);
  if (oauthClientAuthMethod(config) !== "basic" || !clientSecret) return {};
  return {
    Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`
  };
}

function oauthClientAuthMethod(config) {
  return config.forge?.auth?.client_auth_method ?? config.forge?.auth?.clientAuthMethod ?? "body";
}

function hasOAuthDeviceFlow(config) {
  return Boolean(oauthDeviceCodeUrl(config) && oauthTokenUrl(config));
}

function absoluteForgeUrl(config, value) {
  try {
    return new URL(value).toString();
  } catch {
    if (!config.forge?.base_url) return value;
    return `${config.forge.base_url.replace(/\/$/, "")}/${String(value).replace(/^\/+/, "")}`;
  }
}

async function requestOAuthForm(url, values, options = {}) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
      ...(options.headers ?? {})
    },
    body: encodeOAuthForm(values)
  });
  const text = await response.text();
  const body = parseBody(text);
  if (!response.ok) {
    const message = body?.error_description ?? body?.error ?? response.statusText;
    throw new HttpError(response.status, response.statusText, message, body);
  }
  return body;
}

function writeCachedToken(config, token, root, previousToken = null) {
  const expiresAt = token.expires_at ?? (token.expires_in ? new Date(Date.now() + Number(token.expires_in) * 1000).toISOString() : null);
  writeTokenFile(
    root,
    {
      provider: config.forge.provider,
      access_token: token.access_token,
      expires_at: expiresAt,
      refresh_token: token.refresh_token ?? previousToken?.refresh_token ?? null
    }
  );
}

function readTokenFile(root) {
  const file = path.join(root, TOKEN_PATH);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function writeTokenFile(root, token) {
  writeJson(path.join(root, TOKEN_PATH), token);
}

function isProviderToken(config, token) {
  return Boolean(token?.access_token && (!token.provider || token.provider === config.forge?.provider));
}

function tokenExpiresSoon(token) {
  if (!token.expires_at) return false;
  const timestamp = Date.parse(token.expires_at);
  return !Number.isFinite(timestamp) || timestamp <= Date.now() + TOKEN_REFRESH_SKEW_MS;
}

function forgeTokenEnv(config) {
  return config.forge?.auth?.token_env ?? (config.forge?.provider === "github" ? "GITHUB_TOKEN" : "GITEA_TOKEN");
}

function forgeApiScheme(config, defaultScheme) {
  const explicit =
    config.forge?.auth?.api_scheme ??
    config.forge?.auth?.apiScheme ??
    config.forge?.auth?.authorization_scheme ??
    config.forge?.auth?.authorizationScheme;
  if (explicit) return explicit;
  const method = config.forge?.auth?.method;
  return method === "oauth" || method === "oauth_device" ? "bearer" : defaultScheme;
}

function formatAuthorization(scheme, token) {
  if (scheme.includes("{token}")) return scheme.replace(/\{token\}/g, token);
  switch (scheme.toLowerCase()) {
    case "bearer":
      return `Bearer ${token}`;
    case "token":
      return `token ${token}`;
    default:
      return `${scheme} ${token}`;
  }
}

function manualTokenMessage(config, { issueId, refreshError = null }) {
  const provider = config.forge?.provider ?? "forge";
  const tokenEnv = forgeTokenEnv(config);
  const retry = issueId ? `pipi-flow issue fix ${issueId}` : "the previous Pipi Flow command";
  const refresh = refreshError ? `OAuth token refresh failed: ${refreshError.message} ` : "";
  return (
    `${provider} authentication is required. ${refresh}` +
    `Export a token as ${tokenEnv}, or configure [forge.auth].device_code_url and [forge.auth].token_url ` +
    `for OAuth Device Flow, then rerun: ${retry}`
  );
}

function encodeOAuthForm(values) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === null || value === undefined || value === "") continue;
    params.set(key, String(value));
  }
  return params.toString();
}

function parseBody(text) {
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return Object.fromEntries(new URLSearchParams(text));
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
