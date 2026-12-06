import { describe, expect, it } from "vitest";
import type { NodeInput } from "./node";
import { AgentNode, automaticOutputs, Node, placeholderEnvName, workflowNodeOutcomes, unknownPlaceholders } from "./node";

const githubPr = {
  name: "github-pr",
  description: "Open a pull request on GitHub for the pushed job branch, or move an existing one to the job's target branch",
  kind: "command",
  account: "project.account",
  inputs: ["spec"],
  optionalInputs: ["pull_request"],
  outcomes: ["opened", "failed"],
  outputs: { opened: "sha" },
  failOutcomes: ["failed"],
  filesAccess: "none",
  script: 'gh pr create --head "$PECORE_JOB_BRANCH"',
  outcomeRules: [
    { exitCode: 0, outcome: "opened" },
    { exitCode: "other", outcome: "failed" },
  ],
  outputRules: { opened: { stdoutLastLine: "url" } },
  probe: ["gh", "pr", "list", "--repo", "{project.repo.owner}/{project.repo.name}", "--head", "{job.branch}", "--base", "{job.target}", "--json", "url", "--jq", ".[0].url // empty"],
  timeoutSec: 120,
};

const writeCode = {
  name: "write-code",
  description: "Fills the stubs; never edits tests",
  kind: "agent",
  prompt: "write-code.md",
  agent: { tier: "strong" },
  outcomes: ["done", "tests_disputed"],
  outputs: { tests_disputed: "feedback" },
  filesAccess: "write",
  timeoutSec: 3600,
};

const review = { name: "review", description: "Review the job", kind: "human", interface: "code-review", outcomes: ["approved", "changes_requested", "rejected"], outputs: { approved: "code_review", changes_requested: "code_review", rejected: "code_review" } };

const poll = {
  name: "poll", description: "Poll a condition", kind: "command", script: "true",
  filesAccess: "read", timeoutSec: 30, outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
};

const issues = (value: unknown) => {
  const r = Node.safeParse(value);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};

