import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { getForgeToken, refreshForgeToken } from "../src/core/auth.js";

test("getForgeToken reads provider token from .pipi-flow/cache/token.json", async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-auth-"));
  try {
    delete process.env.PIPI_FLOW_TEST_NO_TOKEN;
    writeToken(cwd, {
      provider: "github",
      access_token: "gh-cached-token",
      expires_at: "2999-01-01T00:00:00Z",
      refresh_token: "refresh"
    });

    assert.equal(await getForgeToken(githubConfig(), cwd), "gh-cached-token");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("getForgeToken ignores expired or mismatched provider tokens", async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-auth-"));
  try {
    delete process.env.PIPI_FLOW_TEST_NO_TOKEN;
    writeToken(cwd, {
      provider: "gitea",
      access_token: "wrong-provider",
      expires_at: "2999-01-01T00:00:00Z",
      refresh_token: null
    });
    assert.equal(await getForgeToken(githubConfig(), cwd), null);

    writeToken(cwd, {
      provider: "github",
      access_token: "expired",
      expires_at: "2000-01-01T00:00:00Z",
      refresh_token: null
    });
    assert.equal(await getForgeToken(githubConfig(), cwd), null);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("getForgeToken refreshes expired OAuth tokens", async () => {
  const requests = [];
  const { baseUrl, close } = await createOAuthServer({
    "/login/oauth/access_token": (body) => {
      requests.push(body);
      return {
        access_token: "gh-refreshed-token",
        expires_in: 3600
      };
    }
  });
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-auth-"));

  try {
    delete process.env.PIPI_FLOW_TEST_NO_TOKEN;
    writeToken(cwd, {
      provider: "github",
      access_token: "expired",
      expires_at: "2000-01-01T00:00:00Z",
      refresh_token: "refresh-1"
    });

    const config = githubConfig({
      base_url: baseUrl,
      auth: {
        token_env: "PIPI_FLOW_TEST_NO_TOKEN",
        client_id: "client-1",
        client_secret: "secret-1"
      }
    });
    assert.equal(await getForgeToken(config, cwd), "gh-refreshed-token");
    assert.deepEqual(requests[0], {
      grant_type: "refresh_token",
      refresh_token: "refresh-1",
      client_id: "client-1",
      client_secret: "secret-1"
    });

    const token = JSON.parse(fs.readFileSync(path.join(cwd, ".pipi-flow", "cache", "token.json"), "utf8"));
    assert.equal(token.access_token, "gh-refreshed-token");
    assert.equal(token.provider, "github");
    assert.equal(token.refresh_token, "refresh-1");
    assert.ok(Date.parse(token.expires_at) > Date.now());
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

test("refreshForgeToken can force refresh before expiry", async () => {
  const { baseUrl, close } = await createOAuthServer({
    "/login/oauth/access_token": () => ({
      access_token: "forced-token",
      expires_in: 3600,
      refresh_token: "refresh-2"
    })
  });
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pipi-flow-auth-"));

  try {
    delete process.env.PIPI_FLOW_TEST_NO_TOKEN;
    writeToken(cwd, {
      provider: "github",
      access_token: "still-valid",
      expires_at: "2999-01-01T00:00:00Z",
      refresh_token: "refresh-1"
    });

    const token = await refreshForgeToken(
      githubConfig({
        base_url: baseUrl,
        auth: {
          token_env: "PIPI_FLOW_TEST_NO_TOKEN",
          client_id: "client-1"
        }
      }),
      { root: cwd, force: true }
    );
    assert.equal(token, "forced-token");

    const cached = JSON.parse(fs.readFileSync(path.join(cwd, ".pipi-flow", "cache", "token.json"), "utf8"));
    assert.equal(cached.refresh_token, "refresh-2");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    await close();
  }
});

function writeToken(cwd, token) {
  const dir = path.join(cwd, ".pipi-flow", "cache");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "token.json"), `${JSON.stringify(token, null, 2)}\n`, "utf8");
}

async function createOAuthServer(routes) {
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      if (!Object.hasOwn(routes, request.url)) {
        response.writeHead(404, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ error: `No route for ${request.url}` }));
        return;
      }
      const parsedBody = Object.fromEntries(new URLSearchParams(body));
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(routes[request.url](parsedBody, request)));
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  };
}

function githubConfig(overrides = {}) {
  return {
    forge: {
      provider: "github",
      base_url: overrides.base_url ?? "https://github.com",
      owner: "octo",
      repo: "repo",
      auth: {
        token_env: "PIPI_FLOW_TEST_NO_TOKEN",
        ...(overrides.auth ?? {})
      }
    }
  };
}
