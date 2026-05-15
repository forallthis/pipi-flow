import test from "node:test";
import assert from "node:assert/strict";
import { inferForgeFromRemoteUrl, parseGitRemoteUrl } from "../src/core/remote.js";

test("parseGitRemoteUrl parses GitHub SSH remotes", () => {
  assert.deepEqual(parseGitRemoteUrl("git@github.com:octo/repo.git"), {
    host: "github.com",
    baseUrl: "https://github.com",
    owner: "octo",
    repo: "repo"
  });
});

test("parseGitRemoteUrl parses HTTPS remotes", () => {
  assert.deepEqual(parseGitRemoteUrl("https://github.com/octo/repo.git"), {
    host: "github.com",
    baseUrl: "https://github.com",
    owner: "octo",
    repo: "repo"
  });
});

test("parseGitRemoteUrl parses SSH URL remotes with custom ports", () => {
  assert.deepEqual(parseGitRemoteUrl("ssh://git@git.example.com:2222/team/service.git"), {
    host: "git.example.com",
    baseUrl: "https://git.example.com",
    owner: "team",
    repo: "service"
  });
});

test("inferForgeFromRemoteUrl infers GitHub provider from github.com", () => {
  assert.deepEqual(inferForgeFromRemoteUrl("git@github.com:octo/repo.git"), {
    provider: "github",
    baseUrl: "https://github.com",
    owner: "octo",
    repo: "repo",
    host: "github.com"
  });
});

test("inferForgeFromRemoteUrl applies explicit Gitea provider hints", () => {
  assert.deepEqual(inferForgeFromRemoteUrl("git@git.example.com:team/service.git", "gitea"), {
    provider: "gitea",
    baseUrl: "https://git.example.com",
    owner: "team",
    repo: "service",
    host: "git.example.com"
  });
});
