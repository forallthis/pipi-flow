import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createForgeAdapter } from "../src/forge/index.js";
import { GitHubAdapter } from "../src/forge/github.js";
import { GiteaAdapter } from "../src/forge/gitea.js";

test("createForgeAdapter returns GitHub adapter", () => {
  const adapter = createForgeAdapter({
    forge: {
      provider: "github",
      base_url: "https://github.com",
      owner: "octo",
      repo: "repo",
      auth: { token_env: "NO_TOKEN" }
    }
  });

  assert.ok(adapter instanceof GitHubAdapter);
});

test("createForgeAdapter returns Gitea adapter for Forgejo provider", () => {
  const adapter = createForgeAdapter({
    forge: {
      provider: "forgejo",
      base_url: "https://git.example.com",
      owner: "team",
      repo: "repo",
      auth: { token_env: "NO_TOKEN" }
    }
  });

  assert.ok(adapter instanceof GiteaAdapter);
  assert.equal(adapter.provider, "forgejo");
});

test("GitHub adapter maps repository, issues, and change requests", async () => {
  const { baseUrl, close, requests } = await createJsonServer({
    "/repos/octo/repo": {
      name: "repo",
      full_name: "octo/repo",
      default_branch: "main",
      html_url: "https://github.example/octo/repo"
    },
    "/repos/octo/repo/issues?state=open&per_page=100&page=1": [
      {
        number: 1,
        title: "Keep issue",
        state: "open",
        labels: [{ name: "bug" }],
        html_url: "https://github.example/octo/repo/issues/1",
        updated_at: "2026-05-13T00:00:00Z"
      },
      {
        number: 2,
        title: "Pull request shaped issue",
        state: "open",
        pull_request: {},
        labels: [],
        html_url: "https://github.example/octo/repo/pull/2",
        updated_at: "2026-05-13T00:00:00Z"
      }
    ],
    "/repos/octo/repo/pulls?state=open&per_page=100&page=1": [
      {
        number: 3,
        title: "Improve sync",
        state: "open",
        head: { ref: "feature/sync" },
        base: { ref: "main" },
        html_url: "https://github.example/octo/repo/pull/3",
        updated_at: "2026-05-13T00:00:00Z"
      }
    ]
  });

  try {
    const adapter = createForgeAdapter({
      forge: {
        provider: "github",
        base_url: baseUrl,
        owner: "octo",
        repo: "repo",
        auth: { token_env: "NO_TOKEN" }
      }
    });

    assert.deepEqual(await adapter.getRepository(), {
      provider: "github",
      name: "repo",
      fullName: "octo/repo",
      defaultBranch: "main",
      webUrl: "https://github.example/octo/repo"
    });
    assert.deepEqual(await adapter.listIssues({ state: "open" }), [
      {
        id: 1,
        title: "Keep issue",
        state: "open",
        labels: ["bug"],
        url: "https://github.example/octo/repo/issues/1",
        updatedAt: "2026-05-13T00:00:00Z"
      }
    ]);
    assert.deepEqual(await adapter.listChangeRequests({ state: "open" }), [
      {
        id: 3,
        title: "Improve sync",
        state: "open",
        sourceBranch: "feature/sync",
        targetBranch: "main",
        url: "https://github.example/octo/repo/pull/3",
        updatedAt: "2026-05-13T00:00:00Z",
        draft: false
      }
    ]);
    assert.equal(requests[0].headers["x-github-api-version"], "2022-11-28");
  } finally {
    await close();
  }
});

test("Gitea adapter maps repository, issues, and change requests", async () => {
  const { baseUrl, close } = await createJsonServer({
    "/api/v1/repos/team/service": {
      name: "service",
      full_name: "team/service",
      default_branch: "trunk",
      html_url: "https://git.example/team/service"
    },
    "/api/v1/repos/team/service/issues?state=open&limit=100&page=1": [
      {
        number: 4,
        title: "Gitea issue",
        state: "open",
        labels: [{ name: "maintenance" }],
        html_url: "https://git.example/team/service/issues/4",
        updated_at: "2026-05-13T00:00:00Z"
      }
    ],
    "/api/v1/repos/team/service/pulls?state=open&limit=100&page=1": [
      {
        number: 5,
        title: "Gitea pull",
        state: "open",
        head: { label: "team:topic" },
        base: { label: "team:trunk" },
        html_url: "https://git.example/team/service/pulls/5",
        updated_at: "2026-05-13T00:00:00Z"
      }
    ]
  });

  try {
    const adapter = createForgeAdapter({
      forge: {
        provider: "gitea",
        base_url: baseUrl,
        owner: "team",
        repo: "service",
        auth: { token_env: "NO_TOKEN" }
      }
    });

    assert.deepEqual(await adapter.getRepository(), {
      provider: "gitea",
      name: "service",
      fullName: "team/service",
      defaultBranch: "trunk",
      webUrl: "https://git.example/team/service"
    });
    assert.deepEqual(await adapter.listIssues({ state: "open" }), [
      {
        id: 4,
        title: "Gitea issue",
        state: "open",
        labels: ["maintenance"],
        url: "https://git.example/team/service/issues/4",
        updatedAt: "2026-05-13T00:00:00Z"
      }
    ]);
    assert.deepEqual(await adapter.listChangeRequests({ state: "open" }), [
      {
        id: 5,
        title: "Gitea pull",
        state: "open",
        sourceBranch: "team:topic",
        targetBranch: "team:trunk",
        url: "https://git.example/team/service/pulls/5",
        updatedAt: "2026-05-13T00:00:00Z",
        draft: false
      }
    ]);
  } finally {
    await close();
  }
});