describe("node schema", () => {
  it("validates Tracker permissions only on Agent nodes", () => {
    expect(AgentNode.parse(writeCode).tracker).toBeUndefined();
    expect(AgentNode.parse({ ...writeCode, tracker: { access: "read", account: "atlassian" } }).tracker)
      .toEqual({ access: "read", account: "atlassian" });
    expect(AgentNode.safeParse({ ...writeCode, tracker: { access: "read-write" } }).success).toBe(false);
    expect(AgentNode.safeParse({ ...writeCode, tracker: { access: "none", account: "atlassian" } }).success).toBe(false);
    expect(Node.safeParse({ ...githubPr, tracker: { access: "read", account: "atlassian" } }).success).toBe(false);
  });

  it("accepts the delivery node of design 3.1", () => {
    expect(issues(githubPr)).toEqual([]);
    const n = Node.parse(githubPr);
    expect(n.kind === "command" && n.retry).toBe(1);
  });

  it("accepts an agent node and fills defaults", () => {
    const n = Node.parse(writeCode);
    expect(n.kind === "agent" && n.agentSession).toBe("job");
    const empty: Node = Node.parse({ ...writeCode, outputs: undefined });
    expect(empty.kind === "agent" && empty.outputs).toEqual({});
  });

  it("validates agent session values", () => {
    for (const agentSession of ["job", "node", "new"]) {
      expect(Node.parse({ ...writeCode, agentSession })).toMatchObject({ agentSession });
    }
    expect(Node.safeParse({ ...writeCode, agentSession: "shared" }).success).toBe(false);
    expect(Node.safeParse({ ...githubPr, agentSession: "node" }).success).toBe(false);
    expect(Node.safeParse({ ...githubPr, agentContext: "isolated" }).success).toBe(false);
  });

  it("gives each outcome at most one output, of a known type, on a known outcome", () => {
    expect(issues({ ...writeCode, outputs: { done: "feedback", tests_disputed: "code_review" } })).toEqual([]);
    expect(issues({ ...writeCode, outputs: { merged: "feedback" } })).toContain("outputs.merged: merged is not in outcomes");
    expect(issues({ ...writeCode, outputs: { done: "risk" } }).length).toBeGreaterThan(0);
    expect(issues({ ...writeCode, outputs: { done: ["feedback", "spec"] } }).length).toBeGreaterThan(0);
  });

  it("declares inputs only on commands", () => {
    expect(issues({ ...writeCode, inputs: ["spec"] }).length).toBeGreaterThan(0);
    expect(issues({ ...review, inputs: ["diff"] }).length).toBeGreaterThan(0);
    expect(issues({ ...githubPr, optionalInputs: ["spec"] })).toContain("optionalInputs.0: spec is already a required input");
  });

  it("drops the agent output schema", () => {
    expect(issues({ ...writeCode, outputSchema: { type: "object" } }).length).toBeGreaterThan(0);
  });

  it("allows repeat checks only with an account", () => {
    expect(issues({ ...githubPr, account: undefined })).toContain("probe: Choose a Git hosting account to use this setting.");
    expect(issues({ ...githubPr, script: "" })).toContain("script: Enter a command script.");
    expect(issues({ ...githubPr, probe: undefined })).toEqual([]);
  });

  it("accepts an optional account and rejects unknown Command fields", () => {
    const command: NodeInput = { name: "check", description: "Run a check", kind: "command", script: "true",
      filesAccess: "read", timeoutSec: 30, outcomes: ["done"], outcomeRules: [{ exitCode: 0, outcome: "done" }] };
    expect(issues({ ...command, script: "" })).toContain("script: Enter a command script.");
    expect(issues(command)).toEqual([]);
    expect(issues({ ...command, account: "gh-user" })).toEqual([]);
    expect(issues({ ...command, account: "gh-user", filesAccess: "write" })).toEqual([]);
    for (const unknown of [{ command: ["true"] }, { kind: "repository" }, { credentials: ["gh-user"] }, { runsAs: "engine" }, { probe: ["true"] }, { readOnly: true }]) {
      expect(Node.safeParse({ ...command, ...unknown }).success).toBe(false);
    }
  });

  it("uses one Files Access model on Agent and Command nodes", () => {
    expect(issues({ ...writeCode, filesAccess: "none" })).toContain("filesAccess: Agent nodes run in the job's files. Choose Read or Write.");
    expect(issues({ ...writeCode, filesAccess: "read" })).toEqual([]);
    expect(issues({ ...writeCode, changesFiles: true }).length).toBeGreaterThan(0);
    expect(issues({ ...githubPr, filesAccess: "write" })).toEqual([]);
    expect(issues({ ...githubPr, changesFiles: true }).length).toBeGreaterThan(0);
  });


  it("rejects failOutcomes and rule outcomes not in outcomes", () => {
    expect(issues({ ...githubPr, failOutcomes: ["broken"] })).toContain("failOutcomes.0: broken is not in outcomes");
    expect(issues({ ...githubPr, outcomeRules: [{ exitCode: 0, outcome: "merged" }] })).toContain("outcomeRules.0.outcome: merged is not in outcomes");
  });

  it("reserves pending and timeout for a waiting node", () => {
    const wait = { intervalSec: 30, timeoutSec: 300 };
    expect(issues({ ...poll, wait })).toEqual([]);
    expect(issues({ ...poll, wait, outcomes: ["success", "timeout"] })).toContain("outcomes.1: Timeout is set by the engine at the deadline.");
    expect(issues({ ...poll, wait, failOutcomes: ["timeout"] })).toEqual([]);
    expect(issues({ ...poll, wait, failOutcomes: ["pending"] })).toContain("failOutcomes.0: Pending schedules another check.");
    expect(issues({ ...poll, wait, outputs: { pending: "feedback" } })).toContain("outputs.pending: Wait outcomes do not produce artifacts.");
    expect(issues({ ...poll, wait, outputs: { timeout: "feedback" } })).toContain("outputs.timeout: Wait outcomes do not produce artifacts.");
    expect(workflowNodeOutcomes(["success", "pending", "timeout"], true)).toEqual(["success", "timeout"]);
    expect(workflowNodeOutcomes(["success", "timeout"], false)).toEqual(["success", "timeout"]);
  });

  it("pairs each command output with an output rule on the same outcome", () => {
    expect(issues({ ...githubPr, outputRules: { failed: { file: "x" } } })).toEqual(expect.arrayContaining(["outputRules.failed: failed has no output", "outputs.opened: opened needs an output rule"]));
  });

  it("requires exactly one of tier and profiles on agent nodes", () => {
    expect(issues({ ...writeCode, agent: {} })).toContain("agent: exactly one of tier and profiles");
  });

  it("rejects unknown fields", () => {
    expect(issues({ ...writeCode, colour: "red" }).length).toBeGreaterThan(0);
  });

  it("lists the outputs the engine adds", () => {
    expect(automaticOutputs(Node.parse(writeCode))).toEqual(["diff"]);
    expect(automaticOutputs(Node.parse({ ...writeCode, filesAccess: "read" }))).toEqual([]);
    expect(automaticOutputs(Node.parse(githubPr))).toEqual([]);
    expect(automaticOutputs(Node.parse(review))).toEqual([]);
  });
});

