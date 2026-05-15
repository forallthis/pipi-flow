export function inferForgeFromRemoteUrl(remoteUrl, providerHint = null) {
  const parsed = parseGitRemoteUrl(remoteUrl);
  if (!parsed) return null;

  const provider = providerHint ?? inferProvider(parsed.host);
  return {
    ...(provider ? { provider } : {}),
    baseUrl: parsed.baseUrl,
    owner: parsed.owner,
    repo: parsed.repo,
    host: parsed.host
  };
}

export function parseGitRemoteUrl(remoteUrl) {
  const source = remoteUrl.trim();
  const parsed = source.includes("://") ? parseUrlRemote(source) : parseScpRemote(source);
  if (!parsed) return null;

  const segments = parsed.path
    .replace(/^\/+/, "")
    .split("/")
    .filter(Boolean);
  if (segments.length < 2) return null;

  const repo = stripGitSuffix(segments.at(-1));
  const owner = segments.slice(0, -1).join("/");
  if (!owner || !repo) return null;

  return {
    host: parsed.host,
    baseUrl: parsed.baseUrl,
    owner,
    repo
  };
}

function parseScpRemote(remoteUrl) {
  const match = remoteUrl.match(/^(?:[^@]+@)?([^:]+):(.+)$/);
  if (!match) return null;
  return {
    host: match[1],
    baseUrl: `https://${match[1]}`,
    path: match[2]
  };
}

function parseUrlRemote(remoteUrl) {
  try {
    const url = new URL(remoteUrl);
    const baseUrl = url.protocol === "ssh:" ? `https://${url.hostname}` : `${url.protocol}//${url.host}`;
    return {
      host: url.hostname,
      baseUrl,
      path: url.pathname
    };
  } catch {
    return null;
  }
}

function inferProvider(host) {
  return host === "github.com" ? "github" : null;
}

function stripGitSuffix(value) {
  return value.endsWith(".git") ? value.slice(0, -4) : value;
}