test("GitHub adapter paginates issue lists", async () => {
  const firstPage = Array.from({ length: 100 }, (_, index) => makeGitHubIssue(index + 1));
  const secondPage = [makeGitHubIssue(101)];
  const { baseUrl, close, requests } = await createJsonServer({
    "/repos/octo/repo/issues?state=open&per_page=100&page=1": firstPage,
    "/repos/octo/repo/issues?state=open&per_page=100&page=2": secondPage
  });

  try {
    const adapter = createForgeAdapter({
      forge: {
        provider: "github",
        base_url: baseUrl,
        owner: "octo",
        repo: "repo",
        auth: { token_env: "NO_TOKEN" }
      }
    });

    const issues = await adapter.listIssues({ state: "open" });
    assert.equal(issues.length, 101);
    assert.equal(issues.at(0).id, 1);
    assert.equal(issues.at(-1).id, 101);
    assert.deepEqual(
      requests.map((request) => request.url),
      [
        "/repos/octo/repo/issues?state=open&per_page=100&page=1",
        "/repos/octo/repo/issues?state=open&per_page=100&page=2"
      ]
    );
  } finally {
    await close();
  }
});

test("Gitea adapter paginates change request lists", async () => {
  const firstPage = Array.from({ length: 100 }, (_, index) => makeGiteaPull(index + 1));
  const secondPage = [makeGiteaPull(101)];
  const { baseUrl, close, requests } = await createJsonServer({
    "/api/v1/repos/team/service/pulls?state=open&limit=100&page=1": firstPage,
    "/api/v1/repos/team/service/pulls?state=open&limit=100&page=2": secondPage
  });

  try {
    const adapter = createForgeAdapter({
      forge: {
        provider: "gitea",
        base_url: baseUrl,
        owner: "team",
        repo: "service",
        auth: { token_env: "NO_TOKEN" }
      }
    });

    const changeRequests = await adapter.listChangeRequests({ state: "open" });
    assert.equal(changeRequests.length, 101);
    assert.equal(changeRequests.at(0).id, 1);
    assert.equal(changeRequests.at(-1).id, 101);
    assert.deepEqual(
      requests.map((request) => request.url),
      [
        "/api/v1/repos/team/service/pulls?state=open&limit=100&page=1",
        "/api/v1/repos/team/service/pulls?state=open&limit=100&page=2"
      ]
    );
  } finally {
    await close();
  }
});

test("GitHub adapter merges change requests", async () => {
  const { baseUrl, close, requests } = await createJsonServer({
    "/repos/octo/repo/pulls/7/merge": (requestBody) => ({
      merged: true,
      sha: "abc123",
      message: `merged with ${requestBody.merge_method}`
    })
  });

  try {
    const adapter = createForgeAdapter({
      forge: {
        provider: "github",
        base_url: baseUrl,
        owner: "octo",
        repo: "repo",
        auth: { token_env: "NO_TOKEN" }
      }
    });

    assert.deepEqual(await adapter.mergeChangeRequest(7, { method: "squash", title: "Merge it" }), {
      id: 7,
      merged: true,
      sha: "abc123",
      message: "merged with squash"
    });
    assert.equal(requests[0].method, "PUT");
    assert.deepEqual(requests[0].body, {
      merge_method: "squash",
      commit_title: "Merge it"
    });
  } finally {
    await close();
  }
});

test("Gitea adapter merges change requests", async () => {
  const { baseUrl, close, requests } = await createJsonServer({
    "/api/v1/repos/team/service/pulls/5/merge": (requestBody) => ({
      sha: "def456",
      message: `merged with ${requestBody.Do}`
    })
  });

  try {
    const adapter = createForgeAdapter({
      forge: {
        provider: "gitea",
        base_url: baseUrl,
        owner: "team",
        repo: "service",
        auth: { token_env: "NO_TOKEN" }
      }
    });

    assert.deepEqual(await adapter.mergeChangeRequest(5, { method: "merge", title: "Merge it" }), {
      id: 5,
      merged: true,
      sha: "def456",
      message: "merged with merge"
    });
    assert.equal(requests[0].method, "POST");
    assert.deepEqual(requests[0].body, {
      Do: "merge",
      MergeTitleField: "Merge it"
    });
  } finally {
    await close();
  }
});

async function createJsonServer(routes) {
  const requests = [];
  const server = http.createServer((request, response) => {
    const key = request.url;
    let rawBody = "";
    request.on("data", (chunk) => {
      rawBody += chunk;
    });
    request.on("end", () => {
      const body = rawBody ? JSON.parse(rawBody) : null;
      requests.push({ method: request.method, url: key, headers: request.headers, body });
      if (!Object.hasOwn(routes, key)) {
        response.writeHead(404, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ message: `No route for ${key}` }));
        return;
      }

      const payload = typeof routes[key] === "function" ? routes[key](body, request) : routes[key];
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(payload));
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  };
}

function makeGitHubIssue(number) {
  return {
    number,
    title: `Issue ${number}`,
    state: "open",
    labels: [],
    html_url: `https://github.example/octo/repo/issues/${number}`,
    updated_at: "2026-05-13T00:00:00Z"
  };
}

function makeGiteaPull(number) {
  return {
    number,
    title: `Pull ${number}`,
    state: "open",
    head: { ref: `topic-${number}` },
    base: { ref: "main" },
    html_url: `https://git.example/team/service/pulls/${number}`,
    updated_at: "2026-05-13T00:00:00Z"
  };
}
