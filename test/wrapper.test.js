import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("Codex plugin wrapper is discoverable and references Pipi Flow commands", () => {
  const manifestPath = path.join(repoRoot, "plugins", "pipi-flow", ".codex-plugin", "plugin.json");
  const skillPath = path.join(repoRoot, "plugins", "pipi-flow", "skills", "pipi-flow", "SKILL.md");
  const marketplacePath = path.join(repoRoot, ".agents", "plugins", "marketplace.json");

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const marketplace = JSON.parse(fs.readFileSync(marketplacePath, "utf8"));
  const skill = fs.readFileSync(skillPath, "utf8");

  assert.equal(manifest.name, "pipi-flow");
  assert.equal(manifest.skills, "./skills/");
  const marketplacePlugin = marketplace.plugins.find((plugin) => plugin.name === "pipi-flow");
  assert.ok(marketplacePlugin);
  assert.equal(marketplacePlugin.policy.authentication, "ON_INSTALL");
  assert.ok(manifest.interface.defaultPrompt.some((prompt) => /Set up Pipi Flow/.test(prompt)));
  assert.match(skill, /pipi-flow setup --runtime codex/);
  assert.match(skill, /pipi-flow forge sync/);
  assert.match(skill, /pipi-flow issues run/);
  assert.match(skill, /pipi-flow watch/);
  assert.match(skill, /pipi-flow issue fix <issue-id>/);
  assert.match(skill, /pipi-flow issue run <issue-id>/);
  assert.match(skill, /pipi-flow issue review <issue-id>/);
  assert.match(skill, /pipi-flow issue commit <issue-id>/);
  assert.match(skill, /pipi-flow issue pr <issue-id>/);
  assert.match(skill, /pipi-flow issue ship <issue-id>/);
  assert.match(skill, /pipi-flow issue merge <issue-id>/);
  assert.match(skill, /--dry-run/);
});

test("Claude Code project skill exposes the Pipi Flow wrapper", () => {
  const skillPath = path.join(repoRoot, ".claude", "skills", "pipi-flow", "SKILL.md");
  const skill = fs.readFileSync(skillPath, "utf8");

  assert.match(skill, /name: pipi-flow/);
  assert.match(skill, /argument-hint: "\[setup\|init\|status\|next\|sync\|issues run\|watch\|fix ISSUE_ID\|run ISSUE_ID\|review ISSUE_ID\|commit ISSUE_ID\|pr ISSUE_ID\|ship ISSUE_ID\|merge ISSUE_ID\]"/);
  assert.match(skill, /pipi-flow setup --runtime claude/);
  assert.match(skill, /pipi-flow issues run/);
  assert.match(skill, /pipi-flow watch/);
  assert.match(skill, /pipi-flow issue fix ISSUE_ID/);
  assert.match(skill, /pipi-flow issue run ISSUE_ID/);
  assert.match(skill, /pipi-flow issue review ISSUE_ID/);
  assert.match(skill, /pipi-flow issue commit ISSUE_ID/);
  assert.match(skill, /pipi-flow issue pr ISSUE_ID/);
  assert.match(skill, /pipi-flow issue ship ISSUE_ID/);
  assert.match(skill, /pipi-flow issue merge ISSUE_ID/);
  assert.match(skill, /--dry-run/);
});

test("Claude Code marketplace plugin is installable from repository root", () => {
  const marketplacePath = path.join(repoRoot, ".claude-plugin", "marketplace.json");
  const pluginManifestPath = path.join(repoRoot, "plugins", "pipi-flow", ".claude-plugin", "plugin.json");
  const commandPath = path.join(repoRoot, "plugins", "pipi-flow", "commands", "pipi-flow.md");

  const marketplace = JSON.parse(fs.readFileSync(marketplacePath, "utf8"));
  const manifest = JSON.parse(fs.readFileSync(pluginManifestPath, "utf8"));
  const command = fs.readFileSync(commandPath, "utf8");
  const plugin = marketplace.plugins.find((entry) => entry.name === "pipi-flow");

  assert.equal(marketplace.name, "pipi-flow");
  assert.equal(marketplace.owner.name, "Black Mirror");
  assert.ok(plugin);
  assert.equal(plugin.source, "./plugins/pipi-flow");
  assert.equal(manifest.name, "pipi-flow");
  assert.match(command, /argument-hint: "\[setup\|status\|next\|sync\|issues run\|watch\|fix ISSUE_ID\|run ISSUE_ID\|review ISSUE_ID\|commit ISSUE_ID\|pr ISSUE_ID\|ship ISSUE_ID\|merge ISSUE_ID\]"/);
  assert.match(command, /pipi-flow setup --runtime claude/);
  assert.match(command, /pipi-flow issues run/);
  assert.match(command, /pipi-flow watch/);
  assert.match(command, /pipi-flow issue run ISSUE_ID/);
  assert.match(command, /pipi-flow issue commit ISSUE_ID/);
  assert.match(command, /pipi-flow issue ship ISSUE_ID/);
  assert.match(command, /pipi-flow issue merge ISSUE_ID/);
  assert.match(command, /--dry-run/);
});
