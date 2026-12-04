import { describe, expect, it } from "vitest";
import { Node, Recipe } from "@pecore/schemas";
import { shippedTemplates, tempDir } from "../../test/tmp";
import { apiProject } from "../../test/api-project";
import type { RouteOutput } from "@pecore/schemas";
import { setTestConfiguration, testConfiguration } from "../../test/configuration";
import { loadTemplates, validateGlobal } from "./load";
import { checkRecipe, producedOn, hasCommitNode } from "./recipe-check";

const check = (name: string, outcomes: string[], extra: object = {}) =>
  Node.parse({
    name,
    description: name,
    kind: "command",
    script: "true",
    outcomes,
    failOutcomes: outcomes.includes("failed") ? ["failed"] : [],
    filesAccess: "read",
    outcomeRules: [{ exitCode: 0, outcome: outcomes[0] }],
    timeoutSec: 60,
    ...extra,
  });

const writer = Node.parse({
  name: "review-spec",
  description: "checks the spec",
  kind: "agent",
  prompt: "review-spec.md",
  agent: { tier: "strong" },
  outcomes: ["accepted", "rejected"],
  outputs: { accepted: "spec", rejected: "feedback" },
  changesFiles: false,
  timeoutSec: 600,
});

const writeCode = Node.parse({
  name: "write-code",
  description: "writes code",
  kind: "agent",
  prompt: "write-code.md",
  agent: { tier: "strong" },
  outcomes: ["done"],
  changesFiles: true,
  timeoutSec: 600,
});

const nodes = new Map<string, Node>([
  ["review-spec", writer],
  ["write-code", writeCode],
  ["lint", check("lint", ["passed", "failed"])],
  ["git-commit", check("git-commit", ["done", "failed"], { outputs: { done: "sha" }, outputRules: { done: { stdoutLastLine: "sha" } } })],
  ["publish", check("publish", ["done"], { inputs: ["spec"], optionalInputs: ["feedback", "log"] })],
]);

const recipe = (r: object) => Recipe.parse({ name: "r", description: "r", ...r });

const local = {
  start: "spec",
  nodes: { spec: { use: "review-spec" }, code: { use: "write-code" }, lint: { use: "lint" }, commit: { use: "git-commit", requires: ["lint"] } },
  edges: [
    { from: "spec", on: "accepted", to: "code" },
    { from: "code", on: "done", to: "lint" },
    { from: "lint", on: "passed", to: "commit" },
    { from: "lint", on: "failed", to: "code", maxRounds: 3 },
    { from: "commit", on: "stale", to: "lint" },
  ],
  ends: [
    { from: "spec", on: "rejected", result: "not_delivered" },
    { from: "commit", on: "done", result: "succeeded" },
    { from: "commit", on: "failed", result: "failed" },
  ],
};

