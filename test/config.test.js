import test from "node:test";
import assert from "node:assert/strict";
import { parseTomlSubset, validateInitOptions } from "../src/core/config.js";

test("parseTomlSubset parses sections, strings, booleans, and arrays", () => {
  const config = parseTomlSubset(`
[forge]
provider = "gitea"
base_url = "https://git.example.com"

[git]
protected_branches = ["main", "develop"]

[feature]
enabled = true
`);

  assert.equal(config.forge.provider, "gitea");
  assert.equal(config.forge.base_url, "https://git.example.com");
  assert.deepEqual(config.git.protected_branches, ["main", "develop"]);
  assert.equal(config.feature.enabled, true);
});

test("parseTomlSubset unescapes quoted string values", () => {
  const config = parseTomlSubset(`
[agent.commands]
local = "\\"node\\" \\"agent.js\\""
`);

  assert.equal(config.agent.commands.local, '"node" "agent.js"');
});

test("validateInitOptions requires owner and repo", () => {
  assert.throws(
    () => validateInitOptions({ provider: "github", repo: "repo" }),
    /Missing required option: --owner/
  );
  assert.throws(
    () => validateInitOptions({ provider: "github", owner: "octo" }),
    /Missing required option: --repo/
  );
});

test("validateInitOptions rejects unsupported providers", () => {
  assert.throws(
    () => validateInitOptions({ provider: "gitlab", owner: "team", repo: "service" }),
    /Unsupported provider: gitlab/
  );
});

test("validateInitOptions requires base URL for Gitea-compatible providers", () => {
  assert.throws(
    () => validateInitOptions({ provider: "gitea", owner: "team", repo: "service" }),
    /gitea requires --base-url/
  );
  assert.doesNotThrow(() =>
    validateInitOptions({
      provider: "forgejo",
      baseUrl: "https://git.example.com",
      owner: "team",
      repo: "service"
    })
  );
});