it("rejects the former CLI Tracker kind", () => {
  const input = { kind: "tracker", name: "read-ticket", description: "Read a ticket", provider: "github",
    account: "project.account", script: "echo checked", outcomes: ["done"], outcomeRules: [{ exitCode: 0, outcome: "done" }] };
  expect(Node.safeParse(input).success).toBe(false);
});

it("rejects the former MCP Tracker kind", () => {
  const node = { kind: "tracker", mode: "mcp", provider: "jira", name: "jira-mcp", description: "Read Jira",
    server: "atlassian", tool: "getJiraIssue", account: "atlassian", arguments: { cloudId: "{params.cloudId}" },
    outcomes: ["done"], outputs: { done: "document" }, outcomeRules: [{ exitCode: 0, outcome: "done" }] };
  expect(Node.safeParse(node).success).toBe(false);
});

describe("human node", () => {
  it("chooses an interface and removes kind tags", () => {
    expect(issues({ ...review, interface: undefined }).length).toBeGreaterThan(0);
    expect(issues({ ...review, interface: "video-call" }).length).toBeGreaterThan(0);
    const decision: Node = Node.parse({ name: "pick", description: "Choose a branch", kind: "human", interface: "decision", outcomes: ["yes", "no"], tags: ["Human", "decision", "Run command"] });
    expect(decision).toMatchObject({ kind: "human", interface: "decision", tags: ["decision"] });
  });

  it("gives review interfaces result names", () => {
    expect(issues(review)).toEqual([]);
    expect(issues({ ...review, interface: "report-review", outcomes: ["approved", "changes_requested", "rejected"], outputs: { changes_requested: "feedback" } })).toEqual([]);
    expect(issues({ ...review, outcomes: ["approve", "reject"], outputs: {} })).toContain("outcomes: Code review needs approved, changes_requested, rejected");
  });

  it("lets a person write feedback or a code review", () => {
    expect(issues({ ...review, outputs: { approved: "spec", changes_requested: "code_review", rejected: "code_review" } })).toContain("outputs.approved: Choose feedback or a code review for human input.");
  });

  it("requires a code review to hand on the code review for every result", () => {
    expect(issues({ ...review, outputs: { changes_requested: "code_review" } })).toEqual(expect.arrayContaining([
      "outputs.approved: A code review hands on the code review for every result.",
      "outputs.rejected: A code review hands on the code review for every result.",
    ]));
  });

  it("skips a human code review only when allowed and when it is the review interface", () => {
    expect(issues({ ...review, skipWhenNoRiskSnippets: true })).toEqual([]);
    expect(issues({ ...review, interface: "report-review", outputs: { changes_requested: "feedback" }, skipWhenNoRiskSnippets: true })).toContain("skipWhenNoRiskSnippets: Only a code review can skip itself.");
  });

  it("rejects unknown human fields", () => {
    expect(issues({ ...review, mode: "review" }).length).toBeGreaterThan(0);
    expect(issues({ ...review, reviewView: "code" }).length).toBeGreaterThan(0);
    expect(issues({ ...review, answer: true }).length).toBeGreaterThan(0);
  });
});

describe("placeholders", () => {
  it("knows every placeholder of design 3.1", () => {
    const all = "{params.suite} {job.id} {job.title} {job.branch} {job.base} {job.oldBase} {job.target} {job.commit} {ticket.id} {workdir} {project.repoDir} {project.repo.url} {project.repo.owner} {project.repo.name}";
    expect(unknownPlaceholders(all)).toEqual([]);
  });

  it("rejects input path placeholders and source placeholders outside sources", () => {
    expect(unknownPlaceholders("{inputs.spec.path} {comment.path}")).toEqual(["{inputs.spec.path}", "{comment.path}"]);
  });

  it("ignores jq expressions", () => {
    expect(unknownPlaceholders('select(.state=="MERGED") | .state')).toEqual([]);
  });

  it("names environment variables as in design 3.1", () => {
    expect(placeholderEnvName("job.branch")).toBe("PECORE_JOB_BRANCH");
    expect(placeholderEnvName("project.repoDir")).toBe("PECORE_PROJECT_REPODIR");
    expect(placeholderEnvName("ticket.id")).toBe("PECORE_TICKET_ID");
  });
});