describe("recipe check", () => {
  it("accepts a valid recipe and knows it has a commit node", () => {
    expect(checkRecipe(recipe(local), nodes, false)).toEqual([]);
    expect(hasCommitNode(recipe(local), nodes)).toBe(true);
  });

  it("produces no artifacts for the wait timeout outcome", () => {
    const wait = check("poll", ["success"], { wait: { intervalSec: 30, timeoutSec: 300 } });
    expect(producedOn(wait, "timeout")).toEqual([]);
    expect(producedOn(wait, "success")).toEqual(["log"]);
  });

  it("requires each outcome to continue or reach End", () => {
    const valid: Recipe = recipe({
      start: "lint",
      nodes: { lint: { use: "lint" } },
      ends: [{ from: "lint", on: "passed", result: "succeeded" }, { from: "lint", on: "failed", result: "failed" }],
    });
    const missing: Recipe = recipe({ ...valid, ends: [{ from: "lint", on: "passed", result: "succeeded" }] });
    const unknown: Recipe = recipe({ ...valid, ends: [{ from: "lint", on: "missing", result: "succeeded" }] });
    expect(checkRecipe(valid, nodes, false)).toEqual([]);
    expect(checkRecipe(missing, nodes, false)).toContainEqual({ path: "nodes.lint", message: "Connect the remaining outcomes of Lint to another step or End (Failed)." });
    expect(checkRecipe(unknown, nodes, false)).toContainEqual({ path: "ends.0.on", message: "Lint has no Missing outcome. Choose another outcome for this connection to End." });
  });

  it("rejects a missing node instance", () => {
    expect(checkRecipe(recipe({ ...local, nodes: { ...local.nodes, lint: { use: "eslint" } } }), nodes, true)).toContainEqual({ path: "nodes.lint.use", message: "The ESLint node template is missing. Choose another node." });
  });

  it("accepts card and session overrides only on agent steps", () => {
    const valid: Recipe = recipe({ ...local, nodes: { ...local.nodes, code: { use: "write-code", agentId: "reviewer", agentSession: "new" } } });
    expect(checkRecipe(valid, nodes, false)).toEqual([]);
    const invalid: Recipe = recipe({ ...local, nodes: { ...local.nodes, lint: { use: "lint", agentId: "reviewer", agentSession: "new" } } });
    expect(checkRecipe(invalid, nodes, false)).toEqual([
      { path: "nodes.lint.agentId", message: "Choose an Agent node to use agent settings. Lint is a different kind of node." },
      { path: "nodes.lint.agentSession", message: "Choose an Agent node to use agent settings. Lint is a different kind of node." },
    ]);
  });

  it("rejects an edge on an outcome the node does not produce, and allows stale only with requires", () => {
    const edges = [...local.edges, { from: "code", on: "stale", to: "lint" }];
    expect(checkRecipe(recipe({ ...local, edges }), nodes, true)).toContainEqual({ path: "edges.5.on", message: "Write Code has no Stale outcome. Choose another outcome for this connection." });
  });

  const publishing = (publish: object, edges: { from: string; on: string; to: string }[]) => recipe({
    start: "spec",
    nodes: { spec: { use: "review-spec" }, lint: { use: "lint" }, code: { use: "write-code" }, publish: { use: "publish", ...publish } },
    edges,
    ends: [
      ...(edges.some((edge) => edge.from === "spec" && edge.on === "rejected") ? [] : [{ from: "spec", on: "rejected", result: "not_delivered" }]),
      { from: "publish", on: "done", result: "succeeded" },
    ],
  });
  const throughSpec = [
    { from: "spec", on: "accepted", to: "lint" },
    { from: "spec", on: "rejected", to: "code" },
    { from: "code", on: "done", to: "lint" },
    { from: "lint", on: "passed", to: "publish" },
    { from: "lint", on: "failed", to: "code" },
  ];
  const onlyAccepted = throughSpec.filter((edge) => edge.on !== "rejected");

  it("gives a command its required input from the node it reads, on every path", () => {
    expect(checkRecipe(publishing({ reads: ["spec"] }, throughSpec), nodes, true)).toContainEqual({ path: "nodes.publish.reads", message: "Publish needs the spec from Review Spec. A path reaches Publish without that output. Route it through an outcome of Review Spec that produces the spec." });
    expect(checkRecipe(publishing({ reads: ["spec"] }, onlyAccepted), nodes, true)).toEqual([]);
  });

  it("asks a command to read a node that produces each required input", () => {
    expect(checkRecipe(publishing({}, throughSpec), nodes, true)).toContainEqual({ path: "nodes.publish.reads", message: "Publish needs a spec input. Select a step that produces it in Reads from." });
  });

  it("rejects two read nodes that produce the same input of a command", () => {
    const candidates: Map<string, Node> = new Map([...nodes, ["lint", check("lint", ["passed", "failed"], { outputs: { passed: "feedback" }, outputRules: { passed: { file: "feedback.txt" } } })]]);
    expect(checkRecipe(publishing({ reads: ["spec", "lint"] }, onlyAccepted), candidates, true)).toContainEqual({ path: "nodes.publish.reads", message: "Review Spec and Lint produce the same input for Publish (feedback). Select one source in Reads from." });
  });

  it("rejects reading a node that produces nothing", () => {
    const silent = new Map<string, Node>([...nodes, ["lint", check("lint", ["passed", "failed"], { script: "true" })], ["quiet", Node.parse({ ...writer, name: "quiet", outputs: {} })]]);
    const r = recipe({ ...local, nodes: { ...local.nodes, code: { use: "write-code", reads: ["spec"] }, spec: { use: "quiet" } } });
    expect(checkRecipe(r, silent, true)).toContainEqual({ path: "nodes.code.reads", message: "Quiet produces no output for Write Code to read. Remove it from Reads from." });
  });

  it("rejects a successful connection to End from a fail outcome", () => {
    const ends = local.ends.map((end) => end.from === "commit" && end.on === "failed" ? { ...end, result: "succeeded" as const } : end);
    const r = recipe({ ...local, ends });
    expect(checkRecipe(r, nodes, true)).toContainEqual({ path: "ends.2.result", message: "Git Commit reports Failed as a failure. Choose another result for this connection to End." });
  });

  it("rejects optional steps in new recipes", () => {
    expect(() => recipe({ ...local, nodes: { ...local.nodes, lint: { use: "lint", optional: true } } })).toThrow(/optional/);
  });

  it("rejects params overrides on Commands with an account", () => {
    const repository: Node = Node.parse({ name: "push", description: "Push", kind: "command", timeoutSec: 120, filesAccess: "none", script: "true", account: "project.account",
      outcomes: ["pushed", "failed"], outcomeRules: [{ exitCode: 0, outcome: "pushed" }] });
    const r = recipe({ start: "push", nodes: { push: { use: "push", params: { x: 1 } } },
      ends: [{ from: "push", on: "pushed", result: "succeeded" }, { from: "push", on: "failed", result: "failed" }] });
    expect(checkRecipe(r, new Map([["push", repository]]), true)).toContainEqual({ path: "nodes.push.params", message: "Recipes cannot change parameters for Commands with an account." });
  });

  it("rejects a node that needs the project's remote repository only when the project has none (decision 72)", () => {
    const push: Node = Node.parse({ name: "git-push", description: "Push a branch", kind: "command", timeoutSec: 120, filesAccess: "none", script: "true", account: "project.account",
      outcomes: ["pushed", "failed"], outcomeRules: [{ exitCode: 0, outcome: "pushed" }] });
    const r = recipe({ start: "push", nodes: { push: { use: "git-push" } },
      ends: [{ from: "push", on: "pushed", result: "succeeded" }, { from: "push", on: "failed", result: "failed" }] });
    const pushNodes = new Map<string, Node>([["git-push", push]]);
    expect(checkRecipe(r, pushNodes, false)).toEqual([{ path: "nodes.push.use", message: "Git Push needs a remote repository. Add one in Project Settings or remove this step." }]);
    expect(checkRecipe(r, pushNodes, true)).toEqual([]);
  });
});

