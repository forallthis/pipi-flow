import { execFileSync } from "node:child_process";

export function inspectGit(root = process.cwd()) {
  const inside = git(["rev-parse", "--is-inside-work-tree"], root).trim() === "true";
  if (!inside) {
    return { inside: false };
  }

  return {
    inside: true,
    branch: git(["branch", "--show-current"], root).trim(),
    head: git(["rev-parse", "HEAD"], root, { allowFailure: true }).trim() || null,
    statusShort: git(["status", "--short"], root),
    statusBranch: git(["status", "--short", "--branch"], root),
    remotes: git(["remote", "-v"], root, { allowFailure: true }),
    upstream: git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], root, {
      allowFailure: true
    }).trim() || null
  };
}

export function git(args, cwd, options = {}) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    });
  } catch (error) {
    if (options.allowFailure) return "";
    throw error;
  }
}
