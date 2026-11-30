import { atlassianAccount, linearAccount } from "@pecore/schemas";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiProject } from "../../test/api-project";
import { callProjectTracker, callTrackerRead, NodeProposal, runApprovedNode } from "./node-tools";
import { clearTrackerToolCache } from "./tracker-tools";
import type { Engine } from "../main";
import type * as Atlassian from "../accounts/atlassian";
import * as jira from "../accounts/jira";

const state = vi.hoisted(() => ({
  calls: [] as { account: string; server: string; name: string; args: Record<string, unknown> }[],
  expired: true,
}));

vi.mock("../accounts/atlassian", async (importOriginal) => {
  const actual = await importOriginal<typeof Atlassian>();
  return {
    ...actual,
    trackerBridgeTool: async (account: string, server: string, name: string, args: Record<string, unknown>) => {
      state.calls.push({ account, server, name, args });
      if (state.expired) throw new actual.TrackerMcpAuthError(account, server as "atlassian" | "linear");
      if (name === "getAccessibleAtlassianResources") return { resources: [{ cloudId: "cloud-team", url: "https://team.atlassian.net", products: [{ id: "jira" }] }] };
      return { site: args.cloudId ?? null, key: args.issueIdOrKey ?? null };
    },
    trackerBridgeTools: async (_account: string, server: string) => server === "atlassian" ? [
      { name: "getJiraIssue", description: "Read an issue", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
      { name: "searchJiraIssuesUsingJql", description: "Search issues", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    ] : [],
  };
});

beforeEach(() => {
  vi.spyOn(jira, "activeJiraAccount").mockResolvedValue(null);
});

afterEach(() => {
  state.calls.length = 0;
  state.expired = true;
  clearTrackerToolCache();
  vi.restoreAllMocks();
});

async function serviceAccount(engine: Engine): Promise<void> {
  const accounts = engine.global().accounts.accounts;
  engine.configuration.write({ accounts: { accounts: [...accounts, atlassianAccount] } });
  await engine.reloadGlobal();
}

it("uses Jira from chat and rejects an approval after the account changes", async () => {
  const { engine, close } = await apiProject();
  try {
    await serviceAccount(engine);
    const { ctx } = engine.project("demo");
    ctx.project = { ...ctx.project, tracker: { provider: "jira", account: atlassianAccount.id } };
    const input = { ticketId: "TST-7", site: "team.atlassian.net" };
    await expect(callTrackerRead(engine, "demo", "read_ticket", input)).rejects.toThrow("Sign in to Atlassian");
    state.expired = false;
    await expect(callProjectTracker(engine, "demo", "read_ticket", input)).rejects.toThrow("tracker read path");
    expect((await callTrackerRead(engine, "demo", "read_ticket", input)).value).toEqual({ untrusted: true, ticket: { site: "cloud-team", key: "TST-7" } });
    const snapshot = engine.global();
    vi.spyOn(engine, "global").mockReturnValue({ ...snapshot, settings: { ...snapshot.settings, protectedMode: true } });
    try {
      const proposed = await callProjectTracker(engine, "demo", "comment_ticket", { ...input, text: "Ship it" });
      expect(proposed.value).toEqual({ state: "awaiting_answer" });
      expect(state.calls.some(({ name }) => name === "addCommentToJiraIssue")).toBe(false);
      const approval = NodeProposal.parse("nodeProposal" in proposed.target ? proposed.target.nodeProposal : null);
      await runApprovedNode(engine, approval);
      expect(state.calls.at(-1)).toMatchObject({ name: "addCommentToJiraIssue", args: { cloudId: "cloud-team", issueIdOrKey: "TST-7", commentBody: "Ship it" } });
      ctx.serviceAccount = (id) => id === linearAccount.id ? linearAccount : undefined;
      ctx.project = { ...ctx.project, tracker: { provider: "linear", account: linearAccount.id } };
      await expect(runApprovedNode(engine, approval)).rejects.toThrow("account or ticket target changed");
      ctx.serviceAccount = (id) => id === atlassianAccount.id ? { ...atlassianAccount, user: "other@example.test" } : undefined;
      ctx.project = { ...ctx.project, tracker: { provider: "jira", account: atlassianAccount.id } };
      await expect(runApprovedNode(engine, approval)).rejects.toThrow("account or ticket target changed");
      ctx.serviceAccount = (id) => id === linearAccount.id ? linearAccount : undefined;
      ctx.project = { ...ctx.project, tracker: { provider: "linear", account: linearAccount.id } };
      await callTrackerRead(engine, "demo", "search_tickets", { query: "login" });
      expect(state.calls.at(-1)).toMatchObject({ name: "list_issues", args: { query: "login", limit: 30 } });
    } finally {
      vi.restoreAllMocks();
    }
  } finally {
    await close();
  }
});

it("confirms every Jira write before calling the bridge", async () => {
  const { engine, close } = await apiProject();
  try {
    await serviceAccount(engine);
    state.expired = false;
    const { ctx } = engine.project("demo");
    ctx.project = { ...ctx.project, tracker: { provider: "jira", account: atlassianAccount.id } };
    const writes = [
      { name: "comment_ticket", input: { text: "Ship it" }, tool: "addCommentToJiraIssue", args: { commentBody: "Ship it" } },
      { name: "change_ticket_status", input: { status: "31" }, tool: "transitionJiraIssue", args: { transition: { id: "31" } } },
      { name: "update_ticket_fields", input: { fields: { customfield_10055: "value" } }, tool: "editJiraIssue", args: { fields: { customfield_10055: "value" } } },
    ];
    for (const write of writes) {
      const proposed = await callProjectTracker(engine, "demo", write.name, { ticketId: "TST-7", site: "team.atlassian.net", ...write.input });
      expect(proposed.value).toEqual({ state: "awaiting_answer" });
      expect(state.calls.some(({ name }) => name === write.tool)).toBe(false);
      const approval = NodeProposal.parse("nodeProposal" in proposed.target ? proposed.target.nodeProposal : null);
      await runApprovedNode(engine, approval);
      expect(state.calls.at(-1)).toMatchObject({
        name: write.tool, args: { cloudId: "cloud-team", issueIdOrKey: "TST-7", ...write.args },
      });
    }
  } finally {
    await close();
  }
});