describe("phase 1 gate: shipped templates", () => {
  it("every template present validates", async () => {
    const lib = await loadTemplates(shippedTemplates);
    expect(lib.errors).toEqual([]);
    expect(lib.nodes.size).toBeGreaterThan(0);
    expect(lib.recipes.has("feature-to-pr")).toBe(true);
    for (const recipe of lib.recipes.values()) {
      expect(recipe.start).toBe("spec");
      expect(recipe.nodes.spec).toMatchObject({ use: "review-spec", reads: [] });
    }
    expect(lib.nodes.get("review-spec")).toMatchObject({
      name: "review-spec",
      description: "Checks the job's spec against the code: completes acceptance criteria, test cases and interfaces, asks when something is unclear, or rejects it with the reason.",
      prompt: "review-spec.md",
      outcomes: ["success", "rejected"],
      outputs: { success: "spec", rejected: "feedback" },
      changesFiles: false,
    });
    for (const name of ["check-ci", "open-pr", "git-push"]) {
      expect(lib.nodes.get(name)).toMatchObject({ kind: "command", account: "project.account", filesAccess: "none" });
    }
    expect(lib.nodes.get("link-pr-on-ticket")).toMatchObject({ kind: "agent", changesFiles: false });
    expect(lib.nodes.get("git-commit")).toMatchObject({ kind: "command", filesAccess: "write" });
    expect(lib.nodes.get("git-rebase")).toMatchObject({ kind: "command", filesAccess: "write" });
    expect(lib.nodes.get("typecheck")).toMatchObject({ kind: "command", filesAccess: "read" });
  });

  it("rejects a connection between incompatible artifact types", () => {
    const reader: Node = check("reader", ["success"], { inputs: ["pull_request"] });
    const writer: Node = check("writer", ["success"], { outputs: { success: "sha" }, outputRules: { success: { stdoutLastLine: "sha" } } });
    const recipe: Recipe = Recipe.parse({
      name: "request", description: "Read a pull request", start: "write",
      nodes: { write: { use: "writer" }, read: { use: "reader", reads: ["write"] } },
      edges: [{ from: "write", to: "read", on: "success" }],
      ends: [{ from: "read", on: "success", result: "succeeded" }],
    });
    expect(checkRecipe(recipe, new Map([[reader.name, reader], [writer.name, writer]]), true)).toContainEqual({
      path: "nodes.read.reads", message: "Reader needs a pull_request input. Select a step that produces it in Reads from.",
    });
  });

  it("identifies a base-change route that reaches GitHub PR without Write PR", async () => {
    const library = await loadTemplates(shippedTemplates);
    library.nodes.set("read-ticket", Node.parse({
      name: "read-ticket", kind: "agent", description: "Read a ticket", prompt: "read-ticket.md", agent: { tier: "standard" },
      tracker: { access: "read", account: "project.account" }, timeoutSec: 120, changesFiles: false,
      outcomes: ["success", "failure"], failOutcomes: ["failure"], outputs: { success: "feedback" },
    }));
    const bugfix: Recipe = library.recipes.get("bugfix-to-pr")!;
    const draft: Recipe = Recipe.parse({
      ...bugfix, start: "ticket", nodes: { ...bugfix.nodes, ticket: { use: "read-ticket" } },
      edges: [...bugfix.edges.map((edge) => edge.from === "rebase" && edge.on === "success" ? { ...edge, to: "pr" } : edge), { from: "ticket", on: "success", to: "spec" }],
      ends: [...bugfix.ends!, { from: "ticket", on: "failure", result: "failed" }],
    });
    expect(checkRecipe(draft, library.nodes, true)).toContainEqual({
      path: "nodes.pr.reads",
      message: "Open PR needs the pull_request from Write PR. A base change can restart at Git Rebase before Write PR has produced it. Route that branch through Write PR, or clear the base-change step in Recipe settings and remove the disconnected steps.",
    });
    const throughSpec: Recipe = Recipe.parse({
      ...draft, edges: draft.edges.map((edge) =>
        (edge.from === "rebase" || edge.from === "resolve-conflicts") && (edge.on === "success" || edge.to === "pr") ? { ...edge, to: "spec" } : edge),
    });
    expect(checkRecipe(throughSpec, library.nodes, true)).toEqual([]);
    const fromStart: Recipe = Recipe.parse({
      ...draft, onBaseChanged: undefined,
      nodes: Object.fromEntries(Object.entries(draft.nodes).filter(([id]) => id !== "rebase" && id !== "resolve-conflicts")),
      edges: draft.edges.filter(({ from }) => from !== "rebase" && from !== "resolve-conflicts"),
      ends: draft.ends!.filter(({ from }) => from !== "resolve-conflicts"),
    });
    expect(checkRecipe(fromStart, library.nodes, true)).toEqual([]);
    const bypass: Recipe = Recipe.parse({
      ...fromStart, edges: [...fromStart.edges, { from: "ticket", on: "failure", to: "pr" }],
      ends: fromStart.ends!.filter(({ from }) => from !== "ticket"),
    });
    expect(checkRecipe(bypass, library.nodes, true)).toContainEqual({
      path: "nodes.pr.reads",
      message: "Open PR needs the pull_request from Write PR. A path reaches Open PR without that output. Route it through an outcome of Write PR that produces the pull_request.",
    });
  });

  it("ships only standard results, distinct paths and literal decision answers", async () => {
    const { nodes } = await loadTemplates(shippedTemplates);
    const extras: [string, string[]][] = [...nodes].flatMap(([name, node]) => {
      const named: string[] = node.outcomes.filter((outcome) => outcome !== "success" && outcome !== "failure");
      return named.length ? [[name, named]] : [];
    });
    expect(extras).toEqual([
      ["git-rebase", ["rebase_conflict"]],
      ["human-code-review", ["approved", "changes_requested", "rejected"]],
      ["human-decision", ["yes", "no"]],
      ["human-report-review", ["approved", "changes_requested", "rejected"]],
      ["review-code", ["approved", "changes_requested"]],
      ["review-spec", ["rejected"]],
      ["write-code", ["tests_disputed"]],
    ]);
  });

  it("ships a final Agent for the ticket update and leaves other Agent outcomes alone", async () => {
    const { nodes, recipes } = await loadTemplates(shippedTemplates);
    expect([...nodes.keys()].filter((name) => /^(?:github|gitlab|jira(?:-mcp)?)-(?:issue-comment|ticket-read|ticket-search)$/.test(name))).toEqual([]);
    expect(nodes.get("link-pr-on-ticket")).toMatchObject({
      kind: "agent", tracker: { access: "read-write", account: "project.account" }, outcomes: ["success", "failure"], failOutcomes: ["failure"],
    });
    expect(recipes.get("bugfix-to-pr")?.nodes.comment).toMatchObject({ use: "link-pr-on-ticket", reads: ["pr"] });
    for (const name of ["brief-review", "write-tests", "write-pr"]) expect(nodes.get(name)?.outcomes).toEqual(["success"]);
  });

  it("ships Command scripts with their node definitions and reads parameters from the environment", async () => {
    const { nodes } = await loadTemplates(shippedTemplates);
    const commands: Extract<Node, { kind: "command" }>[] = [...nodes.values()].filter((node): node is Extract<Node, { kind: "command" }> => node.kind === "command");
    expect(commands.length).toBeGreaterThan(0);
    expect(commands.filter((node) => !node.script).map(({ name }) => name)).toEqual(["open-pr"]);
    expect(nodes.get("vitest")).toMatchObject({ kind: "command", script: expect.stringContaining("$PECORE_PARAMS_SUITE") });
    expect(nodes.get("vitest")).not.toHaveProperty("command");
  });

  it("accepts a recipe that writes the spec before reviewing it", async () => {
    const { nodes } = await loadTemplates(shippedTemplates);
    const recipe: Recipe = Recipe.parse({
      name: "ticket-to-code",
      description: "Write the spec from the ticket, review it, then write the tests and the code",
      start: "write-spec",
      nodes: {
        "write-spec": { use: "write-spec" },
        spec: { use: "review-spec", reads: ["write-spec"] },
        tests: { use: "write-tests", reads: ["spec", "code"] },
        code: { use: "write-code", reads: ["spec", "tests"] },
      },
      edges: [
        { from: "write-spec", on: "success", to: "spec" },
        { from: "spec", on: "success", to: "tests" },
        { from: "tests", on: "success", to: "code" },
        { from: "code", on: "tests_disputed", to: "tests", maxRounds: 2 },
      ],
      ends: [
        { from: "spec", on: "rejected", result: "not_delivered" },
        { from: "code", on: "success", result: "succeeded" },
      ],
    });
    expect(checkRecipe(recipe, nodes, true)).toEqual([]);
  });

  it("ships Write Spec and the language command nodes", async () => {
    const { nodes } = await loadTemplates(shippedTemplates);
    expect(nodes.get("write-spec")).toMatchObject({
      kind: "agent",
      prompt: "write-spec.md",
      outcomes: ["success"],
      outputs: { success: "spec" },
      changesFiles: false,
    });
    expect(nodes.get("biome-check")).toMatchObject({ kind: "command", script: "npx --no-install biome check .", filesAccess: "read" });
    expect(nodes.get("prettier-check")).toMatchObject({ kind: "command", script: "npx --no-install prettier --check .", filesAccess: "read" });
    expect(nodes.get("ruff-check")).toMatchObject({ kind: "command", script: "ruff check .", filesAccess: "read" });
    expect(nodes.get("ruff-format-check")).toMatchObject({ kind: "command", script: "ruff format --check .", filesAccess: "read" });
    expect(nodes.get("mypy")).toMatchObject({ kind: "command", filesAccess: "read" });
    const mypy = nodes.get("mypy");
    if (mypy?.kind !== "command") throw new Error("mypy is not a command");
    expect(mypy.script).toContain("for file in mypy.ini .mypy.ini pyproject.toml setup.cfg; do");
    expect(mypy.script).toContain("[tool.mypy]");
    expect(mypy.script).toContain("exec mypy .");
    expect(nodes.get("pytest")).toMatchObject({ kind: "command", script: "pytest", filesAccess: "read" });
    expect(nodes.get("cargo-fmt-check")).toMatchObject({ kind: "command", script: "cargo fmt --all -- --check", filesAccess: "read" });
    expect(nodes.get("vitest-fails")).toMatchObject({ kind: "command", script: expect.stringContaining("vitest"), filesAccess: "read" });
    const vitestFails = nodes.get("vitest-fails");
    if (vitestFails?.kind !== "command") throw new Error("vitest-fails is not a command");
    expect(vitestFails.script).toContain("node -e");
    expect(vitestFails.script).not.toContain("jq");
    expect(nodes.get("pytest-fails")).toMatchObject({ kind: "command", script: expect.stringContaining("pytest"), filesAccess: "read" });
    expect(nodes.get("cargo-tests-fail")).toMatchObject({ kind: "command", script: expect.stringContaining("cargo test"), filesAccess: "read" });
  });

  it("declares the fail-first failure as a fail outcome", async () => {
    const { nodes } = await loadTemplates(shippedTemplates);
    for (const [name, title] of [["vitest-fails", "Vitest Fails"], ["pytest-fails", "Pytest Fails"], ["cargo-tests-fail", "Cargo Tests Fail"]] as const) {
      expect(nodes.get(name)).toMatchObject({ outcomes: ["success", "failure"], failOutcomes: ["failure"] });
      const recipe: Recipe = Recipe.parse({
        name: "fail-first",
        description: "Check that the tests fail",
        start: "test",
        nodes: { test: { use: name } },
        ends: [
          { from: "test", on: "success", result: "succeeded" },
          { from: "test", on: "failure", result: "succeeded" },
        ],
      });
      expect(checkRecipe(recipe, nodes, true)).toContainEqual({
        path: "ends.1.result",
        message: `${title} reports Failure as a failure. Choose another result for this connection to End.`,
      });
    }
  });

  it("ships independent sessions for reviewers and shared sessions for the other agents", async () => {
    const { nodes } = await loadTemplates(shippedTemplates);
    const sessions: [string, string][] = [...nodes.values()].flatMap((node): [string, string][] =>
      node.kind === "agent" ? [[node.name, node.agentSession]] : []);
    expect(sessions.sort(([a], [b]) => a.localeCompare(b))).toEqual([
      ["brief-review", "new"], ["link-pr-on-ticket", "job"], ["resolve-conflicts", "job"], ["review-code", "new"],
      ["review-spec", "job"], ["write-code", "job"], ["write-pr", "job"], ["write-spec", "job"], ["write-tests", "job"],
    ]);
  });
});
describe("instantiate", () => {
  it("copies a node and its script to a project's catalog, and keeps an edited instance", async () => {
    const { engine, call, close } = await apiProject();
    try {
      const { ctx } = engine.project("demo");
      ctx.db.definition.write({ ...ctx.project, recipes: undefined });
      await engine.reloadProject("demo");
      const body: { kind: "node"; name: string; project: string } = { kind: "node", name: "git-commit", project: "demo" };
      expect(await call("instantiate", { body })).toMatchObject({
        created: ["projects/demo/nodes/git-commit.json"], kept: [],
      });
      const scriptOf = (node: Node | null): string | undefined => node?.kind === "command" ? node.script : undefined;
      expect(scriptOf(ctx.db.catalog.node("git-commit"))).toBe(scriptOf(engine.catalog.node("git-commit")));
      const node: Node = ctx.db.catalog.node("git-commit")!;
      ctx.db.catalog.saveNode({ ...node, description: "My commit" });
      expect(await call("instantiate", { body })).toMatchObject({ created: [], kept: ["projects/demo/nodes/git-commit.json"] });
      expect(ctx.db.catalog.node("git-commit")?.description).toBe("My commit");
    } finally {
      await close();
    }
  });

  it("instantiates a valid local recipe and rejects a delivery recipe", async () => {
    const { engine, call, close } = await apiProject();
    try {
      const { ctx } = engine.project("demo");
      ctx.db.definition.write({ ...ctx.project, recipes: undefined });
      await engine.reloadProject("demo");
      await expect(call("instantiate", { body: { kind: "recipe", name: "feature-to-pr", project: "demo" } }))
        .rejects.toThrow("Git Push needs a remote repository");
      expect(ctx.db.catalog.node("git-push")).toBeNull();
      const response: RouteOutput<"instantiate"> = await call("instantiate", { body: { kind: "recipe", name: "feature-to-local-commit", project: "demo" } });
      expect(response.created).toContain("projects/demo/recipes/feature-to-local-commit.json");
      expect(ctx.defs.errors).toEqual([]);
    } finally {
      await close();
    }
  });
});

describe("global configuration", () => {
  it("gives defaults when the tables are empty", async () => {
    const g = await testConfiguration(await tempDir(), (config) => config.read());
    expect(validateGlobal(g)).toEqual([]);
    expect(g.settings.minFreeDiskGb).toBe(10);
    expect(g.tiers.tiers.strong).toEqual([]);
  });

  it("rejects profiles of unknown accounts and tiers of unknown profiles", async () => {
    const home = await tempDir();
    await setTestConfiguration(home, "profiles", { profiles: [{ id: "opus", account: "nobody", model: "opus" }] });
    await setTestConfiguration(home, "tiers", { tiers: { strong: ["sonnet"] } });
    const g = await testConfiguration(home, (config) => config.read());
    expect(validateGlobal(g).map((e) => e.message)).toEqual(["account nobody not found", "profile sonnet not found"]);
  });

});
