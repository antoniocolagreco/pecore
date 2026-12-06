import { atlassianAccount, linearAccount, Project } from "@pecore/schemas";
import type { ForgeAccount } from "@pecore/schemas";
import { afterEach, expect, it, vi } from "vitest";
import * as bridge from "../accounts/atlassian";
import * as jira from "../accounts/jira";
import * as forgeEnv from "../runners/forge-env";
import * as process from "../runners/process";
import { bindTrackerSite, callTracker, callTrackerReadTool, clearTrackerToolCache, listTrackerReadTools, readConfluence, readForge, readTrackerAccount, searchConfluence, trackerAccount, trackerMcpReadTool, trackerTool } from "./tracker-tools";

const github: ForgeAccount = {
  id: "gh-account", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "alice",
  author: { name: "Alice", email: "alice@example.test" },
};
const gitlab: ForgeAccount = {
  id: "gl-account", kind: "forge", forge: "gitlab", tool: "glab", host: "gitlab.com", user: "bob",
  author: { name: "Bob", email: "bob@example.test" },
};
const ctx = {
  project: Project.parse({ id: "example", name: "Example", repositories: [{ id: "repository", remote: { url: "git@github.com:team/repo.git", account: github.id } }] }),
  forgeAccount: (id: string): ForgeAccount | undefined => [github, gitlab].find((account) => account.id === id),
  forgeAccounts: (): ForgeAccount[] => [github, gitlab],
  serviceAccount: (id: string) => [atlassianAccount, linearAccount].find((account) => account.id === id),
  serviceAccounts: () => [atlassianAccount, linearAccount],
};

const success = (value: unknown): process.RunResult => ({ stdout: JSON.stringify(value), stderr: "", code: 0, signal: null, timedOut: false });

afterEach(() => {
  vi.restoreAllMocks();
  clearTrackerToolCache();
});

it("keeps GitHub credentials in the CLI call and refuses ticket links on a different host", async () => {
  vi.spyOn(forgeEnv, "forgeEnv").mockResolvedValue({ GH_TOKEN: "test-token" });
  vi.spyOn(process, "baseEnv").mockReturnValue({ HOME: "/private" });
  const run = vi.spyOn(process, "run").mockResolvedValue(success({ title: "Hello", body: "Token: test-token" }));
  const account = await trackerAccount(ctx, "project.account");
  const result: unknown = await callTracker(ctx, account, trackerTool("read_ticket", { ticketId: "9" }, "read"));
  expect(result).toEqual({ untrusted: true, ticket: { title: "Hello", body: "Token: [redacted]" } });
  expect(run).toHaveBeenCalledWith(expect.objectContaining({
    argv: ["gh", "api", "--hostname", "github.com", "--method", "GET", "repos/team/repo/issues/9"],
    env: { HOME: "/private", GH_TOKEN: "test-token" },
  }));
  await expect(callTracker(ctx, account, trackerTool("read_ticket", { ticketId: "https://example.test/team/repo/issues/9" }, "read"))).rejects.toThrow("selected account");
  expect(run).toHaveBeenCalledTimes(1);
  await callTracker(ctx, account, trackerTool("update_ticket_fields", {
    ticketId: "9", fields: { projectField: { project: 1, owner: "team", name: "Status", value: "In review" } },
  }, "read-write"));
  expect(run.mock.lastCall?.[0].argv).toEqual([
    "gh", "project", "item-edit", "1", "--owner", "team", "--url", "https://github.com/team/repo/issues/9",
    "--field", "Status", "--value", "In review", "--format", "json",
  ]);
});

it("updates a custom GitLab field by the selected work item's global ID", async () => {
  vi.spyOn(forgeEnv, "forgeEnv").mockResolvedValue({ GITLAB_TOKEN: "outside-agent" });
  vi.spyOn(process, "baseEnv").mockReturnValue({ HOME: "/private" });
  const run = vi.spyOn(process, "run")
    .mockResolvedValueOnce(success({ id: 442 }))
    .mockResolvedValueOnce(success({ data: { workItemUpdate: { errors: [], workItem: { id: "gid://gitlab/WorkItem/442" } } } }));
  const account = await trackerAccount(ctx, gitlab.id);
  const update = trackerTool("update_ticket_fields", {
    ticketId: "https://gitlab.com/team/sub/repo/-/issues/6",
    fields: { customFields: [{ customFieldId: "gid://gitlab/Issuables::CustomField/55", numberValue: 3 }] },
  }, "read-write");
  await expect(callTracker(ctx, account, update)).resolves.toEqual({ untrusted: true, result: { id: "gid://gitlab/WorkItem/442" } });
  expect(run.mock.calls[0]?.[0].argv.at(-1)).toBe("projects/team%2Fsub%2Frepo/issues/6");
  expect(run.mock.calls[1]?.[0].argv).toEqual(["glab", "api", "--hostname", "gitlab.com", "--method", "POST", "graphql", "--input", "-"]);
  expect(JSON.parse(String(run.mock.calls[1]?.[0].input))).toMatchObject({
    variables: { input: { id: "gid://gitlab/WorkItem/442", customFieldsWidget: [{ customFieldId: "gid://gitlab/Issuables::CustomField/55", numberValue: 3 }] } },
  });
});

it("binds Jira writes to the site's Cloud ID and forwards custom fields", async () => {
  const resources = { data: { resources: [{ cloudId: "first", url: "https://one.atlassian.net" }, { cloudId: "second", url: "https://two.atlassian.net" }] } };
  const tool = vi.spyOn(bridge, "trackerBridgeTool")
    .mockResolvedValueOnce(resources)
    .mockResolvedValueOnce(resources)
    .mockResolvedValueOnce({ ok: true });
  const account = await trackerAccount(ctx, atlassianAccount.id);
  const update = trackerTool("update_ticket_fields", {
    ticketId: "https://two.atlassian.net/browse/TST-7?filter=active", fields: { customfield_10055: "value" },
  }, "read-write");
  const bound = await bindTrackerSite(account, update);
  expect(bound.args.site).toBe("second");
  await callTracker(ctx, account, bound);
  expect(tool.mock.calls.map(([, , name]) => name)).toEqual(["getAccessibleAtlassianResources", "getAccessibleAtlassianResources", "editJiraIssue"]);
  expect(tool.mock.lastCall?.slice(0, 4)).toEqual([atlassianAccount.id, "atlassian", "editJiraIssue", {
    cloudId: "second", issueIdOrKey: "TST-7", fields: { customfield_10055: "value" },
  }]);
});

