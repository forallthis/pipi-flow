import { GitHubAdapter } from "./github.js";
import { GiteaAdapter } from "./gitea.js";

export function createForgeAdapter(config) {
  switch (config.forge?.provider) {
    case "github":
      return new GitHubAdapter(config);
    case "gitea":
    case "forgejo":
      return new GiteaAdapter(config);
    default:
      throw new Error(`Unsupported forge provider: ${config.forge?.provider ?? "missing"}`);
  }
}
