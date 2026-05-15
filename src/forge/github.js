import { requestJson } from "./http.js";
import { defaultCapabilities } from "./types.js";
import { getForgeAuthorization } from "../core/auth.js";

export class GitHubAdapter {
  constructor(config) {
    this.provider = "github";
    this.owner = config.forge.owner;
    this.repo = config.forge.repo;
    this.baseUrl = toApiBase(config.forge.base_url);
    this.config = config;
  }

  async headers() {
    return {
      "X-GitHub-Api-Version": "2022-11-28",
      ...(await getForgeAuthorization(this.config, { defaultScheme: "bearer" }))
    };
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
    const issues = await this.requestPages(`/repos/${this.owner}/${this.repo}/issues?state=${state}&per_page=100`);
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
    const pulls = await this.requestPages(`/repos/${this.owner}/${this.repo}/pulls?state=${state}&per_page=100`);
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
      base: input.targetBranch,
      draft: input.draft ?? false
    };
    return mapPull(await this.request(`/repos/${this.owner}/${this.repo}/pulls`, "POST", payload));
  }

  async mergeChangeRequest(id, input = {}) {
    const payload = {
      merge_method: input.method ?? "squash",
      ...(input.title ? { commit_title: input.title } : {}),
      ...(input.message ? { commit_message: input.message } : {})
    };
    const result = await this.request(`/repos/${this.owner}/${this.repo}/pulls/${id}/merge`, "PUT", payload);
    return {
      id,
      merged: Boolean(result.merged),
      sha: result.sha ?? null,
      message: result.message ?? ""
    };
  }

  async commentOnChangeRequest(id, body) {
    return this.commentOnIssue(id, body);
  }

  async getChecks(ref) {
    const statuses = await this.request(`/repos/${this.owner}/${this.repo}/commits/${encodeURIComponent(ref)}/status`);
    return (statuses.statuses ?? []).map((status) => ({
      name: status.context,
      status: status.state,
      url: status.target_url
    }));
  }

  async getCapabilities() {
    return {
      ...defaultCapabilities,
      draftChangeRequests: true,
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

function toApiBase(baseUrl) {
  if (!baseUrl || baseUrl === "https://github.com") return "https://api.github.com";
  return baseUrl.replace(/\/$/, "").replace("github.com", "api.github.com");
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
    sourceBranch: pull.head?.ref,
    targetBranch: pull.base?.ref,
    url: pull.html_url,
    updatedAt: pull.updated_at,
    draft: Boolean(pull.draft)
  };
}