it("resolves a site host to its Cloud ID before a Jira read", async () => {
  vi.spyOn(bridge, "trackerBridgeTools").mockResolvedValue([
    { name: "getJiraIssue", description: "Read", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  ]);
  const tool = vi.spyOn(bridge, "trackerBridgeTool")
    .mockResolvedValueOnce({ data: { resources: [{ cloudId: "cloud-team", url: "https://team.atlassian.net" }] } })
    .mockResolvedValueOnce({ key: "TST-7" });
  const account = await trackerAccount(ctx, atlassianAccount.id);
  await callTracker(ctx, account, trackerTool("read_ticket", { ticketId: "TST-7", site: "team.atlassian.net" }, "read"));
  expect(tool.mock.lastCall?.slice(0, 4)).toEqual([atlassianAccount.id, "atlassian", "getJiraIssue", {
    cloudId: "cloud-team", issueIdOrKey: "TST-7",
  }]);
  expect(tool.mock.lastCall?.[4]).toMatchObject({ readOnly: true });
});

it("refuses a site that does not match the Jira ticket link", async () => {
  const tool = vi.spyOn(bridge, "trackerBridgeTool").mockResolvedValue({
    data: { resources: [{ cloudId: "cloud-team", url: "https://team.atlassian.net" }] },
  });
  const account = await trackerAccount(ctx, atlassianAccount.id);
  await expect(callTracker(ctx, account, trackerTool("read_ticket", {
    ticketId: "https://team.atlassian.net/browse/TST-7", site: "https://other.atlassian.net",
  }, "read"))).rejects.toThrow("does not match");
  expect(tool.mock.calls.map(([, , name]) => name)).toEqual(["getAccessibleAtlassianResources"]);
});

it("selects a Linear account by the link's workspace and refuses another workspace", async () => {
  const one = { ...linearAccount, site: "Workspace One" };
  const two = { ...linearAccount, id: "linear-two", site: "Workspace Two" };
  const scoped = {
    ...ctx,
    serviceAccount: (id: string) => [one, two].find((account) => account.id === id),
    serviceAccounts: () => [one, two],
  };
  await expect(readTrackerAccount(scoped, { ticketId: "https://linear.app/workspace-two/issue/ENG-3" }))
    .resolves.toMatchObject({ id: "linear-two", bridge: "linear", site: "Workspace Two" });
  await expect(readTrackerAccount(scoped, { ticketId: "https://linear.app/workspace-three/issue/ENG-3" }))
    .rejects.toThrow("Connect the Linear workspace");
  const single = { ...ctx, serviceAccount: (id: string) => id === one.id ? one : undefined, serviceAccounts: () => [one] };
  await expect(readTrackerAccount(single, { ticketId: "https://linear.app/workspace-two/issue/ENG-3" }))
    .rejects.toThrow("Connect the Linear workspace");
});

it("refuses an explicit account whose host or workspace does not match the link", async () => {
  await expect(readTrackerAccount(ctx, { account: github.id, ticketId: "https://gitlab.com/team/repo/issues/1" }))
    .rejects.toThrow("selected account");
  const linear = { ...linearAccount, site: "Workspace One" };
  const scoped = { ...ctx, serviceAccount: (id: string) => id === linear.id ? linear : undefined, serviceAccounts: () => [linear] };
  await expect(readTrackerAccount(scoped, { account: linear.id, ticketId: "https://linear.app/workspace-two/issue/ENG-3" }))
    .rejects.toThrow("selected workspace");
});

it("maps Linear links and passes the intended status and fields to the bridge", async () => {
  const tool = vi.spyOn(bridge, "trackerBridgeTool").mockResolvedValue({ ok: true });
  const account = await trackerAccount(ctx, linearAccount.id);
  const ticketId: string = "https://linear.app/workspace/issue/ENG-3/login";
  await callTracker(ctx, account, trackerTool("change_ticket_status", { ticketId, status: "In Review" }, "read-write"));
  await callTracker(ctx, account, trackerTool("update_ticket_fields", { ticketId, fields: { priority: 2 } }, "read-write"));
  expect(tool.mock.calls.map(([account, server, name, args]) => [account, server, name, args])).toEqual([
    [linearAccount.id, "linear", "save_issue", { id: "ENG-3", state: "In Review" }],
    [linearAccount.id, "linear", "save_issue", { id: "ENG-3", priority: 2 }],
  ]);
});

it("uses the Linear read-only endpoint for ticket reads", async () => {
  const tool = vi.spyOn(bridge, "trackerBridgeTool").mockResolvedValue({ ok: true });
  const account = await trackerAccount(ctx, linearAccount.id);
  await callTracker(ctx, account, trackerTool("read_ticket", { ticketId: "ENG-3" }, "read"));
  expect(tool.mock.lastCall?.slice(0, 4)).toEqual([linearAccount.id, "linear", "get_issue", { id: "ENG-3" }]);
  expect(tool.mock.lastCall?.[4]).toMatchObject({ readOnly: true });
});

it("prefers verified Jira MCP access for automatic calls to the requested site", async () => {
  vi.spyOn(jira, "activeJiraAccount").mockResolvedValue({
    account: { id: "jira-alice", kind: "service", service: "Jira", tool: "acli", user: "alice@example.test" }, site: "one.atlassian.net",
  });
  vi.spyOn(bridge, "trackerBridgeTool").mockResolvedValue({
    data: { resources: [
      { cloudId: "first", url: "https://one.atlassian.net" },
      { cloudId: "second", url: "https://two.atlassian.net" },
    ] },
  });
  const account = await trackerAccount(ctx, "active-jira", { ticketId: "https://two.atlassian.net/browse/TST-7" });
  expect(account).toMatchObject({ id: atlassianAccount.id, bridge: "atlassian", site: "second" });
});

it("falls back to the active Jira CLI login when MCP cannot reach the same site", async () => {
  vi.spyOn(jira, "activeJiraAccount").mockResolvedValue({
    account: { id: "jira-alice", kind: "service", service: "Jira", tool: "acli", user: "alice@example.test" }, site: "two.atlassian.net",
  });
  vi.spyOn(bridge, "trackerBridgeTool").mockResolvedValue({
    data: { resources: [{ cloudId: "first", url: "https://one.atlassian.net" }] },
  });
  const account = await trackerAccount(ctx, "active-jira", { ticketId: "https://two.atlassian.net/browse/TST-7" });
  expect(account).toMatchObject({ id: "jira-alice", jira: "two.atlassian.net" });
});

it("refuses an automatic Jira call when neither transport reaches the requested site", async () => {
  vi.spyOn(jira, "activeJiraAccount").mockResolvedValue({
    account: { id: "jira-alice", kind: "service", service: "Jira", tool: "acli", user: "alice@example.test" }, site: "one.atlassian.net",
  });
  vi.spyOn(bridge, "trackerBridgeTool").mockResolvedValue({
    data: { resources: [{ cloudId: "first", url: "https://one.atlassian.net" }] },
  });
  await expect(trackerAccount(ctx, "active-jira", { ticketId: "https://three.atlassian.net/browse/TST-7" }))
    .rejects.toThrow("cannot reach this Jira site");
});

it("refuses an automatic Jira CLI fallback for a different site", async () => {
  vi.spyOn(jira, "activeJiraAccount").mockResolvedValue({
    account: { id: "jira-alice", kind: "service", service: "Jira", tool: "acli", user: "alice@example.test" }, site: "one.atlassian.net",
  });
  const cliOnly = {
    ...ctx,
    serviceAccount: (id: string) => id === linearAccount.id ? linearAccount : undefined,
    serviceAccounts: () => [linearAccount],
  };
  await expect(trackerAccount(cliOnly, "active-jira", { site: "https://two.atlassian.net" }))
    .rejects.toThrow("cannot reach this Jira site");
});

it("keeps an explicit Jira CLI account selection on the CLI", async () => {
  const active = vi.spyOn(jira, "activeJiraAccount").mockResolvedValue({
    account: { id: "jira-alice", kind: "service", service: "Jira", tool: "acli", user: "alice@example.test" }, site: "one.atlassian.net",
  });
  const bridgeTool = vi.spyOn(bridge, "trackerBridgeTool");
  const account = await trackerAccount(ctx, "jira-alice", { ticketId: "https://one.atlassian.net/browse/TST-7" });
  expect(account).toMatchObject({ id: "jira-alice", jira: "one.atlassian.net" });
  expect(active).toHaveBeenCalled();
  expect(bridgeTool).not.toHaveBeenCalled();
});

it("refuses a Jira CLI search on a different site", async () => {
  vi.spyOn(process, "baseEnv").mockReturnValue({ HOME: "/private" });
  const run = vi.spyOn(process, "run").mockResolvedValue(success({ issues: [] }));
  const account = { id: "jira-alice", jira: "one.atlassian.net", user: "alice@example.test" };
  await expect(callTracker(ctx, account, trackerTool("search_tickets", { query: "login", site: "https://two.atlassian.net" }, "read")))
    .rejects.toThrow("active Jira site");
  expect(run).not.toHaveBeenCalled();
});

it("reports the Jira CLI transition-ID limitation", async () => {
  vi.spyOn(process, "baseEnv").mockReturnValue({ HOME: "/private" });
  const run = vi.spyOn(process, "run").mockResolvedValue(success({ updated: true }));
  const account = { id: "jira-alice", jira: "one.atlassian.net", user: "alice@example.test" };
  await expect(callTracker(ctx, account, trackerTool("change_ticket_status", {
    ticketId: "https://one.atlassian.net/browse/TST-7", status: "31",
  }, "read-write"))).rejects.toThrow("status name");
  expect(run).not.toHaveBeenCalled();
});

it("edits ordinary Jira CLI fields on the active site and sends custom fields to MCP", async () => {
  vi.spyOn(jira, "activeJiraAccount").mockResolvedValue({
    account: { id: "jira-alice", kind: "service", service: "Jira", tool: "acli", user: "alice@example.test" }, site: "team.atlassian.net",
  });
  const cliCtx = {
    ...ctx,
    serviceAccount: (id: string) => id === linearAccount.id ? linearAccount : undefined,
    serviceAccounts: () => [linearAccount],
  };
  vi.spyOn(process, "baseEnv").mockReturnValue({ HOME: "/private" });
  const run = vi.spyOn(process, "run").mockResolvedValue(success({ updated: true }));
  const account = await trackerAccount(cliCtx, "active-jira", { ticketId: "https://team.atlassian.net/browse/ENG-3" });
  const ticketId: string = "https://team.atlassian.net/browse/ENG-3";
  await callTracker(cliCtx, account, trackerTool("update_ticket_fields", { ticketId, fields: { labels: ["bug", "web"], summary: "Login" } }, "read-write"));
  expect(run.mock.lastCall?.[0].argv).toEqual([
    "acli", "jira", "workitem", "edit", "--key", "ENG-3", "--yes", "--summary=Login", "--labels=bug,web", "--json",
  ]);
  await expect(callTracker(cliCtx, account, trackerTool("update_ticket_fields", {
    ticketId, fields: { customfield_10055: "new" },
  }, "read-write"))).rejects.toThrow("Atlassian MCP account");
  expect(run).toHaveBeenCalledTimes(1);
});

it("reads GitHub links and API paths with GET only and refuses anything that could choose another method", async () => {
  vi.spyOn(forgeEnv, "forgeEnv").mockResolvedValue({ GH_TOKEN: "test-token" });
  vi.spyOn(process, "baseEnv").mockReturnValue({ HOME: "/private" });
  const run = vi.spyOn(process, "run").mockResolvedValue(success({ title: "Fix login" }));
  await expect(readForge(ctx, "https://github.com/team/repo/issues/9")).resolves.toEqual({ untrusted: true, result: { title: "Fix login" } });
  expect(run.mock.lastCall?.[0].argv).toEqual(["gh", "api", "--hostname", "github.com", "--method", "GET", "repos/team/repo/issues/9"]);
  await expect(readForge(ctx, "repos/team/repo/issues/9?state=open")).resolves.toEqual({ untrusted: true, result: { title: "Fix login" } });
  expect(run.mock.lastCall?.[0].argv).toEqual(["gh", "api", "--hostname", "github.com", "--method", "GET", "repos/team/repo/issues/9?state=open"]);
  await expect(readForge(ctx, "--method POST")).rejects.toThrow("API path");
  await expect(readForge(ctx, "repos/team/repo/issues/9\n--method POST")).rejects.toThrow("API path");
  expect(run).toHaveBeenCalledTimes(2);
});

it("refuses schemes, escapes and GraphQL before any forge process runs", async () => {
  vi.spyOn(forgeEnv, "forgeEnv").mockResolvedValue({ GH_TOKEN: "test-token" });
  vi.spyOn(process, "baseEnv").mockReturnValue({ HOME: "/private" });
  const run = vi.spyOn(process, "run");
  for (const target of [
    "api/v3/https://evil.example/steal",
    "api/v4/http://127.0.0.1/admin",
    "///api/v3/https://evil.example/steal",
    "repos/team/repo/issues/9?redirect=https://evil.example",
    "graphql?query=mutation%7BdeleteIssue%7D",
    "repos/../search/issues",
    "admin/users",
  ]) {
    await expect(readForge(ctx, target)).rejects.toThrow(/API path|GraphQL/);
  }
  expect(run).not.toHaveBeenCalled();
});

it("accepts colons in search, label and query values", async () => {
  vi.spyOn(forgeEnv, "forgeEnv").mockResolvedValue({ GH_TOKEN: "test-token" });
  vi.spyOn(process, "baseEnv").mockReturnValue({ HOME: "/private" });
  const run = vi.spyOn(process, "run").mockResolvedValue(success({ items: [] }));
  const paths: string[] = [
    "search/issues?q=repo:team/repo+is:issue",
    "repos/team/repo/issues?labels=bug:critical",
    "repos/team/repo/issues/9?next=javascript:alert(1)",
  ];
  for (const path of paths) await readForge(ctx, path);
  expect(run.mock.calls.map(([input]) => input.argv.at(-1))).toEqual(paths);
});

it("refuses an API root that does not belong to the account's Git host", async () => {
  vi.spyOn(forgeEnv, "forgeEnv").mockResolvedValue({ GITLAB_TOKEN: "test-token" });
  vi.spyOn(process, "baseEnv").mockReturnValue({ HOME: "/private" });
  const run = vi.spyOn(process, "run");
  await expect(readForge(ctx, "repos/team/repo/issues/9", gitlab.id)).rejects.toThrow("account's Git host");
  expect(run).not.toHaveBeenCalled();
});

it("reads pull request checks and comments through the head commit and maps GitLab merge requests", async () => {
  vi.spyOn(forgeEnv, "forgeEnv").mockResolvedValueOnce({ GH_TOKEN: "test-token" }).mockResolvedValueOnce({ GITLAB_TOKEN: "test-token" });
  vi.spyOn(process, "baseEnv").mockReturnValue({ HOME: "/private" });
  const sha: string = "a".repeat(40);
  const run = vi.spyOn(process, "run")
    .mockResolvedValueOnce(success({ head: { sha } }))
    .mockResolvedValueOnce(success({ check_runs: [] }))
    .mockResolvedValueOnce(success([{ state: "success" }]))
    .mockResolvedValueOnce(success([{ body: "First" }]))
    .mockResolvedValueOnce(success([{ body: "Inline" }]))
    .mockResolvedValueOnce(success({ iid: 6, head_pipeline: { id: 44 } }))
    .mockResolvedValueOnce(success([{ id: 1, status: "success" }]))
    .mockResolvedValueOnce(success([{ body: "Note" }]));
  await expect(readForge(ctx, "https://github.com/team/repo/pull/12")).resolves.toEqual({
    untrusted: true,
    result: {
      pull: { head: { sha } }, checks: { check_runs: [] }, statuses: [{ state: "success" }],
      comments: [{ body: "First" }], reviewComments: [{ body: "Inline" }],
    },
  });
  expect(run.mock.calls.slice(0, 5).map(([input]) => input.argv.at(-1))).toEqual([
    "repos/team/repo/pulls/12",
    `repos/team/repo/commits/${sha}/check-runs`,
    `repos/team/repo/commits/${sha}/statuses?per_page=100`,
    "repos/team/repo/issues/12/comments?per_page=100",
    "repos/team/repo/pulls/12/comments?per_page=100",
  ]);
  await expect(readForge(ctx, "https://gitlab.com/team/sub/repo/-/merge_requests/6")).resolves.toEqual({
    untrusted: true,
    result: { pull: { iid: 6, head_pipeline: { id: 44 } }, checks: [{ id: 1, status: "success" }], comments: [{ body: "Note" }] },
  });
  expect(run.mock.calls.slice(5).map(([input]) => input.argv.at(-1))).toEqual([
    "projects/team%2Fsub%2Frepo/merge_requests/6",
    "projects/team%2Fsub%2Frepo/pipelines/44/jobs?per_page=100",
    "projects/team%2Fsub%2Frepo/merge_requests/6/notes?per_page=100",
  ]);
});

it("keeps the pull request when its checks or comments cannot be read", async () => {
  vi.spyOn(forgeEnv, "forgeEnv").mockResolvedValue({ GH_TOKEN: "test-token" });
  vi.spyOn(process, "baseEnv").mockReturnValue({ HOME: "/private" });
  const sha: string = "c".repeat(40);
  const refusal = (): process.RunResult => ({ ...success(null), code: 1, stderr: "HTTP 403" });
  const run = vi.spyOn(process, "run")
    .mockResolvedValueOnce(success({ head: { sha }, title: "Still readable" }))
    .mockResolvedValueOnce(refusal())
    .mockResolvedValueOnce(refusal())
    .mockResolvedValueOnce(refusal())
    .mockResolvedValueOnce(refusal());
  await expect(readForge(ctx, "https://github.com/team/repo/pull/12")).resolves.toEqual({
    untrusted: true,
    result: {
      pull: { head: { sha }, title: "Still readable" },
      checks: { error: "The Git host refused the request. Check the link or path and the account." },
      statuses: { error: "The Git host refused the request. Check the link or path and the account." },
      comments: { error: "The Git host refused the request. Check the link or path and the account." },
      reviewComments: { error: "The Git host refused the request. Check the link or path and the account." },
    },
  });
  expect(run).toHaveBeenCalledTimes(5);
});

it("reports a missing head commit without discarding the pull request", async () => {
  vi.spyOn(forgeEnv, "forgeEnv").mockResolvedValue({ GH_TOKEN: "test-token" });
  vi.spyOn(process, "baseEnv").mockReturnValue({ HOME: "/private" });
  vi.spyOn(process, "run")
    .mockResolvedValueOnce(success({ title: "No head" }))
    .mockResolvedValueOnce(success([]))
    .mockResolvedValueOnce(success([]));
  await expect(readForge(ctx, "https://github.com/team/repo/pull/12")).resolves.toEqual({
    untrusted: true,
    result: {
      pull: { title: "No head" },
      checks: { error: "The pull request has no head commit to check." },
      statuses: { error: "The pull request has no head commit to check." },
      comments: [],
      reviewComments: [],
    },
  });
});

it("keeps the repository base when the repository is named pulls", async () => {
  vi.spyOn(forgeEnv, "forgeEnv").mockResolvedValue({ GH_TOKEN: "test-token" });
  vi.spyOn(process, "baseEnv").mockReturnValue({ HOME: "/private" });
  const sha: string = "b".repeat(40);
  const run = vi.spyOn(process, "run")
    .mockResolvedValueOnce(success({ head: { sha } }))
    .mockResolvedValueOnce(success({ check_runs: [] }))
    .mockResolvedValueOnce(success([]));
  await readForge(ctx, "https://github.com/team/pulls/pull/12/checks");
  expect(run.mock.calls.map(([input]) => input.argv.at(-1))).toEqual([
    "repos/team/pulls/pulls/12",
    `repos/team/pulls/commits/${sha}/check-runs`,
    `repos/team/pulls/commits/${sha}/statuses?per_page=100`,
  ]);
});

it("returns a bounded excerpt instead of buffering an unlimited forge response", async () => {
  vi.spyOn(forgeEnv, "forgeEnv").mockResolvedValue({ GH_TOKEN: "test-token" });
  vi.spyOn(process, "baseEnv").mockReturnValue({ HOME: "/private" });
  const stdout: string = "x".repeat(200_000);
  const run = vi.spyOn(process, "run").mockResolvedValue({ ...success(null), stdout, truncated: true });
  await expect(readForge(ctx, "https://github.com/team/repo/issues/9")).resolves.toEqual({ untrusted: true, truncated: true, excerpt: stdout });
  expect(run.mock.lastCall?.[0].maxOutputBytes).toBe(200_000);
});

it("reads a Confluence page and searches with CQL on the linked Atlassian site", async () => {
  vi.spyOn(bridge, "trackerBridgeTools").mockResolvedValue([
    { name: "getConfluencePage", description: "Read a page", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "searchConfluenceUsingCql", description: "Search pages", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  ]);
  const tool = vi.spyOn(bridge, "trackerBridgeTool")
    .mockResolvedValueOnce({ data: { resources: [{ cloudId: "cloud-team", url: "https://team.atlassian.net" }] } })
    .mockResolvedValueOnce({ id: "123", title: "Runbook" })
    .mockResolvedValueOnce({ data: { resources: [{ cloudId: "cloud-team", url: "https://team.atlassian.net" }] } })
    .mockResolvedValueOnce({ results: [{ id: "123" }] });
  await expect(readConfluence(ctx, "https://team.atlassian.net/wiki/spaces/ENG/pages/123/Runbook")).resolves.toEqual({
    untrusted: true, page: { id: "123", title: "Runbook" },
  });
  expect(tool.mock.lastCall?.slice(0, 4)).toEqual([atlassianAccount.id, "atlassian", "getConfluencePage", { cloudId: "cloud-team", pageId: "123" }]);
  await expect(searchConfluence(ctx, 'space = "ENG"')).resolves.toEqual({ untrusted: true, result: { results: [{ id: "123" }] } });
  expect(tool.mock.lastCall?.slice(0, 4)).toEqual([atlassianAccount.id, "atlassian", "searchConfluenceUsingCql", { cloudId: "cloud-team", cql: 'space = "ENG"', limit: 30 }]);
});

it("refuses a Confluence page read when the fixed read tool is not exposed as a read", async () => {
  vi.spyOn(bridge, "trackerBridgeTools").mockResolvedValue([
    { name: "createConfluencePage", description: "Create a page", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  ]);
  const tool = vi.spyOn(bridge, "trackerBridgeTool");
  await expect(readConfluence(ctx, "https://team.atlassian.net/wiki/spaces/ENG/pages/123/Runbook")).rejects.toThrow("read tool");
  expect(tool).not.toHaveBeenCalled();
});

it("refuses a Confluence page site that does not match the link", async () => {
  vi.spyOn(bridge, "trackerBridgeTools").mockResolvedValue([
    { name: "getConfluencePage", description: "Read a page", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  ]);
  const tool = vi.spyOn(bridge, "trackerBridgeTool").mockResolvedValue({ data: { resources: [{ cloudId: "cloud-team", url: "https://team.atlassian.net" }] } });
  await expect(readConfluence(ctx, "https://team.atlassian.net/wiki/spaces/ENG/pages/123/Runbook", "https://other.atlassian.net")).rejects.toThrow("does not match");
  expect(tool.mock.calls.map(([, , name]) => name)).toEqual(["getAccessibleAtlassianResources"]);
});

it("keeps Jira linked tickets when a ticket is read with its comments", async () => {
  vi.spyOn(bridge, "trackerBridgeTools").mockResolvedValue([
    { name: "getJiraIssue", description: "Read", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  ]);
  const mcp = vi.spyOn(bridge, "trackerBridgeTool")
    .mockResolvedValueOnce({ data: { resources: [{ cloudId: "cloud-team", url: "https://team.atlassian.net" }] } })
    .mockResolvedValueOnce({ fields: { issuelinks: [{ key: "TST-8" }] } });
  const account = await trackerAccount(ctx, atlassianAccount.id);
  await callTracker(ctx, account, trackerTool("read_ticket", { ticketId: "TST-7", site: "cloud-team", includeComments: true }, "read"));
  expect(mcp.mock.lastCall?.slice(0, 4)).toEqual([atlassianAccount.id, "atlassian", "getJiraIssue", {
    cloudId: "cloud-team", issueIdOrKey: "TST-7", fields: ["summary", "description", "status", "comment", "issuelinks"],
  }]);
  vi.spyOn(process, "baseEnv").mockReturnValue({ HOME: "/private" });
  const run = vi.spyOn(process, "run").mockResolvedValue(success({ key: "TST-7" }));
  await callTracker(ctx, { id: "jira-alice", jira: "one.atlassian.net", user: "alice@example.test" }, trackerTool("read_ticket", {
    ticketId: "https://one.atlassian.net/browse/TST-7", includeComments: true,
  }, "read"));
  expect(run.mock.lastCall?.[0].argv).toEqual([
    "acli", "jira", "workitem", "view", "TST-7", "--fields", "key,summary,description,status,comment,issuelinks", "--json",
  ]);
});

it("refuses a Jira read when the fixed read tool is not exposed as a read", async () => {
  vi.spyOn(bridge, "trackerBridgeTools").mockResolvedValue([
    { name: "createJiraIssue", description: "Create", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  ]);
  const tool = vi.spyOn(bridge, "trackerBridgeTool").mockResolvedValue({ data: { resources: [{ cloudId: "cloud-team", url: "https://team.atlassian.net" }] } });
  const account = await trackerAccount(ctx, atlassianAccount.id);
  await expect(callTracker(ctx, account, trackerTool("read_ticket", { ticketId: "TST-7", site: "cloud-team" }, "read"))).rejects.toThrow("read tool");
  expect(tool.mock.calls.map(([, , name]) => name)).toEqual(["getAccessibleAtlassianResources"]);
});

it("exposes and calls only read tools of the connected Atlassian and Linear MCP servers", async () => {
  vi.spyOn(bridge, "trackerBridgeTools").mockImplementation(async (_account: string, server) => server === "atlassian" ? [
    { name: "getConfluencePage", description: "Read a page", inputSchema: { type: "object", properties: { pageId: { type: "string" }, cloudId: { type: "string" } } }, annotations: { readOnlyHint: true } },
    { name: "getConfluencePageFooterComments", description: "Read comments", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "getJiraIssueAssignableUsers", description: "Read assignable users", inputSchema: { type: "object" } },
    { name: "createConfluencePage", description: "Create a page", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "getOrCreateIssue", description: "Get or create an issue", inputSchema: { type: "object" } },
    { name: "list_and_delete", description: "List and delete", inputSchema: { type: "object" } },
    { name: "search_and_update", description: "Search and update", inputSchema: { type: "object" } },
    { name: "list_issues", description: "List issues", inputSchema: { type: "object" }, annotations: { destructiveHint: true } },
  ] : [
    { name: "list_projects", description: "List projects", inputSchema: { type: "object", properties: {} } },
    { name: "list_attachments", description: "List attachments", inputSchema: { type: "object", properties: {} } },
    { name: "get_attachment", description: "Read an attachment", inputSchema: { type: "object", properties: {} } },
    { name: "get_comment", description: "Read a comment", inputSchema: { type: "object", properties: {} } },
    { name: "list_exports", description: "List exports", inputSchema: { type: "object", properties: {} } },
    { name: "get_viewer", description: "Read the viewer", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: false } },
    { name: "create_issue", description: "Create an issue", inputSchema: { type: "object", properties: {} } },
  ]);
  const reads = await listTrackerReadTools(ctx);
  expect(reads.map(({ name }) => name)).toEqual([
    "atlassian_getConfluencePage", "atlassian_getConfluencePageFooterComments", "atlassian_getJiraIssueAssignableUsers",
    "linear_list_projects", "linear_list_attachments", "linear_get_attachment", "linear_get_comment", "linear_list_exports",
    "linear_get_viewer",
  ]);
  const tool = vi.spyOn(bridge, "trackerBridgeTool")
    .mockResolvedValueOnce({ data: { resources: [{ cloudId: "cloud-team", url: "https://team.atlassian.net" }] } })
    .mockResolvedValueOnce({ id: "123", title: "Runbook" });
  const page = reads.find(({ name }) => name === "atlassian_getConfluencePage")!;
  await expect(callTrackerReadTool(ctx, page, { link: "https://team.atlassian.net/wiki/spaces/ENG/pages/123/Runbook" })).resolves.toEqual({
    untrusted: true, result: { id: "123", title: "Runbook" },
  });
  expect(tool.mock.lastCall?.slice(0, 4)).toEqual([atlassianAccount.id, "atlassian", "getConfluencePage", { pageId: "123", cloudId: "cloud-team" }]);
});

it("requires an explicit read signal or a per-provider allowlist for MCP reads", async () => {
  vi.spyOn(bridge, "trackerBridgeTools").mockResolvedValue([
    { name: "getConfluencePage", description: "Read", inputSchema: { type: "object" } },
    { name: "customFalse", description: "Read", inputSchema: { type: "object" }, annotations: { readOnlyHint: false } },
    { name: "getIssueLinkTypes", description: "Read", inputSchema: { type: "object" }, annotations: { destructiveHint: true } },
    { name: "getOrCreateIssue", description: "Write", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "search_and_update", description: "Write", inputSchema: { type: "object" } },
    { name: "deleteissue", description: "Write", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "delete_issue", description: "Write", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "issuedelete", description: "Write", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "pagecreate", description: "Write", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "bugremove", description: "Write", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "prmerge", description: "Write", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "openPullRequest", description: "Write", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "closeIssue", description: "Write", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "mergePullRequest", description: "Write", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "postComment", description: "Write", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "commentOnIssue", description: "Write", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "addressBook", description: "Unknown", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "settings", description: "Unknown", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "openapi", description: "Unknown", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "customRead", description: "Unclassified", inputSchema: { type: "object" } },
  ]);
  const reads = await listTrackerReadTools(ctx);
  expect(reads.map(({ name }) => name)).toEqual(["atlassian_getConfluencePage"]);
});

it("checks a test-only allowlist before annotations and write substrings", () => {
  const tool = (name: string, annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean }) => ({ name, description: "", inputSchema: { type: "object" }, ...(annotations ? { annotations } : {}) });
  expect(trackerMcpReadTool(tool("addressBook", { readOnlyHint: false }), "linear", new Set(["addressBook"]))).toBe(true);
  expect(trackerMcpReadTool(tool("settings", { destructiveHint: true }), "atlassian", new Set(["settings"]))).toBe(true);
  expect(trackerMcpReadTool(tool("addressBook", { readOnlyHint: true }), "linear", new Set())).toBe(false);
  expect(trackerMcpReadTool(tool("settings", { readOnlyHint: true }), "linear", new Set())).toBe(false);
  expect(trackerMcpReadTool(tool("openapi", { readOnlyHint: true }), "linear", new Set())).toBe(false);
  expect(trackerMcpReadTool(tool("readThing", { readOnlyHint: true }), "linear", new Set())).toBe(true);
});

it("lists read tools for every connected account", async () => {
  const atlassianOne = { ...atlassianAccount, id: "atlassian-one" };
  const atlassianTwo = { ...atlassianAccount, id: "atlassian-two" };
  const linearOne = { ...linearAccount, id: "linear-one", site: "Workspace One" };
  const linearTwo = { ...linearAccount, id: "linear-two", site: "Workspace Two" };
  const scoped = {
    ...ctx,
    serviceAccount: (id: string) => [atlassianOne, atlassianTwo, linearOne, linearTwo].find((account) => account.id === id),
    serviceAccounts: () => [atlassianOne, atlassianTwo, linearOne, linearTwo],
  };
  vi.spyOn(bridge, "trackerBridgeTools").mockImplementation(async (_account: string, server) => server === "atlassian"
    ? [{ name: "getJiraIssue", description: "Read", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }]
    : [{ name: "list_issues", description: "Read", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }]);
  const reads = await listTrackerReadTools(scoped);
  expect(reads.map(({ name }) => name)).toEqual([
    "atlassian_atlassian-one_getJiraIssue", "atlassian_atlassian-two_getJiraIssue",
    "linear_linear-one_list_issues", "linear_linear-two_list_issues",
  ]);
  expect(reads.map(({ account }) => account)).toEqual(["atlassian-one", "atlassian-two", "linear-one", "linear-two"]);
});

it("selects the Atlassian account that can reach a Jira link", async () => {
  const one = { ...atlassianAccount, id: "atlassian-one", site: "one.atlassian.net" };
  const two = { ...atlassianAccount, id: "atlassian-two", site: "two.atlassian.net" };
  const scoped = {
    ...ctx,
    serviceAccount: (id: string) => [one, two].find((account) => account.id === id),
    serviceAccounts: () => [one, two],
  };
  vi.spyOn(jira, "activeJiraAccount").mockResolvedValue(null);
  const tool = vi.spyOn(bridge, "trackerBridgeTool").mockImplementation(async (account: string) => account === "atlassian-one"
    ? { data: { resources: [{ cloudId: "cloud-one", url: "https://one.atlassian.net" }] } }
    : { data: { resources: [{ cloudId: "cloud-two", url: "https://two.atlassian.net" }] } });
  const account = await trackerAccount(scoped, "active-jira", { ticketId: "https://two.atlassian.net/browse/TST-7" });
  expect(account).toMatchObject({ id: "atlassian-two", bridge: "atlassian", site: "cloud-two" });
  expect(tool.mock.calls.map(([id]) => id)).toEqual(["atlassian-one", "atlassian-two"]);
});

it("reads a Confluence page through the Atlassian account that can reach its link", async () => {
  const one = { ...atlassianAccount, id: "atlassian-one", site: "one.atlassian.net" };
  const two = { ...atlassianAccount, id: "atlassian-two", site: "two.atlassian.net" };
  const scoped = {
    ...ctx,
    serviceAccount: (id: string) => [one, two].find((account) => account.id === id),
    serviceAccounts: () => [one, two],
  };
  vi.spyOn(bridge, "trackerBridgeTools").mockResolvedValue([
    { name: "getConfluencePage", description: "Read", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  ]);
  const tool = vi.spyOn(bridge, "trackerBridgeTool").mockImplementation(async (account: string, _server: string, name: string) => {
    if (name === "getAccessibleAtlassianResources") return account === "atlassian-one"
      ? { data: { resources: [{ cloudId: "cloud-one", url: "https://one.atlassian.net" }] } }
      : { data: { resources: [{ cloudId: "cloud-two", url: "https://two.atlassian.net" }] } };
    return { id: "123", title: account };
  });
  await expect(readConfluence(scoped, "https://two.atlassian.net/wiki/spaces/ENG/pages/123/Runbook")).resolves.toEqual({
    untrusted: true, page: { id: "123", title: "atlassian-two" },
  });
  expect(tool.mock.lastCall?.slice(0, 4)).toEqual(["atlassian-two", "atlassian", "getConfluencePage", { cloudId: "cloud-two", pageId: "123" }]);
});

it("reads a Confluence page through the next account when the first cannot list the read tool", async () => {
  const one = { ...atlassianAccount, id: "atlassian-one", site: "two.atlassian.net" };
  const two = { ...atlassianAccount, id: "atlassian-two", site: "two.atlassian.net" };
  const scoped = {
    ...ctx,
    serviceAccount: (id: string) => [one, two].find((account) => account.id === id),
    serviceAccounts: () => [one, two],
  };
  vi.spyOn(bridge, "trackerBridgeTools").mockImplementation(async (account: string) => account === "atlassian-one"
    ? [{ name: "createConfluencePage", description: "Create", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }]
    : [{ name: "getConfluencePage", description: "Read", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }]);
  const tool = vi.spyOn(bridge, "trackerBridgeTool").mockImplementation(async (account: string, _server: string, name: string) => name === "getAccessibleAtlassianResources"
    ? { data: { resources: [{ cloudId: "cloud-two", url: "https://two.atlassian.net" }] } }
    : { id: "123", title: account });
  await expect(readConfluence(scoped, "https://two.atlassian.net/wiki/spaces/ENG/pages/123/Runbook")).resolves.toEqual({
    untrusted: true, page: { id: "123", title: "atlassian-two" },
  });
  expect(tool.mock.lastCall?.slice(0, 4)).toEqual(["atlassian-two", "atlassian", "getConfluencePage", { cloudId: "cloud-two", pageId: "123" }]);
});

it("searches Confluence through the Atlassian account that can reach the site", async () => {
  const one = { ...atlassianAccount, id: "atlassian-one", site: "one.atlassian.net" };
  const two = { ...atlassianAccount, id: "atlassian-two", site: "two.atlassian.net" };
  const scoped = {
    ...ctx,
    serviceAccount: (id: string) => [one, two].find((account) => account.id === id),
    serviceAccounts: () => [one, two],
  };
  vi.spyOn(bridge, "trackerBridgeTools").mockResolvedValue([
    { name: "searchConfluenceUsingCql", description: "Search", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  ]);
  const tool = vi.spyOn(bridge, "trackerBridgeTool").mockImplementation(async (account: string, _server: string, name: string) => {
    if (name === "getAccessibleAtlassianResources") return account === "atlassian-one"
      ? { data: { resources: [{ cloudId: "cloud-one", url: "https://one.atlassian.net" }] } }
      : { data: { resources: [{ cloudId: "cloud-two", url: "https://two.atlassian.net" }] } };
    return { results: [{ id: "123", account }] };
  });
  await expect(searchConfluence(scoped, 'space = "ENG"', "https://two.atlassian.net")).resolves.toEqual({
    untrusted: true, result: { results: [{ id: "123", account: "atlassian-two" }] },
  });
  expect(tool.mock.lastCall?.slice(0, 4)).toEqual(["atlassian-two", "atlassian", "searchConfluenceUsingCql", { cloudId: "cloud-two", cql: 'space = "ENG"', limit: 30 }]);
});

it("prefers the project's tracker account for Confluence search without a site", async () => {
  const one = { ...atlassianAccount, id: "atlassian-one", site: "one.atlassian.net" };
  const two = { ...atlassianAccount, id: "atlassian-two", site: "two.atlassian.net" };
  const scoped = {
    ...ctx,
    project: { ...ctx.project!, tracker: { provider: "jira" as const, account: "atlassian-two" } },
    serviceAccount: (id: string) => [one, two].find((account) => account.id === id),
    serviceAccounts: () => [one, two],
  };
  vi.spyOn(bridge, "trackerBridgeTools").mockResolvedValue([
    { name: "searchConfluenceUsingCql", description: "Search", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  ]);
  const tool = vi.spyOn(bridge, "trackerBridgeTool").mockImplementation(async (account: string, _server: string, name: string) => {
    if (name === "getAccessibleAtlassianResources") return account === "atlassian-one"
      ? { data: { resources: [{ cloudId: "cloud-one", url: "https://one.atlassian.net" }] } }
      : { data: { resources: [{ cloudId: "cloud-two", url: "https://two.atlassian.net" }] } };
    return { results: [{ id: "123", account }] };
  });
  await expect(searchConfluence(scoped, 'space = "ENG"')).resolves.toEqual({
    untrusted: true, result: { results: [{ id: "123", account: "atlassian-two" }] },
  });
  expect(tool.mock.lastCall?.slice(0, 4)).toEqual(["atlassian-two", "atlassian", "searchConfluenceUsingCql", { cloudId: "cloud-two", cql: 'space = "ENG"', limit: 30 }]);
});

it("resolves a project tracker credential alias before preferring a Confluence account", async () => {
  const one = { ...atlassianAccount, id: "atlassian-one", site: "one.atlassian.net" };
  const two = { ...atlassianAccount, id: "atlassian-two", site: "two.atlassian.net" };
  const scoped = {
    ...ctx,
    project: {
      ...ctx.project!,
      tracker: { provider: "jira" as const, account: "tracker-key" },
      credentials: { "tracker-key": "atlassian-two" },
    },
    serviceAccount: (id: string) => [one, two].find((account) => account.id === id),
    serviceAccounts: () => [one, two],
  };
  vi.spyOn(bridge, "trackerBridgeTools").mockResolvedValue([
    { name: "searchConfluenceUsingCql", description: "Search", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  ]);
  const tool = vi.spyOn(bridge, "trackerBridgeTool").mockImplementation(async (account: string, _server: string, name: string) => {
    if (name === "getAccessibleAtlassianResources") return account === "atlassian-one"
      ? { data: { resources: [{ cloudId: "cloud-one", url: "https://one.atlassian.net" }] } }
      : { data: { resources: [{ cloudId: "cloud-two", url: "https://two.atlassian.net" }] } };
    return { results: [{ id: "123", account }] };
  });
  await expect(searchConfluence(scoped, 'space = "ENG"')).resolves.toEqual({
    untrusted: true, result: { results: [{ id: "123", account: "atlassian-two" }] },
  });
  expect(tool.mock.lastCall?.slice(0, 4)).toEqual(["atlassian-two", "atlassian", "searchConfluenceUsingCql", { cloudId: "cloud-two", cql: 'space = "ENG"', limit: 30 }]);
});

it("does not prefer an active-jira project tracker for Confluence", async () => {
  const one = { ...atlassianAccount, id: "atlassian-one", site: "one.atlassian.net" };
  const two = { ...atlassianAccount, id: "atlassian-two", site: "two.atlassian.net" };
  const scoped = {
    ...ctx,
    project: { ...ctx.project!, tracker: { provider: "jira" as const, account: "active-jira" } },
    serviceAccount: (id: string) => [one, two].find((account) => account.id === id),
    serviceAccounts: () => [one, two],
  };
  vi.spyOn(bridge, "trackerBridgeTools").mockResolvedValue([
    { name: "searchConfluenceUsingCql", description: "Search", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  ]);
  const tool = vi.spyOn(bridge, "trackerBridgeTool").mockImplementation(async (account: string, _server: string, name: string) => {
    if (name === "getAccessibleAtlassianResources") return account === "atlassian-one"
      ? { data: { resources: [{ cloudId: "cloud-one", url: "https://one.atlassian.net" }] } }
      : { data: { resources: [{ cloudId: "cloud-two", url: "https://two.atlassian.net" }] } };
    return { results: [{ id: "123", account }] };
  });
  await expect(searchConfluence(scoped, 'space = "ENG"')).resolves.toEqual({
    untrusted: true, result: { results: [{ id: "123", account: "atlassian-one" }] },
  });
  expect(tool.mock.lastCall?.slice(0, 4)).toEqual(["atlassian-one", "atlassian", "searchConfluenceUsingCql", { cloudId: "cloud-one", cql: 'space = "ENG"', limit: 30 }]);
});

it("prefers the project's tracker account for a Confluence page read without a site", async () => {
  const one = { ...atlassianAccount, id: "atlassian-one", site: "one.atlassian.net" };
  const two = { ...atlassianAccount, id: "atlassian-two", site: "two.atlassian.net" };
  const scoped = {
    ...ctx,
    project: { ...ctx.project!, tracker: { provider: "jira" as const, account: "atlassian-two" } },
    serviceAccount: (id: string) => [one, two].find((account) => account.id === id),
    serviceAccounts: () => [one, two],
  };
  vi.spyOn(bridge, "trackerBridgeTools").mockResolvedValue([
    { name: "getConfluencePage", description: "Read", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  ]);
  const tool = vi.spyOn(bridge, "trackerBridgeTool").mockImplementation(async (account: string, _server: string, name: string) => {
    if (name === "getAccessibleAtlassianResources") return account === "atlassian-one"
      ? { data: { resources: [{ cloudId: "cloud-one", url: "https://one.atlassian.net" }] } }
      : { data: { resources: [{ cloudId: "cloud-two", url: "https://two.atlassian.net" }] } };
    return { id: "123", title: account };
  });
  await expect(readConfluence(scoped, "123")).resolves.toEqual({ untrusted: true, page: { id: "123", title: "atlassian-two" } });
  expect(tool.mock.lastCall?.slice(0, 4)).toEqual(["atlassian-two", "atlassian", "getConfluencePage", { cloudId: "cloud-two", pageId: "123" }]);
});

it("uses an Atlassian account's saved site for an unlinked Jira call", async () => {
  const one = { ...atlassianAccount, id: "atlassian-one", site: "one.atlassian.net" };
  const two = { ...atlassianAccount, id: "atlassian-two" };
  const scoped = {
    ...ctx,
    serviceAccount: (id: string) => [one, two].find((account) => account.id === id),
    serviceAccounts: () => [one, two],
  };
  vi.spyOn(jira, "activeJiraAccount").mockResolvedValue(null);
  vi.spyOn(bridge, "trackerBridgeTool").mockImplementation(async (account: string) => account === "atlassian-one"
    ? { data: { resources: [
      { cloudId: "cloud-one", url: "https://one.atlassian.net" },
      { cloudId: "cloud-other", url: "https://other.atlassian.net" },
    ] } }
    : { data: { resources: [{ cloudId: "cloud-two", url: "https://two.atlassian.net" }] } });
  const account = await trackerAccount(scoped, "active-jira", {});
  expect(account).toMatchObject({ id: "atlassian-one", bridge: "atlassian", site: "cloud-one" });
});

it("falls through a generic Jira account failure to a healthy account", async () => {
  const one = { ...atlassianAccount, id: "atlassian-one" };
  const two = { ...atlassianAccount, id: "atlassian-two", site: "two.atlassian.net" };
  const scoped = {
    ...ctx,
    serviceAccount: (id: string) => [one, two].find((account) => account.id === id),
    serviceAccounts: () => [one, two],
  };
  vi.spyOn(jira, "activeJiraAccount").mockResolvedValue(null);
  vi.spyOn(bridge, "trackerBridgeTool").mockImplementation(async (account: string) => {
    if (account === "atlassian-one") throw new Error("invalid site list");
    return { data: { resources: [{ cloudId: "cloud-two", url: "https://two.atlassian.net" }] } };
  });
  const account = await trackerAccount(scoped, "active-jira", { ticketId: "https://two.atlassian.net/browse/TST-7" });
  expect(account).toMatchObject({ id: "atlassian-two", bridge: "atlassian", site: "cloud-two" });
});

it.each([
  ["auth", new bridge.TrackerMcpAuthError("linear-bad", "linear")],
  ["unavailable", new bridge.TrackerMcpUnavailableError("linear")],
  ["generic", new Error("invalid tool list")],
])("lists the healthy account's read tools when another account fails with %s", async (_kind, failure) => {
  const good = { ...linearAccount, id: "linear-good", site: "Workspace Good" };
  const bad = { ...linearAccount, id: "linear-bad", site: "Workspace Bad" };
  const scoped = {
    ...ctx,
    serviceAccount: (id: string) => [good, bad].find((account) => account.id === id),
    serviceAccounts: () => [good, bad],
  };
  vi.spyOn(bridge, "trackerBridgeTools").mockImplementation(async (account: string) => {
    if (account === "linear-bad") throw failure;
    return [{ name: "list_issues", description: "Read", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }];
  });
  const reads = await listTrackerReadTools(scoped);
  expect(reads.map(({ name, account }) => [name, account])).toEqual([["linear_linear-good_list_issues", "linear-good"]]);
});

it("derives a generic Atlassian read's Cloud ID from the link instead of the model's value", async () => {
  vi.spyOn(bridge, "trackerBridgeTools").mockResolvedValue([
    { name: "getJiraIssue", description: "Read", inputSchema: { type: "object", properties: { cloudId: { type: "string" }, issueIdOrKey: { type: "string" } } }, annotations: { readOnlyHint: true } },
  ]);
  const [read] = await listTrackerReadTools(ctx);
  const tool = vi.spyOn(bridge, "trackerBridgeTool")
    .mockResolvedValueOnce({ data: { resources: [
      { cloudId: "cloud-team", url: "https://team.atlassian.net" },
      { cloudId: "cloud-other", url: "https://other.atlassian.net" },
    ] } })
    .mockResolvedValueOnce({ ok: true });
  await callTrackerReadTool(ctx, read!, { link: "https://team.atlassian.net/browse/TST-7", cloudId: "cloud-other", issueIdOrKey: "TST-7" });
  expect(tool.mock.lastCall?.[3]).toMatchObject({ cloudId: "cloud-team", issueIdOrKey: "TST-7" });
});

it("refuses a generic Linear read whose link belongs to another workspace", async () => {
  const linear = { ...linearAccount, site: "Workspace One" };
  const scoped = { ...ctx, serviceAccount: (id: string) => id === linear.id ? linear : undefined, serviceAccounts: () => [linear] };
  vi.spyOn(bridge, "trackerBridgeTools").mockResolvedValue([
    { name: "list_issues", description: "Read", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  ]);
  const [read] = await listTrackerReadTools(scoped);
  const call = vi.spyOn(bridge, "trackerBridgeTool");
  await expect(callTrackerReadTool(scoped, read!, { link: "https://linear.app/workspace-two/issue/ENG-3" })).rejects.toThrow("selected workspace");
  expect(call).not.toHaveBeenCalled();
});

it("refuses a generic Linear read whose link has a workspace the account does not record", async () => {
  const scoped = { ...ctx, serviceAccount: (id: string) => id === linearAccount.id ? linearAccount : undefined, serviceAccounts: () => [linearAccount] };
  vi.spyOn(bridge, "trackerBridgeTools").mockResolvedValue([
    { name: "list_issues", description: "Read", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  ]);
  const [read] = await listTrackerReadTools(scoped);
  const call = vi.spyOn(bridge, "trackerBridgeTool");
  await expect(callTrackerReadTool(scoped, read!, { link: "https://linear.app/workspace-two/issue/ENG-3" })).rejects.toThrow("Connect the Linear workspace");
  expect(call).not.toHaveBeenCalled();
});

it.each([
  ["auth", new bridge.TrackerMcpAuthError(atlassianAccount.id, "atlassian")],
  ["unavailable", new bridge.TrackerMcpUnavailableError("atlassian")],
])("falls back to the active Jira CLI login when MCP is %s and its site matches", async (_kind, error) => {
  vi.spyOn(jira, "activeJiraAccount").mockResolvedValue({
    account: { id: "jira-alice", kind: "service", service: "Jira", tool: "acli", user: "alice@example.test" }, site: "team.atlassian.net",
  });
  vi.spyOn(bridge, "trackerBridgeTool").mockRejectedValue(error);
  const account = await trackerAccount(ctx, "active-jira", { ticketId: "https://team.atlassian.net/browse/TST-7" });
  expect(account).toMatchObject({ id: "jira-alice", jira: "team.atlassian.net" });
});

it("keeps the MCP error when its site does not match the active Jira CLI site", async () => {
  vi.spyOn(jira, "activeJiraAccount").mockResolvedValue({
    account: { id: "jira-alice", kind: "service", service: "Jira", tool: "acli", user: "alice@example.test" }, site: "other.atlassian.net",
  });
  vi.spyOn(bridge, "trackerBridgeTool").mockRejectedValue(new bridge.TrackerMcpAuthError(atlassianAccount.id, "atlassian"));
  await expect(trackerAccount(ctx, "active-jira", { ticketId: "https://team.atlassian.net/browse/TST-7" })).rejects.toThrow("Sign in to Atlassian");
});

it("caches the MCP tool list across read calls", async () => {
  const list = vi.spyOn(bridge, "trackerBridgeTools").mockResolvedValue([
    { name: "getConfluencePage", description: "Read", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  ]);
  await listTrackerReadTools(ctx);
  await listTrackerReadTools(ctx);
  expect(list).toHaveBeenCalledTimes(2);
});

it("skips a tracker account that cannot list tools instead of failing the whole list", async () => {
  vi.spyOn(bridge, "trackerBridgeTools").mockRejectedValue(new bridge.TrackerMcpAuthError(atlassianAccount.id, "atlassian"));
  await expect(listTrackerReadTools(ctx)).resolves.toEqual([]);
});

it("reports an Atlassian login failure when a Confluence read cannot list its tools", async () => {
  vi.spyOn(bridge, "trackerBridgeTools").mockResolvedValue([
    { name: "getConfluencePage", description: "Read", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  ]);
  vi.spyOn(bridge, "trackerBridgeTool").mockRejectedValue(new bridge.TrackerMcpAuthError(atlassianAccount.id, "atlassian"));
  await expect(readConfluence(ctx, "https://team.atlassian.net/wiki/spaces/ENG/pages/123/Runbook")).rejects.toThrow("Sign in to Atlassian");
});

it("maps GitHub files and GitLab files and pipelines to GET API paths", async () => {
  vi.spyOn(forgeEnv, "forgeEnv").mockResolvedValue({ GH_TOKEN: "test-token", GITLAB_TOKEN: "test-token" });
  vi.spyOn(process, "baseEnv").mockReturnValue({ HOME: "/private" });
  const run = vi.spyOn(process, "run")
    .mockResolvedValueOnce(success({ content: "aGVsbG8=" }))
    .mockResolvedValueOnce(success("hello"))
    .mockResolvedValueOnce(success({ id: 44 }));
  await readForge(ctx, "https://github.com/team/repo/blob/main/src/index.ts");
  expect(run.mock.lastCall?.[0].argv).toEqual(["gh", "api", "--hostname", "github.com", "--method", "GET", "repos/team/repo/contents/src/index.ts?ref=main"]);
  await readForge(ctx, "https://gitlab.com/team/sub/repo/-/blob/main/src/index.ts");
  expect(run.mock.lastCall?.[0].argv).toEqual([
    "glab", "api", "--hostname", "gitlab.com", "--method", "GET", "projects/team%2Fsub%2Frepo/repository/files/src%2Findex.ts/raw?ref=main",
  ]);
  await readForge(ctx, "https://gitlab.com/team/sub/repo/-/pipelines/44");
  expect(run.mock.lastCall?.[0].argv).toEqual(["glab", "api", "--hostname", "gitlab.com", "--method", "GET", "projects/team%2Fsub%2Frepo/pipelines/44"]);
});

it("maps repository, release, action, commit and merge request links to API paths", async () => {
  vi.spyOn(forgeEnv, "forgeEnv").mockResolvedValue({ GH_TOKEN: "test-token", GITLAB_TOKEN: "test-token" });
  vi.spyOn(process, "baseEnv").mockReturnValue({ HOME: "/private" });
  const run = vi.spyOn(process, "run").mockResolvedValue(success({ ok: true }));
  const cases: [string, string][] = [
    ["https://github.com/team/repo/pull/12/files", "repos/team/repo/pulls/12/files"],
    ["https://github.com/team/repo/releases/tag/v1.2.3", "repos/team/repo/releases/tags/v1.2.3"],
    ["https://github.com/team/repo/actions", "repos/team/repo/actions/runs"],
    ["https://github.com/team/repo/commits", "repos/team/repo/commits"],
    ["https://github.com/team", "users/team"],
    ["https://github.com/orgs/team", "orgs/team"],
    ["https://github.com/orgs/team/repositories", "orgs/team/repos"],
    ["https://github.com/orgs/team/people", "orgs/team/members"],
    ["https://gitlab.com/team/sub/repo/-/merge_requests/6/diffs", "projects/team%2Fsub%2Frepo/merge_requests/6/diffs"],
  ];
  for (const [link] of cases) await readForge(ctx, link);
  expect(run.mock.calls.map(([input]) => input.argv.at(-1))).toEqual(cases.map(([, path]) => path));
});
