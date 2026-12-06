import { describe, expect, it } from "vitest";
import { Workflow, WorkflowNode } from "./workflow";

const feature = {
  name: "feature-to-pr",
  description: "New feature on existing code: spec, tests, code, checks, review, commit, PR",
  start: "spec",
  ends: [
    { from: "spec", on: "rejected", result: "not_delivered" },
    { from: "human", on: "rejected", result: "not_delivered" },
    { from: "commit", on: "failure", result: "failed" },
    { from: "delivery", on: "success", result: "succeeded" },
  ],
  nodes: {
    spec: { use: "review-spec" },
    tests: { use: "write-tests", reads: ["spec", "tests-check", "code"] },
    "tests-check": { use: "typecheck" },
    code: { use: "write-code", reads: ["spec", "lint", "types", "test", "review", "human", "delivery"] },
    lint: { use: "eslint" },
    types: { use: "typecheck" },
    test: { use: "vitest", params: { suite: "unit" } },
    review: { use: "code-review", reads: ["spec", "lint", "types", "test"], agent: { providerNot: ["code"] } },
    human: { use: "human-code-review", reads: ["review"] },
    commit: { use: "git-commit" },
    delivery: { use: "delivery", reads: ["spec", "lint", "types", "test"] },
  },
  edges: [
    { from: "spec", on: "success", to: "tests" },
    { from: "tests", on: "success", to: "tests-check" },
    { from: "tests-check", on: "failure", to: "tests", maxRounds: 3 },
    { from: "tests-check", on: "success", to: "code" },
    { from: "code", on: "success", to: "lint" },
    { from: "code", on: "tests_disputed", to: "tests", maxRounds: 2 },
    { from: "lint", on: "success", to: "types" },
    { from: "types", on: "success", to: "test" },
    { from: "lint", on: "failure", to: "code", maxRounds: 3 },
    { from: "types", on: "failure", to: "code", maxRounds: 3 },
    { from: "test", on: "failure", to: "code", maxRounds: 3 },
    { from: "test", on: "success", to: "review" },
    { from: "review", on: "changes_requested", to: "code", maxRounds: 3 },
    { from: "review", on: "approved", to: "human" },
    { from: "human", on: "approved", to: "commit" },
    { from: "human", on: "changes_requested", to: "code" },
    { from: "commit", on: "success", to: "delivery" },
    { from: "delivery", on: "needs_rework", to: "code" },
  ],
};

const issues = (value: unknown) => {
  const r = Workflow.safeParse(value);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};

describe("workflow schema", () => {
  it("validates agent step overrides", () => {
    const step: WorkflowNode = WorkflowNode.parse({ use: "write-code", agentId: "reviewer", agentSession: "new" });
    expect(step).toMatchObject({ agentId: "reviewer", agentSession: "new" });
    expect(WorkflowNode.parse({ use: "write-code" })).not.toHaveProperty("agentSession");
    for (const agentSession of ["job", "node", "new"]) {
      expect(WorkflowNode.parse({ use: "write-code", agentSession })).toMatchObject({ agentSession });
    }
    expect(WorkflowNode.safeParse({ use: "write-code", agentSession: "isolated" }).success).toBe(false);
    expect(WorkflowNode.safeParse({ use: "write-code", agentId: "assistant" }).success).toBe(false);
  });

  it("accepts Unblock child jobs on a step", () => {
    expect(WorkflowNode.parse({ use: "git-commit", unblockChildJobs: true })).toMatchObject({ unblockChildJobs: true });
    expect(WorkflowNode.parse({ use: "git-commit" })).not.toHaveProperty("unblockChildJobs");
    expect(WorkflowNode.safeParse({ use: "git-commit", unblockChildJobs: "yes" }).success).toBe(false);
  });

  it("accepts the feature workflow of design 3.2", () => {
    expect(issues(feature)).toEqual([]);
  });

  it("accepts the empty workflow", () => {
    expect(issues({ name: "empty", description: "No nodes" })).toEqual([]);
  });

  it("limits the name to 24 characters so it fits on its card", () => {
    expect(issues({ name: "feature-to-local-commits", description: "No nodes" })).toEqual([]);
    expect(issues({ name: "feature-to-local-commitss", description: "No nodes" })).toEqual(["name: at most 24 characters, so it fits on its card"]);
  });

  it("rejects two edges with the same from and on", () => {
    expect(issues({ ...feature, edges: [...feature.edges, { from: "spec", on: "success", to: "code" }] })).toContain("edges.18: Review Spec has two connections for Success. Keep only one.");
  });

  it("rejects edges and start that name missing nodes", () => {
    expect(issues({ ...feature, start: "nope" })).toContain("start: Start points to Nope, which is missing. Connect Start to an existing step.");
    expect(issues({ ...feature, edges: [{ from: "spec", on: "success", to: "nope" }] })).toContain("edges.0.to: Review Spec connects to Nope, which is missing. Choose another destination.");
  });

  it("rejects the removed requires field", () => {
    const requires = { ...feature, nodes: { ...feature.nodes, commit: { use: "git-commit", requires: ["lint"] } } };
    expect(issues(requires).some((issue) => issue.includes("Unrecognized key: \"requires\""))).toBe(true);
  });

  it("reads only workflow nodes, each once", () => {
    expect(issues({ ...feature, nodes: { ...feature.nodes, code: { use: "write-code", reads: ["spec", "review"] } } })).toEqual([]);
    expect(issues({ ...feature, nodes: { ...feature.nodes, code: { use: "write-code", reads: ["nope"] } } })).toContain("nodes.code.reads.0: Write Code reads from Nope, which is missing. Choose an existing step in Reads from.");
    expect(issues({ ...feature, nodes: { ...feature.nodes, code: { use: "write-code", reads: ["spec", "spec"] } } })).toContain("nodes.code.reads: Write Code reads the same step twice. Select it once in Reads from.");
  });

  it("requires connections to End in a workflow with steps", () => {
    expect(issues({ ...feature, ends: undefined })).toContain("ends: Connect at least one outcome to End.");
    expect(issues({ ...feature, ends: [] })).toContain("ends: Connect at least one outcome to End.");
    expect(issues({ ...feature, successOutcomes: ["pr:success"] }).some((issue) => issue.includes("Unrecognized key: \"successOutcomes\""))).toBe(true);
  });

  it("rejects providerNot targets that are not workflow nodes", () => {
    expect(issues({ ...feature, nodes: { ...feature.nodes, review: { use: "code-review", agent: { providerNot: ["coder"] } } } })).toContain("nodes.review.agent.providerNot.0: The provider restriction on Code Review refers to Coder, which is missing. Choose an existing Agent step.");
  });
});
