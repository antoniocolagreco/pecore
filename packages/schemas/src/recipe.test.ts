import { describe, expect, it } from "vitest";
import { Recipe, RecipeNode } from "./recipe";

const feature = {
  name: "feature-to-pr",
  description: "New feature on existing code: spec, tests, code, checks, review, commit, PR",
  start: "spec",
  onBaseChanged: "rebase",
  ends: [
    { from: "spec", on: "rejected", result: "not_delivered" },
    { from: "human", on: "rejected", result: "not_delivered" },
    { from: "commit", on: "failure", result: "failed" },
    { from: "push", on: "failure", result: "failed" },
    { from: "pr", on: "success", result: "succeeded" },
    { from: "pr", on: "failure", result: "failed" },
  ],
  nodes: {
    spec: { use: "review-spec" },
    tests: { use: "write-tests", reads: ["spec", "tests-check", "code"] },
    "tests-check": { use: "typecheck" },
    code: { use: "write-code", reads: ["spec", "lint", "types", "test", "review", "human"] },
    lint: { use: "eslint" },
    types: { use: "typecheck" },
    test: { use: "vitest", params: { suite: "unit" } },
    review: { use: "review-code", reads: ["spec", "lint", "types", "test"], agent: { providerNot: ["code"] } },
    approve: { use: "brief-review", reads: ["spec", "review"] },
    human: { use: "human-code-review", reads: ["approve"] },
    commit: { use: "git-commit", requires: ["lint", "types", "test", "human"] },
    rebase: { use: "git-rebase" },
    push: { use: "git-push" },
    "write-pr": { use: "write-pr", reads: ["spec", "lint", "types", "test"] },
    pr: { use: "open-pr", reads: ["write-pr"] },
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
    { from: "review", on: "approved", to: "approve" },
    { from: "approve", on: "success", to: "human" },
    { from: "human", on: "approved", to: "commit" },
    { from: "human", on: "changes_requested", to: "code" },
    { from: "commit", on: "success", to: "push" },
    { from: "commit", on: "stale", to: "lint" },
    { from: "push", on: "success", to: "write-pr" },
    { from: "write-pr", on: "success", to: "pr" },
    { from: "rebase", on: "success", to: "lint" },
    { from: "rebase", on: "rebase_conflict", to: "code" },
  ],
};

const issues = (value: unknown) => {
  const r = Recipe.safeParse(value);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};

describe("recipe schema", () => {
  it("validates agent step overrides", () => {
    const step: RecipeNode = RecipeNode.parse({ use: "write-code", agentId: "reviewer", agentSession: "new" });
    expect(step).toMatchObject({ agentId: "reviewer", agentSession: "new" });
    expect(RecipeNode.parse({ use: "write-code" })).not.toHaveProperty("agentSession");
    for (const agentSession of ["job", "node", "new"]) {
      expect(RecipeNode.parse({ use: "write-code", agentSession })).toMatchObject({ agentSession });
    }
    expect(RecipeNode.safeParse({ use: "write-code", agentSession: "isolated" }).success).toBe(false);
    expect(RecipeNode.safeParse({ use: "write-code", agentId: "assistant" }).success).toBe(false);
  });

  it("accepts the feature recipe of design 3.2", () => {
    expect(issues(feature)).toEqual([]);
  });

  it("accepts the empty recipe", () => {
    expect(issues({ name: "empty", description: "No nodes" })).toEqual([]);
  });

  it("limits the name to 24 characters so it fits on its card", () => {
    expect(issues({ name: "feature-to-local-commits", description: "No nodes" })).toEqual([]);
    expect(issues({ name: "feature-to-local-commitss", description: "No nodes" })).toEqual(["name: at most 24 characters, so it fits on its card"]);
  });

  it("rejects two edges with the same from and on", () => {
    expect(issues({ ...feature, edges: [...feature.edges, { from: "spec", on: "success", to: "code" }] })).toContain("edges.23: Review Spec has two connections for Success. Keep only one.");
  });

  it("rejects edges, start and requires that name missing nodes", () => {
    expect(issues({ ...feature, start: "nope" })).toContain("start: Start points to Nope, which is missing. Connect Start to an existing step.");
    expect(issues({ ...feature, edges: [{ from: "spec", on: "success", to: "nope" }] })).toContain("edges.0.to: Review Spec connects to Nope, which is missing. Choose another destination.");
    expect(issues({ ...feature, nodes: { ...feature.nodes, commit: { use: "git-commit", requires: ["nope"] } } })).toContain("nodes.commit.requires.0: Git Commit requires Nope, which is missing. Choose an existing step in Requires.");
  });

  it("reads only recipe nodes, each once", () => {
    expect(issues({ ...feature, nodes: { ...feature.nodes, code: { use: "write-code", reads: ["spec", "review"] } } })).toEqual([]);
    expect(issues({ ...feature, nodes: { ...feature.nodes, code: { use: "write-code", reads: ["nope"] } } })).toContain("nodes.code.reads.0: Write Code reads from Nope, which is missing. Choose an existing step in Reads from.");
    expect(issues({ ...feature, nodes: { ...feature.nodes, code: { use: "write-code", reads: ["spec", "spec"] } } })).toContain("nodes.code.reads: Write Code reads the same step twice. Select it once in Reads from.");
  });

  it("requires connections to End in a recipe with steps", () => {
    expect(issues({ ...feature, ends: undefined })).toContain("ends: Connect at least one outcome to End.");
    expect(issues({ ...feature, ends: [] })).toContain("ends: Connect at least one outcome to End.");
    expect(issues({ ...feature, successOutcomes: ["pr:success"] }).some((issue) => issue.includes("Unrecognized key: \"successOutcomes\""))).toBe(true);
  });

  it("rejects providerNot targets that are not recipe nodes", () => {
    expect(issues({ ...feature, nodes: { ...feature.nodes, review: { use: "review-code", agent: { providerNot: ["coder"] } } } })).toContain("nodes.review.agent.providerNot.0: The provider restriction on Review Code refers to Coder, which is missing. Choose an existing Agent step.");
  });
});
