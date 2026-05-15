import { requestJson } from "./http.js";
import { defaultCapabilities } from "./types.js";
import { getForgeAuthorization } from "../core/auth.js";

export class GiteaAdapter {
  constructor(config) {
    this.provider = config.forge.provider === "forgejo" ? "forgejo" : "gitea";
    this.owner = config.forge.owner;
    this.repo = config.forge.repo;
    if (!config.forge.base_url) {
      throw new Error("Gitea/Forgejo adapter requires forge.base_url");
    }
    this.baseUrl = `${config.forge.base_url.replace(/\/$/, "")}/api/v1`;
    this.config = config;
  }

  async headers() {
    return getForgeAuthorization(this.config, { defaultScheme: "token" });
  }

  async getRepository() {
    const repo = await this.request(`/repos/${this.owner}/${this.repo}`);
    return {
      provider: this.provider,
      name: repo.name,
      fullName: repo.full_name,
      defaultBranch: repo.default_branch,
      webUrl: repo.html_url
    };
  }

  async listIssues(query = {}) {
    const state = encodeURIComponent(query.state ?? "open");
    const issues = await this.requestPages(`/repos/${this.owner}/${this.repo}/issues?state=${state}&limit=100`);
    return issues.filter((issue) => !issue.pull_request).map(mapIssue);
  }

  async getIssue(id) {
    return mapIssue(await this.request(`/repos/${this.owner}/${this.repo}/issues/${id}`), { includeBody: true });
  }

  async createIssue(input) {
    return mapIssue(await this.request(`/repos/${this.owner}/${this.repo}/issues`, "POST", input), {
      includeBody: true
    });
  }

  async updateIssue(id, input) {
    return mapIssue(await this.request(`/repos/${this.owner}/${this.repo}/issues/${id}`, "PATCH", input), {
      includeBody: true
    });
  }

  async commentOnIssue(id, body) {
    return this.request(`/repos/${this.owner}/${this.repo}/issues/${id}/comments`, "POST", { body });
  }

  async listChangeRequests(query = {}) {
    const state = encodeURIComponent(query.state ?? "open");
    const pulls = await this.requestPages(`/repos/${this.owner}/${this.repo}/pulls?state=${state}&limit=100`);
    return pulls.map(mapPull);
  }

  async getChangeRequest(id) {
    return mapPull(await this.request(`/repos/${this.owner}/${this.repo}/pulls/${id}`));
  }

  async createChangeRequest(input) {
    const payload = {
      title: input.title,
      body: input.body,
      head: input.sourceBranch,
      base: input.targetBranch
    };
    return mapPull(await this.request(`/repos/${this.owner}/${this.repo}/pulls`, "POST", payload));
  }

  async mergeChangeRequest(id, input = {}) {
    const payload = {
      Do: giteaMergeMethod(input.method ?? "squash"),
      ...(input.title ? { MergeTitleField: input.title } : {}),
      ...(input.message ? { MergeMessageField: input.message } : {})
    };
    const result = await this.request(`/repos/${this.owner}/${this.repo}/pulls/${id}/merge`, "POST", payload);
    return {
      id,
      merged: true,
      sha: result?.sha ?? result?.merged_commit_id ?? null,
      message: result?.message ?? ""
    };
  }

  async commentOnChangeRequest(id, body) {
    return this.commentOnIssue(id, body);
  }

  async getChecks(ref) {
    try {
      const statuses = await this.request(`/repos/${this.owner}/${this.repo}/commits/${encodeURIComponent(ref)}/statuses`);
      return statuses.map((status) => ({
        name: status.context,
        status: status.state,
        url: status.target_url
      }));
    } catch {
      return [];
    }
  }

  async getCapabilities() {
    return {
      ...defaultCapabilities,
      draftChangeRequests: false,
      autoMerge: true
    };
  }

  async request(path, method = "GET", body = null) {
    return requestJson(`${this.baseUrl}${path}`, {
      method,
      headers: await this.headers(),
      body: body ? JSON.stringify(body) : undefined
    });
  }

  async requestPages(path) {
    const items = [];
    for (let page = 1; ; page += 1) {
      const separator = path.includes("?") ? "&" : "?";
      const body = await this.request(`${path}${separator}page=${page}`);
      if (!Array.isArray(body)) {
        throw new Error(`Expected paginated array response from ${path}`);
      }
      items.push(...body);
      if (body.length < 100) return items;
    }
  }
}

function mapIssue(issue, { includeBody = false } = {}) {
  const result = {
    id: issue.number,
    title: issue.title,
    state: issue.state,
    labels: (issue.labels ?? []).map((label) => label.name ?? label),
    url: issue.html_url,
    updatedAt: issue.updated_at
  };
  if (includeBody) {
    result.body = issue.body ?? "";
  }
  return result;
}

function mapPull(pull) {
  return {
    id: pull.number,
    title: pull.title,
    state: pull.state,
    sourceBranch: pull.head?.ref ?? pull.head?.label,
    targetBranch: pull.base?.ref ?? pull.base?.label,
    url: pull.html_url,
    updatedAt: pull.updated_at,
    draft: Boolean(pull.draft)
  };
}

function giteaMergeMethod(method) {
  switch (method) {
    case "merge":
      return "merge";
    case "rebase":
      return "rebase";
    case "squash":
      return "squash";
    default:
      throw new Error(`Unsupported Gitea merge method: ${method}`);
  }
}
