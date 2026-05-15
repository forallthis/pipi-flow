# Forge Adapters

The current release supports GitHub and Gitea/Forgejo-compatible APIs.

## Core Interface

```text
getRepository()
listIssues(query)
getIssue(id)
createIssue(input)
updateIssue(id, input)
commentOnIssue(id, body)
listChangeRequests(query)
getChangeRequest(id)
createChangeRequest(input)
commentOnChangeRequest(id, body)
getChecks(ref)
getCapabilities()
```

## Capability Model

Adapters report what the platform can support:

```json
{
  "issues": true,
  "changeRequests": true,
  "ciChecks": true,
  "labels": true,
  "milestones": true,
  "draftChangeRequests": true,
  "reviewThreads": false,
  "autoMerge": false
}
```

Workflow steps must degrade from capabilities instead of assuming GitHub
semantics everywhere.

## Pagination

List operations fetch pages of 100 items until a short page is returned:

- GitHub: `per_page=100&page=N`
- Gitea/Forgejo: `limit=100&page=N`

This keeps `forge sync` evidence complete for repositories with more than one
page of open issues or change requests.

## Sync Contract

The sync lane uses only read operations:

- `getRepository()`
- `getCapabilities()`
- `listIssues({ state: "open" })`
- `listChangeRequests({ state: "open" })`

Create, update, and comment operations are part of the adapter interface for
workflow lanes; callers decide when to invoke them.
