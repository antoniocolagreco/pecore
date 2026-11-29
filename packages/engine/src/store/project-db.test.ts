import { createHash } from "node:crypto";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Node, Recipe } from "@pecore/schemas";
import type { Artifact } from "@pecore/schemas";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { restoreAccountColumns } from "../../test/legacy-catalog";
import { shippedTemplates, tempDir } from "../../test/tmp";
import { seedTemplates } from "../definitions/seed";
import { loadProject } from "../definitions/load";
import { checkRecipe } from "../definitions/recipe-check";
import { definitionHash, jobDefinitions, jobNodes, snapshotDefinitions } from "../definitions/snapshot";
import { nextStep } from "../graph/rules";
import { humanItem } from "../runners/human";
import { ChatsDb, assistantChat, notificationsKept } from "./chats-db";
import { Catalog } from "./catalog";
import { Configuration } from "./configuration";
import { ProjectDb } from "./project-db";

const job = "01JOB";
function restoreArtifactColumns(db: Database.Database): void {
  restoreAccountColumns(db);
  db.exec(`ALTER TABLE catalog_recipe_steps ADD COLUMN optional INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE jobs DROP COLUMN request;
    ALTER TABLE jobs DROP COLUMN ticket_id;
    ALTER TABLE artifacts RENAME COLUMN files_hash TO content_state;
    ALTER TABLE node_runs RENAME COLUMN files_hash_before TO content_before;
    ALTER TABLE node_runs RENAME COLUMN files_hash_after TO content_after;
    ALTER TABLE node_runs DROP COLUMN wait_deadline_at`);
}

function restoreLegacyAnchors(db: Database.Database): void {
  db.exec(`ALTER TABLE catalog_recipes ADD COLUMN has_start_ports INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE catalog_recipes ADD COLUMN start_source_port TEXT;
    ALTER TABLE catalog_recipes ADD COLUMN start_target_port TEXT;
    ALTER TABLE catalog_recipe_edges ADD COLUMN source_port TEXT;
    ALTER TABLE catalog_recipe_edges ADD COLUMN target_port TEXT;`);
}
async function restoreTrackerColumns(db: Database.Database): Promise<void> {
  restoreAccountColumns(db);
  db.exec(`ALTER TABLE catalog_nodes ADD COLUMN old_kind TEXT NOT NULL DEFAULT 'command' CHECK (old_kind IN ('command', 'agent', 'human', 'tracker', 'repository'));
    UPDATE catalog_nodes SET old_kind = kind;
    ALTER TABLE catalog_nodes DROP COLUMN kind;
    ALTER TABLE catalog_nodes RENAME COLUMN old_kind TO kind;
    ALTER TABLE catalog_nodes ADD COLUMN tracker_provider TEXT;
    ALTER TABLE catalog_nodes ADD COLUMN tracker_account TEXT;
    ALTER TABLE catalog_nodes ADD COLUMN tracker_script TEXT;
    ALTER TABLE catalog_nodes ADD COLUMN tracker_repeat_check INTEGER;`);
  db.exec(await readFile(new URL("./migrations/shared-030-tracker-mcp.sql", import.meta.url), "utf8"));
}
const created = {
  jobId: job,
  type: "job.created" as const,
  payload: { title: "Fix login", recipe: { name: "empty" }, request: "", parentJobId: null, baseBranch: "main", base: "a".repeat(40), target: "main", branch: `factory/${job}` },
};

function savedSpecWriter(file: string, timeoutSec: number): void {
  const old: ChatsDb = new ChatsDb(file);
  const catalog: Catalog = new Catalog(old.db);
  catalog.saveNode(Node.parse({
    name: "spec-writer", description: "Writes the spec", kind: "agent", prompt: "spec-writer.md", agent: { tier: "strong" },
    outcomes: ["success", "rejected"], outputs: { success: "spec", rejected: "feedback" }, changesFiles: false, timeoutSec,
  }));
  catalog.saveContent("spec-writer.md", "Act as the spec writer.\n");
  catalog.saveRecipe(Recipe.parse({
    name: "mine", description: "My spec recipe", start: "spec-writer", onBaseChanged: "spec-writer",
    layout: { "spec-writer": { x: 0, y: 0 } },
    nodes: { "spec-writer": { use: "spec-writer" } },
    ends: [{ from: "spec-writer", on: "success", result: "succeeded" }, { from: "spec-writer", on: "rejected", result: "not_delivered" }],
  }));
  old.db.prepare("UPDATE schema_version SET version = 44").run();
  old.close();
}

function savedHumanReview(file: string): void {
  const old: ChatsDb = new ChatsDb(file);
  const catalog: Catalog = new Catalog(old.db);
  catalog.saveNode(Node.parse({
    name: "human-review", description: "Review the change", kind: "human", interface: "code-review",
    outcomes: ["approved", "changes_requested", "rejected"], outputs: { changes_requested: "code_review" },
  }));
  old.db.prepare("UPDATE schema_version SET version = 46").run();
  old.close();
}

const legacyTrackerNames: readonly string[] = [
  "github-ticket-search",
  "github-ticket-read",
  "github-issue-comment",
  "gitlab-ticket-search",
  "gitlab-ticket-read",
  "gitlab-issue-comment",
  "jira-ticket-search",
  "jira-ticket-read",
  "jira-issue-comment",
  "jira-mcp-ticket-search",
  "jira-mcp-ticket-read",
  "jira-mcp-issue-comment",
];

function legacyTrackerNode(name: string): Node {
  return Node.parse({
    name, description: `Legacy ${name}`, kind: "agent", prompt: `${name}-tracker-agent.md`,
    outcomes: ["success", "failure"], failOutcomes: ["failure"], changesFiles: false, timeoutSec: 120,
    agent: { tier: "standard" },
    tracker: { access: name.endsWith("-issue-comment") ? "read-write" : "read", account: "project.account" },
    params: { properties: { query: { type: "string" } } },
    wait: { intervalSec: 600, timeoutSec: 3600 },
  });
}

describe("pecore.db", () => {
  it("migrates saved account commands, CI routes, waiting jobs and captured definitions once", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const old = new ProjectDb(path);
    restoreAccountColumns(old.db);
    const legacy = new Catalog(old.db);
    const delivery: Node = Node.parse({
      name: "publish", kind: "command", description: "Publish the job", account: "project.account",
      script: "echo published", timeoutSec: 45, changesFiles: false, outcomes: ["success"],
      outputs: { success: "pull_request" }, outputRules: { success: { stdoutJson: "" } },
      outcomeRules: [{ exitCode: 0, outcome: "success" }],
      probe: ["true"], mergedCheck: ["false"],
    });
    const correction: Node = Node.parse({
      name: "correct", kind: "command", description: "Read the CI report", script: "true",
      timeoutSec: 30, changesFiles: false, inputs: ["log"],
      outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
    });
    const waiter: Node = Node.parse({
      name: "wait-for-ci", kind: "command", description: "Old CI node", account: "project.account",
      script: "sleep 30", timeoutSec: 1860, changesFiles: false, inputs: ["pull_request"],
      outcomes: ["success", "failure"], failOutcomes: ["failure"],
      outcomeRules: [{ exitCode: 0, outcome: "success" }, { exitCode: "other", outcome: "failure" }],
    });
    for (const node of [delivery, correction, waiter]) legacy.saveNode(node);
    const approved = legacy.chatNode("publish")!;
    expect(legacy.approveChatNode("publish", approved.hash)).toBe(true);
    const gate: Recipe = Recipe.parse({
      name: "deliver-with-ci", description: "Publish and correct", start: "pr",
      nodes: { pr: { use: "publish" }, fix: { use: "correct", reads: ["pr"] } },
      edges: [
        { from: "pr", on: "ci_failed", to: "fix", maxRounds: 3 },
        { from: "pr", on: "ci_exhausted", to: "pr" },
        { from: "fix", on: "success", to: "pr" },
      ],
      ends: [{ from: "pr", on: "ci_passed", result: "succeeded" }, { from: "pr", on: "ci_timeout", result: "failed" }],
    });
    const explicit: Recipe = Recipe.parse({
      name: "explicit-ci", description: "Use the old waiting node", start: "pr",
      nodes: { pr: { use: "publish" }, wait: { use: "wait-for-ci", reads: ["pr"] } },
      edges: [{ from: "pr", on: "success", to: "wait" }],
      ends: [{ from: "wait", on: "success", result: "succeeded" }, { from: "wait", on: "failure", result: "failed" }],
    });
    legacy.saveRecipe(gate);
    legacy.saveRecipe(explicit);
    const ci = { after: "pr", on: "success", intervalSec: 1, timeoutSec: 300, maxCorrections: 3, checks: ["unit, linux", "lint"] };
    old.db.exec(`UPDATE schema_version SET version = 44;
      UPDATE catalog_recipes SET ci_after = 'pr', ci_on = 'success', ci_interval_sec = 1, ci_timeout_sec = 300, ci_max_corrections = 3
      WHERE name = 'deliver-with-ci';
      INSERT INTO catalog_recipe_lists VALUES ('deliver-with-ci', 'ciChecks', 0, 'unit, linux'), ('deliver-with-ci', 'ciChecks', 1, 'lint');`);
    const recipe = { ...gate, ci };
    const deadline: number = Date.now() + 300_000;
    const checkedAt: number = Date.now() - 5_000;
    const runId: string = job + "/pr#0";
    const snapshot = await snapshotDefinitions(gate, new Map([["publish", delivery], ["correct", correction]]), "");
    const legacySnapshot = { ...snapshot, recipeHash: definitionHash(recipe), nodes: {
      ...snapshot.nodes, publish: { ...snapshot.nodes.publish, definition: { ...delivery, kind: "repository" }, hash: "0".repeat(64) },
    } };
    old.append([
      { ...created, payload: { ...created.payload, recipe, definitions: snapshot } },
      { jobId: job, type: "job.definitions_saved", payload: snapshot },
      { jobId: job, type: "node_run.created", payload: { nodeRunId: runId, node: "pr", round: 0, viaEdge: null } },
      { jobId: job, type: "node_run.completed", payload: { nodeRunId: runId, outcome: "success", filesHashBefore: null, filesHashAfter: null, artifacts: [] } },
      { jobId: job, type: "job.ci_check", payload: { runId, commit: "a".repeat(40), pullRequest: 4, deadline, nextCheck: checkedAt + 1_000, corrections: 0, result: "pending" } },
      { jobId: job, type: "job.state_changed", payload: { state: "waiting", reason: "ci" } },
    ], checkedAt);
    old.db.prepare("UPDATE events SET payload = json_set(payload, '$.definitions', json(?)) WHERE job_id = ? AND type = 'job.created'").run(JSON.stringify(legacySnapshot), job);
    old.db.prepare("UPDATE events SET payload = ? WHERE job_id = ? AND type = 'job.definitions_saved'").run(JSON.stringify(legacySnapshot), job);
    old.close();

    const migrated = new ProjectDb(path);
    const updated: Recipe = migrated.catalog.recipe(gate.name)!;
    const check: Node = migrated.catalog.node(updated.nodes["check-ci"]!.use)!;
    expect(migrated.version()).toBe(48);
    expect(migrated.catalog.chatNode("publish")).toMatchObject({ approved: true, node: { kind: "command", account: "project.account", probe: ["true"], mergedCheck: ["false"] } });
    expect(migrated.catalog.node("wait-for-ci")).toBeNull();
    const explicitMigrated: Recipe = migrated.catalog.recipe(explicit.name)!;
    expect(explicitMigrated.nodes.wait?.use).toBe("check-ci");
    expect(explicitMigrated.ends).toContainEqual({ from: "wait", on: "timeout", result: "failed" });
    expect(check).toMatchObject({ kind: "command", account: "project.account", wait: { intervalSec: 30, timeoutSec: 300 },
      params: { properties: { checks: { default: ["unit, linux", "lint"] } } },
    });
    expect(updated.edges).toEqual([
      { from: "check-ci", on: "failure", to: "fix", maxRounds: 3 },
      { from: "fix", on: "success", to: "pr" },
      { from: "pr", on: "success", to: "check-ci" },
    ]);
    expect(updated.ends).toEqual([{ from: "check-ci", on: "success", result: "succeeded" }, { from: "check-ci", on: "timeout", result: "failed" }]);
    expect(updated.nodes.fix?.reads).toEqual(["pr", "check-ci"]);
    expect(checkRecipe(updated, new Map([["publish", delivery], ["correct", correction], [check.name, check]]), true)).toEqual([]);
    expect(migrated.db.prepare("SELECT waiting_reason FROM jobs WHERE id = ?").pluck().get(job)).toBe("node_wait");
    expect(migrated.db.prepare("SELECT reset_at, wait_deadline_at FROM node_runs WHERE job_id = ? AND node = 'check-ci'").get(job))
      .toEqual({ reset_at: checkedAt + 30_000, wait_deadline_at: deadline });
    const saved = jobDefinitions(migrated, job)!;
    expect(saved.recipeHash).toBe(definitionHash(updated));
    expect(saved.nodes.publish?.hash).toBe(definitionHash({ definition: delivery, sidecars: {} }));
    expect(saved.nodes[check.name]?.definition).toEqual(check);
    expect(migrated.events(job).find(({ type }) => type === "job.created")?.payload).toMatchObject({ recipe: JSON.parse(JSON.stringify(updated)), definitions: JSON.parse(JSON.stringify(saved)) });
    const events = migrated.events(job);
    migrated.close();

    const reopened = new ProjectDb(path);
    try {
      expect(reopened.events(job)).toEqual(events);
      expect(reopened.catalog.recipe(gate.name)).toEqual(updated);
    } finally {
      reopened.close();
    }
  });

  it("migrates a saved job snapshot with a Wait For CI step", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const old: ProjectDb = new ProjectDb(path);
    restoreAccountColumns(old.db);
    const legacy: Catalog = new Catalog(old.db);
    const waiter: Node = Node.parse({
      name: "wait-for-ci", kind: "command", description: "Wait for CI", account: "project.account",
      script: "true", timeoutSec: 1860, changesFiles: false, inputs: ["pull_request"],
      outcomes: ["success", "failure"], failOutcomes: ["failure"],
      outcomeRules: [{ exitCode: 0, outcome: "success" }, { exitCode: "other", outcome: "failure" }],
    });
    const recipe: Recipe = Recipe.parse({
      name: "explicit-wait", description: "Wait for CI", start: "wait",
      nodes: { wait: { use: "wait-for-ci" } },
      ends: [{ from: "wait", on: "success", result: "succeeded" }, { from: "wait", on: "failure", result: "failed" }],
    });
    legacy.saveNode(waiter);
    legacy.saveRecipe(recipe);
    const definitions = await snapshotDefinitions(recipe, new Map([["wait-for-ci", waiter]]), "");
    const waitJob: string = "01WAIT";
    old.append([{ ...created, jobId: waitJob, payload: { ...created.payload, recipe, definitions } }]);
    old.db.exec("UPDATE schema_version SET version = 44");
    old.close();

    const db: ProjectDb = new ProjectDb(path);
    try {
      const migrated: Recipe = db.catalog.recipe(recipe.name)!;
      expect(migrated.nodes.wait?.use).toBe("check-ci");
      expect(migrated.ends).toEqual([
        { from: "wait", on: "success", result: "succeeded" },
        { from: "wait", on: "failure", result: "failed" },
        { from: "wait", on: "timeout", result: "failed" },
      ]);
      const snapshot = jobDefinitions(db, waitJob)!;
      expect(snapshot.recipeHash).toBe(definitionHash(migrated));
      expect(snapshot.nodes["wait-for-ci"]).toBeUndefined();
      const check: Node = db.catalog.node(migrated.nodes.wait!.use)!;
      expect(snapshot.nodes[check.name]?.definition).toEqual(check);
      const nodes: Map<string, Node> = jobNodes(snapshot, new Map());
      expect(nodes.get(check.name)).toEqual(check);
      expect(nextStep(migrated, nodes, [{ nodeId: "wait", outcome: "success", viaEdge: null }]))
        .toEqual({ kind: "end", state: "succeeded", reason: "wait:success" });
      expect(nextStep(migrated, nodes, [{ nodeId: "wait", outcome: "timeout", viaEdge: null }]))
        .toEqual({ kind: "end", state: "failed", reason: "wait:timeout" });
      const saved = db.events(waitJob).find(({ type }) => type === "job.created");
      expect(saved?.payload).toMatchObject({ recipe: JSON.parse(JSON.stringify(migrated)), definitions: JSON.parse(JSON.stringify(snapshot)) });
    } finally {
      db.close();
    }
  });

  it("gives a snapshot-less migrated job its own definitions for the new check node", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const old: ProjectDb = new ProjectDb(path);
    restoreAccountColumns(old.db);
    const legacy: Catalog = new Catalog(old.db);
    const publish: Node = Node.parse({
      name: "publish", kind: "command", description: "Publish", script: "true", timeoutSec: 30, changesFiles: false,
      outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
    });
    legacy.saveNode(publish);
    const base: Recipe = Recipe.parse({
      name: "snapshotless-ci", description: "Wait for CI without a snapshot", start: "pr",
      nodes: { pr: { use: "publish" } },
      ends: [{ from: "pr", on: "ci_passed", result: "succeeded" }, { from: "pr", on: "ci_failed", result: "failed" }],
    });
    const recipe = { ...base, ci: { after: "pr", on: "success", intervalSec: 1, timeoutSec: 300, maxCorrections: 0, checks: ["tests"] } };
    old.append([{ ...created, payload: { ...created.payload, recipe } }]);
    old.db.exec("UPDATE schema_version SET version = 44");
    old.close();

    const db: ProjectDb = new ProjectDb(path);
    try {
      const migrated: Recipe = JSON.parse(db.db.prepare<[], string>("SELECT recipe FROM jobs").pluck().get()!);
      const checkName: string = migrated.nodes["check-ci"]!.use;
      const check: Node = db.catalog.node(checkName)!;
      const snapshot = jobDefinitions(db, job);
      expect(snapshot).not.toBeNull();
      expect(snapshot!.recipeHash).toBe(definitionHash(migrated));
      expect(snapshot!.nodes[checkName]?.definition).toMatchObject({
        kind: "command", account: "project.account", wait: { intervalSec: 30, timeoutSec: 300 },
        params: { properties: { checks: { default: ["tests"] } } },
      });
      expect(jobNodes(snapshot, new Map()).get(checkName)).toEqual(check);
      expect(jobNodes(snapshot, new Map([["publish", publish]])).get("publish")).toEqual(publish);
      expect(db.events(job).find(({ type }) => type === "job.definitions_saved")?.payload).toEqual(snapshot);
      expect(nextStep(migrated, jobNodes(snapshot, new Map()), [{ nodeId: "check-ci", outcome: "success", viaEdge: 0 }]))
        .toEqual({ kind: "end", state: "succeeded", reason: "check-ci:success" });
    } finally {
      db.close();
    }
  });

  it("migrates saved forge steps and project setup while preserving captured jobs", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const old: ProjectDb = new ProjectDb(path);
    const templates: ChatsDb = new ChatsDb(":memory:");
    const library: Catalog = new Catalog(templates.db);
    await seedTemplates(library, shippedTemplates);
    old.definition.write({
      id: "demo", name: "Demo", repo: { url: "https://github.com/team/app.git", account: "forge" },
      folder: null, createRepo: "github-create-repo", baseBranch: "main", services: null, pm: null, tracker: null,
    });
    const legacy = Recipe.parse({
      name: "delivery", description: "Deliver a branch", start: "push", onBaseChanged: "push",
      nodes: { push: { use: "git-push" }, deliver: { use: "git-delivery" } },
      edges: [{ from: "push", on: "success", to: "deliver" }],
      ends: [{ from: "deliver", on: "success", result: "succeeded" }],
      layout: { push: { x: 0, y: 0 }, deliver: { x: 500, y: 0 } },
    });
    old.catalog.saveRecipe(legacy);
    old.catalog.saveNode(Node.parse({
      name: "git-delivery", kind: "command", changesFiles: false, timeoutSec: 120, description: "Record delivery", script: "echo branch", account: "project.account",
      outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
    }));
    old.catalog.saveNode(Node.parse({
      name: "open-pr", kind: "command", changesFiles: false, timeoutSec: 120, description: "Custom remote action", script: "echo custom", account: "project.account",
      outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
    }));
    old.catalog.saveRecipe(Recipe.parse({
      name: "custom", description: "Use a custom remote action", start: "apply",
      nodes: { apply: { use: "open-pr" } }, ends: [{ from: "apply", on: "success", result: "succeeded" }],
    }));
    old.append([{ ...created, payload: { ...created.payload, recipe: legacy } }]);
    restoreAccountColumns(old.db);
    old.db.exec("ALTER TABLE node_runs DROP COLUMN wait_deadline_at; UPDATE schema_version SET version = 37");
    old.close();
    const project: ProjectDb = new ProjectDb(path, templates.db);
    try {
      expect(project.definition.read()?.createRepo).toBe("create-repo");
      expect(project.catalog.recipe("delivery")).toMatchObject({
        start: "push", onBaseChanged: "push", layout: legacy.layout, ends: legacy.ends,
        nodes: { deliver: { use: "open-pr", reads: ["write-pr"] }, "write-pr": { use: "write-pr" } },
        edges: [{ from: "push", on: "success", to: "write-pr" }, { from: "write-pr", on: "success", to: "deliver" }],
      });
      expect(project.catalog.node("git-delivery")).toBeNull();
      expect(project.catalog.chatNode("open-pr")).toMatchObject({ approved: true });
      expect(project.catalog.node("open-pr-custom")).toMatchObject({ script: "echo custom" });
      expect(project.catalog.recipe("custom")?.nodes.apply?.use).toBe("open-pr-custom");
      expect(project.catalog.content("write-pr.md")).toBe(library.content("write-pr.md"));
      expect(project.events(job).find(({ type }) => type === "job.created")?.payload).toMatchObject({ recipe: legacy });
    } finally {
      project.close();
      templates.close();
    }
  });

  it("renames saved Spec Writer step ids and recipes while keeping job history", async () => {
    const dir: string = join(await tempDir(), "demo");
    await mkdir(dir, { recursive: true });
    const path: string = join(dir, "pecore.db");
    const templates: ChatsDb = new ChatsDb(":memory:");
    const library: Catalog = new Catalog(templates.db);
    await seedTemplates(library, shippedTemplates);
    const writer: Node = Node.parse({
      name: "spec-writer", description: "Writes the spec", kind: "agent", prompt: "spec-writer.md", agent: { tier: "strong" },
      outcomes: ["success", "rejected"], outputs: { success: "spec", rejected: "feedback" }, changesFiles: false, timeoutSec: 600,
    });
    const prompt: string = "Act as the spec writer.\n";
    const recipe: Recipe = Recipe.parse({
      name: "local-feature", description: "Local feature", start: "spec-writer", onBaseChanged: "spec-writer",
      layout: { "spec-writer": { x: 0, y: 0 }, review: { x: 400, y: 0 } },
      nodes: {
        "spec-writer": { use: "spec-writer", params: { focus: "tests" } },
        review: { use: "spec-writer", reads: ["spec-writer"], requires: ["spec-writer"], agent: { providerNot: ["spec-writer"] } },
      },
      edges: [{ from: "spec-writer", on: "success", to: "review" }],
      ends: [
        { from: "spec-writer", on: "rejected", result: "not_delivered" },
        { from: "review", on: "success", result: "succeeded" },
        { from: "review", on: "rejected", result: "not_delivered" },
        { from: "review", on: "stale", result: "failed" },
      ],
    });
    const successRecipe: Recipe = Recipe.parse({
      name: "local-success", description: "Local success", start: "spec-writer", successOutcomes: ["spec-writer:success"],
      nodes: { "spec-writer": { use: "spec-writer" } }, layout: { "spec-writer": { x: 0, y: 0 } },
    });
    const definitions = await snapshotDefinitions(recipe, new Map([["spec-writer", writer]]), "", { "spec-writer.md": prompt });
    const old: ProjectDb = new ProjectDb(path);
    old.definition.write({ id: "demo", name: "Demo", repo: null, folder: null, createRepo: null, baseBranch: "main", services: null, pm: null, tracker: null });
    old.catalog.saveNode(writer);
    old.catalog.saveContent("spec-writer.md", prompt);
    old.catalog.saveRecipe(recipe);
    old.catalog.saveRecipe(successRecipe);
    old.append([{ ...created, payload: { ...created.payload, recipe, definitions } }]);
    old.db.prepare("UPDATE schema_version SET version = 44").run();
    old.close();
    const project: ProjectDb = new ProjectDb(path, templates.db);
    try {
      expect(project.catalog.node("spec-writer")).toBeNull();
      expect(project.catalog.recipe("local-feature")).toMatchObject({
        start: "spec-reviewer", onBaseChanged: "spec-reviewer",
        nodes: {
          "spec-reviewer": { use: "spec-reviewer", params: { focus: "tests" } },
          review: { use: "spec-reviewer", reads: ["spec-reviewer"], requires: ["spec-reviewer"], agent: { providerNot: ["spec-reviewer"] } },
        },
        edges: [{ from: "spec-reviewer", on: "success", to: "review" }],
        layout: { "spec-reviewer": { x: 0, y: 0 }, review: { x: 400, y: 0 } },
      });
      expect(project.catalog.recipe("local-feature")?.nodes["spec-writer"]).toBeUndefined();
      expect(project.catalog.recipe("local-success")).toMatchObject({
        start: "spec-reviewer", successOutcomes: ["spec-reviewer:success"], nodes: { "spec-reviewer": { use: "spec-reviewer" } },
      });
      expect(project.catalog.node("spec-reviewer")).toMatchObject({
        description: library.node("spec-reviewer")?.description,
        prompt: "spec-reviewer.md",
        outcomes: ["success", "rejected"],
        outputs: { success: "spec", rejected: "feedback" },
      });
      expect(project.catalog.content("spec-reviewer.md")).toBe(library.content("spec-reviewer.md"));
      expect(project.catalog.content("spec-writer.md")).toBeNull();
      expect(project.events(job).find(({ type }) => type === "job.created")?.payload).toMatchObject({
        recipe: { nodes: { "spec-writer": { use: "spec-writer" } } },
        definitions: { nodes: { "spec-writer": { definition: { name: "spec-writer" } } } },
      });
      expect(jobDefinitions(project, job)?.nodes["spec-writer"]?.definition).toMatchObject({ name: "spec-writer" });
      const loaded = await loadProject(dir, shippedTemplates, project.definition.read(), { global: library, project: project.catalog });
      expect(loaded.errors).toEqual([]);
      expect(nextStep(loaded.recipes.get("local-feature")!, loaded.nodes, [])).toEqual({ kind: "run", nodeId: "spec-reviewer", round: 0, viaEdge: null });
      const snapshot = await snapshotDefinitions(loaded.recipes.get("local-feature")!, loaded.nodes, "", {
        "spec-reviewer.md": project.catalog.content("spec-reviewer.md")!,
      });
      expect(snapshot.nodes["spec-reviewer"]?.definition).toMatchObject({ name: "spec-reviewer" });
      expect(snapshot.nodes["spec-reviewer"]?.hash).toBe(definitionHash({ definition: snapshot.nodes["spec-reviewer"]!.definition, sidecars: snapshot.nodes["spec-reviewer"]!.sidecars }));
    } finally {
      project.close();
      templates.close();
    }
  });

  it("removes obsolete history and skipped routes but keeps project records and usable recipes", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const old: ProjectDb = new ProjectDb(path);
    old.definition.write({ id: "demo", name: "Demo", repo: null, folder: null, createRepo: null, baseBranch: "main", services: null, pm: null, tracker: null });
    old.catalog.saveRecipe(Recipe.parse({
      name: "reviewed", description: "Review", start: "review",
      nodes: { review: { use: "human-code-review" } },
      ends: [{ from: "review", on: "approved", result: "succeeded" }, { from: "review", on: "skipped", result: "succeeded" }],
    }));
    old.append([created]);
    old.saveArtifact(job, "ticket", "ticket.json", "attachment", Buffer.from("old request"), null);
    restoreArtifactColumns(old.db);
    old.db.exec(`
      UPDATE schema_version SET version = 35;
      UPDATE catalog_recipe_steps SET optional = 1;
      INSERT INTO catalog_step_lists VALUES ('reviewed', 'review', 'reads', 0, '@start');
      UPDATE artifacts SET type = 'document';
      UPDATE events SET payload = json_set(json_remove(payload, '$.request'), '$.ticket', null);
    `);
    old.close();
    const reopened: ProjectDb = new ProjectDb(path);
    try {
      expect(reopened.definition.read()?.id).toBe("demo");
      expect(reopened.catalog.recipe("reviewed")).toMatchObject({
        nodes: { review: { use: "human-code-review", reads: [] } },
        ends: [{ from: "review", on: "approved", result: "succeeded" }],
      });
      expect(reopened.catalog.recipe("reviewed")?.nodes.review).not.toHaveProperty("optional");
      expect(reopened.events()).toEqual([]);
      expect(reopened.db.prepare("SELECT * FROM jobs").all()).toEqual([]);
      expect(reopened.db.prepare("SELECT * FROM artifacts").all()).toEqual([]);
      expect(reopened.db.prepare("SELECT name FROM pragma_table_info('artifacts') WHERE name = 'files_hash'").pluck().get()).toBe("files_hash");
    } finally {
      reopened.close();
    }
  });

  it("drops only graph anchors from catalog recipes, job recipes and their saved events", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const old: ProjectDb = new ProjectDb(path);
    await restoreTrackerColumns(old.db);
    const current: Recipe = Recipe.parse({
      name: "run", description: "Two checks", start: "one",
      nodes: { one: { use: "check" }, two: { use: "check" } },
      edges: [{ from: "one", to: "two", on: "success", maxRounds: 2 }],
      ends: [{ from: "two", on: "success", result: "succeeded" }],
      layout: { one: { x: 272, y: 176 }, two: { x: 544, y: 176 } },
    });
    const legacy = {
      ...current,
      startPorts: { sourcePort: "bottom", targetPort: "top" },
      edges: [{ ...current.edges[0]!, sourcePort: "left", targetPort: "right" }],
      ends: [{ ...current.ends![0]!, targetPort: "left" }],
    };
    const recipe: string = JSON.stringify(legacy);
    const definitions = { nodes: {}, recipeHash: definitionHash(legacy) };
    old.catalog.saveRecipe(current);
    old.append([
      { ...created, payload: { ...created.payload, recipe: current, definitions } },
      { jobId: job, type: "job.definitions_saved", payload: definitions },
    ]);
    old.db.prepare("UPDATE jobs SET recipe = ? WHERE id = ?").run(recipe, job);
    old.db.prepare("UPDATE events SET payload = json_set(payload, '$.recipe', json(?)) WHERE type = 'job.created'").run(recipe);
    restoreLegacyAnchors(old.db);
    restoreArtifactColumns(old.db);
    old.db.exec(`UPDATE catalog_recipes SET has_start_ports = 1, start_source_port = 'bottom', start_target_port = 'top';
      UPDATE catalog_recipe_edges SET source_port = 'left', target_port = 'right';
      UPDATE schema_version SET version = 32;`);
    old.close();
    const db: ProjectDb = new ProjectDb(path);
    try {
      expect(db.version()).toBe(48);
      expect(db.catalog.recipe(current.name)).toEqual(current);
      expect(db.db.prepare("SELECT name FROM pragma_table_info('catalog_recipes') WHERE name LIKE '%port%'").all()).toEqual([]);
      expect(db.db.prepare("SELECT name FROM pragma_table_info('catalog_recipe_edges') WHERE name LIKE '%port%'").all()).toEqual([]);
      const migrated: string = db.db.prepare<[], string>("SELECT recipe FROM jobs").pluck().get()!;
      expect(JSON.parse(migrated)).toMatchObject(current);
      const events = db.events(job);
      expect(events[0]?.payload).toMatchObject({ recipe: current, definitions: { recipeHash: definitionHash(current) } });
      expect(events[1]?.payload).toMatchObject({ recipeHash: definitionHash(current) });
      expect(migrated + JSON.stringify(events)).not.toMatch(/(?:sourcePort|targetPort|startPorts)/);
    } finally {
      db.close();
    }
  });

  it("applies the migrations once, in WAL mode", async () => {
    const path = join(await tempDir(), "pecore.db");
    const db = new ProjectDb(path);
    expect(db.version()).toBe(48);
    expect(db.db.prepare("SELECT name FROM pragma_table_info('catalog_nodes') WHERE name IN ('tracker_provider', 'tracker_script', 'tracker_account')").all()).toEqual([]);
    expect(db.db.prepare("SELECT name FROM sqlite_master WHERE name = 'catalog_tracker_arguments'").get()).toBeUndefined();
    expect(() => db.db.exec("INSERT INTO catalog_nodes (name, description, kind, shipped) VALUES ('legacy', 'Old tracker', 'tracker', 0)")).toThrow(/CHECK constraint failed/);
    expect(db.db.prepare("SELECT name FROM pragma_table_info('catalog_nodes') WHERE name = 'clean_checkout'").get()).toBeUndefined();
    expect(db.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'catalog_node_waits'").get()).toEqual({ name: "catalog_node_waits" });
    expect(db.db.pragma("journal_mode", { simple: true })).toBe("wal");
    db.close();
    const again = new ProjectDb(path);
    expect(again.version()).toBe(48);
    const tables = again.db.prepare<[], string>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'catalog_%' ORDER BY name").pluck().all();
    expect(tables).toEqual([
      "artifacts", "attempt_logs", "attempts", "events", "human_queue", "jobs", "node_runs",
      "project_creation", "project_credentials", "project_definition", "project_knowledge_reads", "project_knowledge_recipes",
      "project_knowledge_steps", "project_recipes", "project_variables", "schema_version", "tickets_seen",
    ]);
    again.close();
  });

  it("adds the new Jira MCP failure route to recipes using a shipped template only", async () => {
    const path: string = join(await tempDir(), "chats.db");
    const old: ChatsDb = new ChatsDb(path);
    const catalog: Catalog = new Catalog(old.db);
    await restoreTrackerColumns(old.db);
    old.db.exec("ALTER TABLE accounts DROP COLUMN site");
    old.db.exec("ALTER TABLE accounts DROP COLUMN enabled");
    old.db.exec(`INSERT INTO catalog_nodes (name, description, kind, shipped, timeout_sec, changes_files, retry, tracker_provider, tracker_account, tracker_server, tracker_tool)
      VALUES ('jira-mcp-ticket-read', 'Read Jira', 'tracker', 1, 120, 0, 1, 'jira', 'atlassian', 'atlassian', 'getJiraIssue'),
      ('jira-mcp-ticket-search', 'Find Jira tickets', 'tracker', 0, 120, 0, 1, 'jira', 'atlassian', 'atlassian', 'searchJiraIssuesUsingJql');
      INSERT INTO catalog_node_lists VALUES ('jira-mcp-ticket-read', 'outcomes', 0, 'success'), ('jira-mcp-ticket-search', 'outcomes', 0, 'success');`);
    catalog.saveRecipe(Recipe.parse({
      name: "jira", description: "Read and search Jira", start: "read",
      nodes: { read: { use: "jira-mcp-ticket-read" }, search: { use: "jira-mcp-ticket-search" } },
      edges: [{ from: "read", on: "success", to: "search" }],
      ends: [{ from: "search", on: "success", result: "succeeded" }],
    }));
    restoreLegacyAnchors(old.db);
    old.db.exec("ALTER TABLE catalog_recipe_steps ADD COLUMN optional INTEGER NOT NULL DEFAULT 0");
    old.db.prepare("UPDATE schema_version SET version = 31").run();
    old.close();
    const db: ChatsDb = new ChatsDb(path);
    try {
      const updated: Recipe = new Catalog(db.db).recipe("jira")!;
      expect(updated.edges).toEqual([{ from: "read", on: "success", to: "search" }]);
      expect(updated.ends).toEqual([
        { from: "search", on: "success", result: "succeeded" },
        { from: "read", on: "failure", result: "failed" },
      ]);
      const migrated = new Catalog(db.db);
      expect(migrated.node("jira-mcp-ticket-read")).toMatchObject({
        kind: "agent", tracker: { access: "read", account: "atlassian" }, outcomes: ["success", "failure"],
      });
    } finally {
      db.close();
    }
  });

  it("adapts a saved recipe and converts its job snapshots without changing results or reading connections", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const old: ProjectDb = new ProjectDb(path);
    const read = {
      name: "github-ticket-read", description: "Read a ticket", kind: "tracker", provider: "github", account: "project.account",
      script: "echo ticket", readOnly: true, outcomes: ["success", "failure"], failOutcomes: ["failure"],
      outcomeRules: [{ exitCode: 0, outcome: "success" }, { exitCode: "other", outcome: "failure" }],
      outputs: { success: "code_review" }, outputRules: { success: { stdoutJson: "" } },
    };
    const next: Node = Node.parse({
      name: "consume", description: "Consume the ticket", kind: "command", script: "cat", changesFiles: false, timeoutSec: 30,
      inputs: ["code_review"], outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
    });
    const recipe: Recipe = Recipe.parse({
      name: "use-ticket", description: "Read then consume a ticket", start: "read",
      nodes: { read: { use: read.name }, consume: { use: next.name, reads: ["read"] } },
      edges: [{ from: "read", on: "success", to: "consume" }],
      ends: [{ from: "consume", on: "success", result: "succeeded" }, { from: "read", on: "failure", result: "failed" }],
    });
    await restoreTrackerColumns(old.db);
    old.db.exec(`INSERT INTO catalog_nodes (name, description, kind, shipped, timeout_sec, changes_files, retry, tracker_provider, tracker_account, tracker_script, reads_only)
      VALUES ('github-ticket-read', 'Read a ticket', 'tracker', 1, 120, 0, 1, 'github', 'project.account', 'echo ticket', 1);
      INSERT INTO catalog_node_lists VALUES ('github-ticket-read', 'outcomes', 0, 'success'), ('github-ticket-read', 'outcomes', 1, 'failure'),
        ('github-ticket-read', 'failOutcomes', 0, 'failure');
      INSERT INTO catalog_node_outputs VALUES ('github-ticket-read', 'success', 'code_review');`);
    new Catalog(old.db).saveNode(next);
    old.catalog.saveRecipe(recipe);
    const [first, last] = old.append([
      { ...created, payload: { ...created.payload, recipe } },
      { jobId: job, type: "job.definitions_saved", payload: { recipeHash: definitionHash(recipe), nodes: {} } },
    ]);
    const readSnapshot = { definition: read, sidecars: {}, hash: definitionHash({ definition: read, sidecars: {} }) };
    const definitions = {
      recipeHash: definitionHash(recipe),
      nodes: { [read.name]: readSnapshot, [next.name]: { definition: next, sidecars: {}, hash: definitionHash({ definition: next, sidecars: {} }) } },
    };
    const customDefinition = { ...read, name: "custom-read", script: "echo custom action" };
    const customSnapshot = { definition: customDefinition, sidecars: {}, hash: definitionHash(customDefinition) };
    const save = old.db.prepare("UPDATE events SET payload = ? WHERE id = ?");
    save.run(JSON.stringify({ ...first!.payload, definitions }), first!.id);
    save.run(JSON.stringify({ ...definitions, nodes: { ...definitions.nodes, [customDefinition.name]: customSnapshot } }), last!.id);
    restoreArtifactColumns(old.db);
    old.db.exec("UPDATE schema_version SET version = 34");
    old.close();
    const db: ProjectDb = new ProjectDb(path);
    try {
      expect(db.catalog.recipe(recipe.name)).toEqual(recipe);
      expect(db.catalog.node(read.name)).toMatchObject({
        kind: "agent", tracker: { account: "project.account", access: "read" },
        outputs: { success: "code_review" }, outcomes: ["success", "failure"],
      });
      expect(db.catalog.content("github-ticket-read-tracker-agent.md")).toContain("Read the specified ticket");
      const history = db.events(job).find((event) => event.type === "job.created");
      expect(history?.payload.definitions?.nodes[read.name]?.definition).toMatchObject({ kind: "agent", outputs: { success: "code_review" } });
      const snapshot = jobDefinitions(db, job)!;
      const changed = snapshot.nodes[read.name]!;
      expect(changed.definition).toEqual(db.catalog.node(read.name));
      expect(changed.hash).toBe(definitionHash({ definition: changed.definition, sidecars: changed.sidecars }));
      expect(snapshot.nodes[next.name]).toEqual(definitions.nodes[next.name]);
      expect(snapshot.nodes["custom-read"]?.definition).toMatchObject({ kind: "agent", tracker: { access: "read" } });
      expect(snapshot.nodes["custom-read"]?.sidecars["custom-read-previous-tracker.md"]).toContain("echo custom action");
      expect(snapshot.recipeHash).toBe(definitions.recipeHash);
    } finally {
      db.close();
    }
  });

  it("migrates catalog references, live review choices, finished outcomes and job snapshots together", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const old: ProjectDb = new ProjectDb(path);
    await restoreTrackerColumns(old.db);
    const check: Node = Node.parse({
      name: "check", description: "Run a check", kind: "command", outcomes: ["passed", "failed"],
      failOutcomes: ["failed"], outputs: { passed: "log" }, outputRules: { passed: { stdoutLastLine: "report" } },
      outcomeRules: [{ exitCode: 0, outcome: "passed" }, { exitCode: "other", outcome: "failed" }],
      script: "true", changesFiles: false, timeoutSec: 5,
    });
    const review: Node = Node.parse({
      name: "review", description: "Review", kind: "human", interface: "code-review",
      outcomes: ["approve", "changes", "reject"], outputs: { changes: "code_review" },
    });
    if (review.kind !== "human") throw new Error("Expected a Human node");
    const legacy: Recipe = Recipe.parse({
      name: "check-then-review", description: "Check and review", start: "check",
      nodes: { check: { use: "check" }, review: { use: "review" } },
      edges: [{ from: "check", on: "passed", to: "review", maxRounds: 2 }, { from: "review", on: "changes", to: "check" }],
      ends: [{ from: "check", on: "failed", result: "failed" }, { from: "review", on: "approve", result: "succeeded" },
        { from: "review", on: "reject", result: "not_delivered" }],
    });
    const definitions = await snapshotDefinitions(legacy, new Map([["check", check], ["review", review]]), "");
    const oldCatalog: Catalog = new Catalog(old.db);
    oldCatalog.saveNode(check);
    oldCatalog.saveNode(review);
    oldCatalog.saveRecipe(legacy);
    restoreLegacyAnchors(old.db);
    restoreAccountColumns(old.db);
    old.db.prepare("UPDATE schema_version SET version = 30").run();
    const checkRun: string = job + "/check#0";
    const reviewRun: string = job + "/review#0";
    const finishedJob: string = "finished";
    const finishedRun: string = finishedJob + "/check#0";
    const item = humanItem(reviewRun, "review", review, [], "tree");
    old.append([
      { ...created, payload: { ...created.payload, recipe: legacy, definitions } },
      { jobId: job, type: "node_run.created", payload: { nodeRunId: checkRun, node: "check", round: 0, viaEdge: null } },
      { jobId: job, type: "attempt.started", payload: { attemptId: "attempt", nodeRunId: checkRun, profile: null, connector: null,
        harnessVersion: null, connectorVersion: null, account: null, osUser: "user" } },
      { jobId: job, type: "attempt.ended", payload: { attemptId: "attempt", endReason: "passed", model: null, account: null,
        tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, cost: null } },
      { jobId: job, type: "node_run.completed", payload: { nodeRunId: checkRun, outcome: "passed", filesHashBefore: "tree", filesHashAfter: "tree", artifacts: [] } },
      { jobId: job, type: "node_run.created", payload: { nodeRunId: reviewRun, node: "review", round: 0, viaEdge: 0 } },
      { jobId: job, type: "queue.added", payload: { ...item, itemId: "review-item" } },
      { jobId: job, type: "job.state_changed", payload: { state: "waiting", reason: "human" } },
      { ...created, jobId: finishedJob, payload: { ...created.payload, recipe: legacy, definitions } },
      { jobId: finishedJob, type: "node_run.created", payload: { nodeRunId: finishedRun, node: "check", round: 0, viaEdge: null } },
      { jobId: finishedJob, type: "node_run.completed", payload: { nodeRunId: finishedRun, outcome: "failed", filesHashBefore: null, filesHashAfter: null, artifacts: [] } },
      { jobId: finishedJob, type: "job.state_changed", payload: { state: "failed", reason: "check:failed" } },
    ]);
    restoreArtifactColumns(old.db);
    old.close();

    const db: ProjectDb = new ProjectDb(path);
    try {
      const saved = db.catalog.node("check");
      expect(saved).toMatchObject({
        outcomes: ["success", "failure"], failOutcomes: ["failure"], outputs: { success: "log" },
        outcomeRules: [{ exitCode: 0, outcome: "success" }, { exitCode: "other", outcome: "failure" }],
        outputRules: { success: { stdoutLastLine: "report" } },
      });
      const migrated: Recipe = db.catalog.recipe(legacy.name)!;
      expect(migrated.edges).toEqual([
        { from: "check", on: "success", to: "review", maxRounds: 2 },
        { from: "review", on: "changes_requested", to: "check" },
      ]);
      expect(migrated.ends).toEqual([
        { from: "check", on: "failure", result: "failed" },
        { from: "review", on: "approved", result: "succeeded" },
        { from: "review", on: "rejected", result: "not_delivered" },
      ]);
      const snapshot = jobDefinitions(db, job)!;
      expect(snapshot.recipeHash).toBe(definitionHash(migrated));
      expect(snapshot.nodes.check?.definition).toEqual(saved);
      expect(db.db.prepare("SELECT state, failure_reason FROM jobs WHERE id = ?").get(finishedJob)).toEqual({ state: "failed", failure_reason: "check:failure" });
      expect(db.db.prepare("SELECT outcome FROM node_runs WHERE id = ?").pluck().get(checkRun)).toBe("success");
      expect(db.db.prepare("SELECT end_reason FROM attempts WHERE id = 'attempt'").pluck().get()).toBe("success");
      expect(db.events(finishedJob).find(({ type }) => type === "node_run.completed")?.payload).toMatchObject({ outcome: "failure" });
      const migratedItem = humanItem(reviewRun, "review", Node.parse(snapshot.nodes.review?.definition) as typeof review, [], "tree");
      expect(db.db.prepare("SELECT subject_hash, choices FROM human_queue WHERE id = 'review-item'").get()).toEqual({
        subject_hash: migratedItem.subjectHash, choices: '["approved","changes_requested","rejected"]',
      });
      expect(db.events(job).find(({ type }) => type === "queue.added")?.payload).toMatchObject({ subjectHash: migratedItem.subjectHash });
      expect(nextStep(migrated, new Map([["check", saved!], ["review", db.catalog.node("review")!]]),
        [{ nodeId: "check", outcome: "success", viaEdge: null }])).toEqual({ kind: "run", nodeId: "review", round: 0, viaEdge: 0 });
    } finally {
      db.close();
    }
  });

  it("preserves accounts and repeat checks only on credentialed commands", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const old: Database.Database = new Database(path);
    const dir: URL = new URL("./migrations/", import.meta.url);
    const migrations: string[] = (await readdir(dir)).filter((name) => /^(?:shared-)?0(?:0\d|1\d|2[0-7])-.*\.sql$/.test(name))
      .sort((a, b) => a.replace("shared-", "").localeCompare(b.replace("shared-", "")));
    for (const name of migrations) old.exec(await readFile(new URL(name, dir), "utf8"));
    old.exec(`INSERT INTO schema_version VALUES (27);
      INSERT INTO catalog_nodes (name, description, kind, shipped, timeout_sec, changes_files, retry, runs_as)
        VALUES ('publish', 'Publish', 'command', 0, 60, 0, 1, 'engine'), ('check', 'Check', 'command', 0, 60, 0, 1, 'project-user'),
        ('inspect', 'Inspect the remote', 'command', 0, 60, 0, 1, 'engine');
      INSERT INTO catalog_node_lists VALUES ('publish', 'credentials', 0, 'gh-user'), ('publish', 'outcomes', 0, 'done'),
        ('check', 'outcomes', 0, 'done'), ('inspect', 'outcomes', 0, 'done');
      INSERT INTO catalog_commands (node, action, script) VALUES ('publish', 'command', 'publish.sh'), ('publish', 'probe', NULL),
        ('check', 'command', NULL), ('check', 'probe', NULL), ('inspect', 'command', NULL);
      INSERT INTO catalog_command_args VALUES ('publish', 'probe', 0, 'true'), ('check', 'command', 0, 'true'), ('check', 'probe', 0, 'false'),
        ('inspect', 'command', 0, 'gh'), ('inspect', 'command', 1, 'repo'), ('inspect', 'command', 2, 'view'),
        ('inspect', 'command', 3, '{project.repo.owner}/{project.repo.name}');
      INSERT INTO catalog_outcome_rules (node, position, outcome, exit_code) VALUES ('publish', 0, 'done', 0), ('check', 0, 'done', 0), ('inspect', 0, 'done', 0);
      INSERT INTO catalog_node_content VALUES ('publish.sh', 'shell', 'gh repo view', 0);`);
    old.close();
    const db: ProjectDb = new ProjectDb(path);
    try {
      expect(db.catalog.node("publish")).toMatchObject({ kind: "command", account: "gh-user", script: "gh repo view", probe: ["true"] });
      expect(db.catalog.node("check")).toMatchObject({ kind: "command", script: "exec 'true'" });
      expect(db.catalog.node("check")).not.toHaveProperty("probe");
      expect(db.catalog.node("inspect")).toMatchObject({
        kind: "command", account: "project.account", script: expect.stringContaining("PECORE_PROJECT_REPO_OWNER"),
      });
      expect(db.db.prepare("SELECT name FROM pragma_table_info('catalog_nodes') WHERE name = 'runs_as'").get()).toBeUndefined();
    } finally {
      db.close();
    }
  });

  it("converts a custom CLI tracker and keeps its old definition for reference", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const old: Database.Database = new Database(path);
    const dir: URL = new URL("./migrations/", import.meta.url);
    const migrations: string[] = (await readdir(dir)).filter((name) => /^(?:shared-)?0[0-2]\d-.*\.sql$/.test(name))
      .sort((a, b) => a.replace("shared-", "").localeCompare(b.replace("shared-", "")));
    for (const name of migrations) old.exec(await readFile(new URL(name, dir), "utf8"));
    old.exec("INSERT INTO schema_version VALUES (29);" +
      "INSERT INTO catalog_nodes (name, description, kind, shipped, timeout_sec, changes_files, retry, tracker_provider, tracker_account, tracker_script) VALUES ('read', 'Read', 'tracker', 0, 60, 0, 1, 'jira', 'project.account', 'echo ticket');" +
      "INSERT INTO catalog_node_lists VALUES ('read', 'outcomes', 0, 'done');" +
      "INSERT INTO catalog_outcome_rules (node, position, outcome, exit_code) VALUES ('read', 0, 'done', 0);");
    old.close();
    const db: ProjectDb = new ProjectDb(path);
    try {
      expect(db.catalog.node("read")).toMatchObject({
        kind: "agent", prompt: "read-tracker-agent.md", tracker: { access: "read", account: "active-jira" },
      });
      expect(db.catalog.content("read-previous-tracker.md")).toContain('"script": "echo ticket"');
      expect(db.catalog.content("read-tracker-agent.md")).toContain("Ask the user");
    } finally {
      db.close();
    }
  });

  it("converts saved Command argument arrays and script files to one inline script", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const old: ProjectDb = new ProjectDb(path);
    const legacy = {
      name: "suite-check", description: "Run a suite", kind: "command", changesFiles: false, timeoutSec: 60,
      outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
    };
    const recipe: Recipe = Recipe.parse({
      name: "suite-recipe", description: "Run a saved suite", start: "suite",
      nodes: { suite: { use: "suite-check" } }, successOutcomes: ["suite:success"],
    });
    const definitions = {
      recipeHash: definitionHash(recipe),
      nodes: { "suite-check": { definition: { ...legacy, command: ["npx", "--no-install", "vitest", "run", "--project", "{params.suite}"] }, sidecars: {}, hash: "a".repeat(64) } },
    };
    const scripted = {
      recipeHash: definitionHash(recipe),
      nodes: {
        "script-check": { definition: { ...legacy, name: "script-check", script: "check.sh" }, sidecars: { "check.sh": "echo from file\n" }, hash: "b".repeat(64) },
      },
    };
    restoreAccountColumns(old.db);
    old.db.exec(`INSERT INTO catalog_nodes (name, description, kind, shipped, timeout_sec, changes_files, retry)
        VALUES ('suite-check', 'Run a suite', 'command', 1, 60, 0, 1),
               ('named-check', 'Named script', 'command', 0, 60, 0, 1),
               ('other-check', 'Other named script', 'command', 0, 60, 0, 1),
               ('publish', 'Publish', 'repository', 0, 60, 0, 1);
      INSERT INTO catalog_node_lists (node, field, position, value)
        VALUES ('suite-check', 'outcomes', 0, 'success'), ('named-check', 'outcomes', 0, 'success'),
               ('other-check', 'outcomes', 0, 'success'), ('publish', 'outcomes', 0, 'success');
      INSERT INTO catalog_commands (node, action, script)
        VALUES ('suite-check', 'command', NULL), ('named-check', 'command', 'named-check.sh'),
               ('other-check', 'command', 'shared-check.sh'), ('publish', 'probe', 'shared-check.sh');
      INSERT INTO catalog_command_args (node, action, position, argument)
        VALUES ('suite-check', 'command', 0, 'npx'), ('suite-check', 'command', 1, '--no-install'),
               ('suite-check', 'command', 2, 'vitest'), ('suite-check', 'command', 3, 'run'),
               ('suite-check', 'command', 4, '--project'), ('suite-check', 'command', 5, '{params.suite}');
      INSERT INTO catalog_outcome_rules (node, position, outcome, exit_code)
        VALUES ('suite-check', 0, 'success', 0), ('named-check', 0, 'success', 0),
               ('other-check', 0, 'success', 0), ('publish', 0, 'success', 0);
      INSERT INTO catalog_node_content VALUES ('named-check.sh', 'shell', 'echo named\n', 0),
        ('shared-check.sh', 'shell', 'echo shared\n', 0);
      INSERT INTO events (id, job_id, type, payload, at)
        VALUES ('01MIGRATESCRIPT0000000000', '${job}', 'job.created', '${JSON.stringify({ ...created.payload, recipe, definitions }).replaceAll("'", "''")}', 0),
               ('01MIGRATESCRIPT0000000001', '01JOB2', 'job.definitions_saved', '${JSON.stringify(scripted).replaceAll("'", "''")}', 0);
      ALTER TABLE node_runs DROP COLUMN wait_deadline_at;
      UPDATE schema_version SET version = 41;`);
    old.close();
    const db: ProjectDb = new ProjectDb(path);
    try {
      expect(db.catalog.node("suite-check")).toMatchObject({
        script: expect.stringContaining("PECORE_PARAMS_SUITE"),
      });
      expect(db.catalog.node("suite-check")).toMatchObject({ script: expect.not.stringContaining("{params.suite}") });
      expect(db.catalog.node("named-check")).toMatchObject({ script: "echo named" });
      expect(db.catalog.content("named-check.sh")).toBeNull();
      expect(db.catalog.content("shared-check.sh")).toBe("echo shared\n");
      expect(db.db.prepare("SELECT count(*) AS n FROM catalog_command_args").get()).toEqual({ n: 0 });
      const snapshot = jobDefinitions(db, job)!;
      expect(snapshot.nodes["suite-check"]?.definition).toMatchObject({
        kind: "command", script: expect.stringContaining("PECORE_PARAMS_SUITE"),
      });
      expect(snapshot.nodes["suite-check"]?.hash).not.toBe("a".repeat(64));
      expect(snapshot.nodes["suite-check"]?.definition).not.toHaveProperty("command");
      const stored = JSON.parse(db.db.prepare<[], string>("SELECT payload FROM events WHERE id = '01MIGRATESCRIPT0000000000'").pluck().get()!);
      expect(stored.definitions.nodes["suite-check"].definition).toMatchObject({ kind: "command", script: expect.stringContaining("PECORE_PARAMS_SUITE") });
      expect(stored.definitions.nodes["suite-check"].hash).toBe(snapshot.nodes["suite-check"]?.hash);

      const storedScript = JSON.parse(db.db.prepare<[], string>("SELECT payload FROM events WHERE id = '01MIGRATESCRIPT0000000001'").pluck().get()!);
      const scriptEntry = storedScript.nodes["script-check"];
      expect(scriptEntry.sidecars).toEqual({ "check.sh": "echo from file\n" });
      expect(scriptEntry.definition).toMatchObject({ kind: "command", script: "echo from file" });
      expect(scriptEntry.definition).not.toHaveProperty("command");
      expect(scriptEntry.hash).not.toBe("b".repeat(64));
      expect(scriptEntry.hash).toBe(definitionHash({ definition: scriptEntry.definition, sidecars: scriptEntry.sidecars }));
      expect(jobDefinitions(db, "01JOB2")?.nodes["script-check"]?.definition).toMatchObject({ kind: "command", script: "echo from file" });
    } finally {
      db.close();
    }
  });

  it("migrates old agent templates, recipe steps and attempts to the agent session fields", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const old: Database.Database = new Database(path);
    for (const name of ["001-init.sql", "002-orders.sql", "003-drop-usage-daily.sql", "004-drop-confirmed-hashes.sql", "005-artifacts.sql",
      "006-attempt-logs.sql", "007-project-definition.sql", "shared-012-catalog.sql", "shared-019-drop-recipe-node-run-limit.sql"]) {
      old.exec(await readFile(new URL(`./migrations/${name}`, import.meta.url), "utf8"));
    }
    old.exec(`INSERT INTO schema_version VALUES (19);
      INSERT INTO catalog_nodes (name, description, kind, shipped, timeout_sec, changes_files, retry, prompt, tier, resume)
        VALUES ('builder', 'Build', 'agent', 0, 60, 1, 0, 'builder.md', 'standard', 1);
      INSERT INTO catalog_node_lists VALUES ('builder', 'outcomes', 0, 'done');
      INSERT INTO catalog_recipes (name, description, shipped, start, has_start_ports, has_ends, has_layout)
        VALUES ('build', 'Build', 0, 'build', 0, 0, 0);
      INSERT INTO catalog_recipe_lists VALUES ('build', 'successOutcomes', 0, 'build:done');
      INSERT INTO catalog_recipe_steps (recipe, step, position, node, optional, session, skip_when_unchanged, has_params, has_agent, has_provider_not)
        VALUES ('build', 'build', 0, 'builder', 0, 'builders', 0, 0, 0, 0);
      INSERT INTO attempts (id, node_run_id, profile, os_user, session_group, session_id, started_at)
        VALUES ('previous', 'old-run', 'profile', 'ac', 'builders', 'S1', 0);`);
    old.close();

    const db: ProjectDb = new ProjectDb(path);
    try {
      const node: Node = db.catalog.node("builder")!;
      const recipe: Recipe = db.catalog.recipe("build")!;
      expect(node).toMatchObject({ kind: "agent", agentSession: "job" });
      expect(node).not.toHaveProperty("resume");
      expect(recipe.nodes.build).not.toHaveProperty("session");
      expect(recipe.nodes.build?.agentSession).toBeUndefined();
      expect(db.db.prepare("SELECT session_id, agent_id, agent_session FROM attempts WHERE id = 'previous'").get())
        .toEqual({ session_id: "S1", agent_id: null, agent_session: null });
      expect(db.db.prepare("SELECT name FROM pragma_table_info('attempts') WHERE name = 'session_group'").get()).toBeUndefined();
      db.catalog.saveNode(Node.parse({ ...node, agentSession: "new" }));
      db.catalog.saveRecipe(Recipe.parse({ ...recipe, nodes: { build: { use: "builder", agentId: "reviewer", agentSession: "job" } } }));
      expect(db.catalog.node("builder")).toHaveProperty("agentSession", "new");
      expect(db.catalog.recipe("build")?.nodes.build).toMatchObject({ agentId: "reviewer", agentSession: "job" });
    } finally {
      db.close();
    }
  });

  it("migrates Shared and Isolated catalog entries and attempts while keeping saved definitions readable", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const old: Database.Database = new Database(path);
    for (const name of ["001-init.sql", "002-orders.sql", "003-drop-usage-daily.sql", "004-drop-confirmed-hashes.sql", "005-artifacts.sql",
      "006-attempt-logs.sql", "007-project-definition.sql", "shared-012-catalog.sql", "shared-019-drop-recipe-node-run-limit.sql",
      "shared-020-agent-context.sql", "021-agent-sessions.sql"]) {
      old.exec(await readFile(new URL(`./migrations/${name}`, import.meta.url), "utf8"));
    }
    old.exec(`INSERT INTO schema_version VALUES (21);
      INSERT INTO catalog_nodes (name, description, kind, shipped, timeout_sec, changes_files, retry, prompt, tier, agent_context)
        VALUES ('builder', 'Build', 'agent', 0, 60, 1, 0, 'builder.md', 'standard', 'shared'),
               ('reviewer', 'Review', 'agent', 0, 60, 0, 0, 'reviewer.md', 'standard', 'isolated'),
               ('github-issues', 'Old intake', 'source', 1, 60, NULL, NULL, NULL, NULL, NULL),
               ('github-issue-comment', 'Post delivery', 'command', 0, 60, 0, 1, NULL, NULL, NULL);
      INSERT INTO catalog_node_content VALUES ('delivery-comment.sh', 'shell', 'printf posted', 0);
      INSERT INTO catalog_commands VALUES ('github-issue-comment', 'command', 'delivery-comment.sh', NULL);
      INSERT INTO catalog_node_lists VALUES ('github-issue-comment', 'credentials', 0, 'gh-alice'), ('github-issue-comment', 'outcomes', 0, 'done');
      INSERT INTO catalog_outcome_rules VALUES ('github-issue-comment', 0, 'done', 0, NULL, NULL);
      INSERT INTO project_definition (id, name, base_branch, source_node, source_account, uses_templates, has_variables, has_credentials, has_recipe_knowledge)
        VALUES ('demo', 'Demo', 'main', 'github-issues', 'gh-alice', 0, 0, 0, 0);
      INSERT INTO catalog_node_lists VALUES ('builder', 'outcomes', 0, 'done'), ('reviewer', 'outcomes', 0, 'done');
      INSERT INTO catalog_recipes (name, description, shipped, start, has_start_ports, has_ends, has_layout)
        VALUES ('build', 'Build', 0, 'build', 0, 0, 0);
      INSERT INTO catalog_recipe_lists VALUES ('build', 'successOutcomes', 0, 'build:done');
      INSERT INTO catalog_recipe_steps (recipe, step, position, node, optional, skip_when_unchanged, has_params, has_agent, has_provider_not, agent_context)
        VALUES ('build', 'build', 0, 'builder', 0, 0, 0, 0, 0, 'isolated'),
               ('build', 'review', 1, 'reviewer', 0, 0, 0, 0, 0, 'shared'),
               ('build', 'inherit', 2, 'builder', 0, 0, 0, 0, 0, NULL);
      INSERT INTO attempts (id, node_run_id, profile, os_user, session_id, started_at, agent_id, agent_context)
        VALUES ('a1', 'build-run', 'profile', 'ac', 'S1', 0, 'agent-default', 'shared'),
               ('a2', 'review-run', 'profile', 'ac', 'S2', 0, 'agent-default', 'isolated');`);
    const hash: string = "a".repeat(64);
    const snapshot = {
      recipeHash: hash,
      nodes: {
        reviewer: {
          definition: {
            name: "reviewer", description: "Review", kind: "agent", prompt: "reviewer.md", changesFiles: false,
            timeoutSec: 60, agent: { tier: "standard" }, outcomes: ["done"], agentContext: "isolated",
          },
          sidecars: { "reviewer.md": "Review" },
          hash,
        },
        tests: {
          definition: {
            name: "tests", description: "Test", kind: "command", changesFiles: false, timeoutSec: 60,
            outcomes: ["passed"], command: ["true"], outcomeRules: [{ exitCode: 0, outcome: "passed" }], cleanCheckout: true,
          },
          sidecars: {},
          hash,
        },
      },
    };
    old.prepare("INSERT INTO events VALUES ('e1', ?, 'job.definitions_saved', ?, 0)").run(job, JSON.stringify(snapshot));
    old.prepare("INSERT INTO events VALUES ('e2', ?, 'attempt.started', ?, 0)").run(job, JSON.stringify({
      attemptId: "a1", nodeRunId: "build-run", profile: "profile", connector: "fake", harnessVersion: null, connectorVersion: null, account: "fake",
      osUser: "ac", agentId: "agent-default", agentContext: "shared",
    }));
    old.close();

    const db: ProjectDb = new ProjectDb(path);
    try {
      expect(db.catalog.node("github-issues")).toBeNull();
      expect(db.catalog.node("github-issue-comment")).toBeNull();
      expect(db.definition.read()?.tracker).toEqual({ provider: "github", account: "gh-alice" });
      expect(db.catalog.node("builder")).toHaveProperty("agentSession", "job");
      expect(db.catalog.node("reviewer")).toHaveProperty("agentSession", "new");
      const recipe: Recipe = db.catalog.recipe("build")!;
      expect(recipe.nodes.build?.agentSession).toBe("new");
      expect(recipe.nodes.review?.agentSession).toBe("job");
      expect(recipe.nodes.inherit?.agentSession).toBeUndefined();
      expect(db.db.prepare("SELECT id, session_id, agent_session FROM attempts ORDER BY id").all()).toEqual([
        { id: "a1", session_id: "S1", agent_session: "job" },
        { id: "a2", session_id: "S2", agent_session: "new" },
      ]);
      const event = db.events(job).find(({ type }) => type === "attempt.started");
      expect(event?.payload).toMatchObject({ agentId: "agent-default", agentSession: "job" });
      expect(event?.payload).not.toHaveProperty("agentContext");
      const saved = jobDefinitions(db, job);
      const testsDefinition: Node = Node.parse(snapshot.nodes.tests.definition);
      expect(saved?.nodes.reviewer).toMatchObject({ definition: { agentSession: "new" }, hash });
      expect(saved?.nodes.tests).toMatchObject({
        definition: { kind: "command", script: "exec 'true'" },
        hash: definitionHash({ definition: testsDefinition, sidecars: {} }),
      });
      expect(saved?.nodes.tests?.definition).not.toHaveProperty("cleanCheckout");
    } finally {
      db.close();
    }
  });

  it("persists artifact bytes and metadata by job, run, name and type", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const db: ProjectDb = new ProjectDb(path);
    db.append([created]);
    const content: string = "a change\n";
    const ref: Artifact = db.saveArtifact(job, "lint-0", "output", "log", content, "tree");
    const patch: Artifact = db.saveArtifact(job, "lint-0", "output", "diff", "+change\n", "tree");
    db.close();

    const reopened: ProjectDb = new ProjectDb(path);
    try {
      expect(ref).toEqual({ jobId: job, run: "lint-0", name: "output", type: "log", sha256: createHash("sha256").update(content).digest("hex"), filesHash: "tree" });
      expect(reopened.db.prepare("SELECT sha256, files_hash FROM artifacts WHERE type = 'log'").get()).toEqual({ sha256: ref.sha256, files_hash: "tree" });
      expect(reopened.requireArtifact(ref)).toEqual(Buffer.from(content));
      expect(reopened.requireArtifact(ref, 2)).toEqual(Buffer.from("a "));
      expect(reopened.requireArtifact(patch)).toEqual(Buffer.from("+change\n"));
    } finally {
      reopened.close();
    }
  });

  it("updates the job and node run views with each event", async () => {
    const db = new ProjectDb(join(await tempDir(), "pecore.db"));
    db.append([created], 1000);
    db.append([{ jobId: job, type: "job.state_changed", payload: { state: "running", reason: null } }], 2000);
    db.append(
      [
        { jobId: job, type: "node_run.created", payload: { nodeRunId: `${job}/lint#0`, node: "lint", round: 0 } },
        { jobId: job, type: "node_run.state_changed", payload: { nodeRunId: `${job}/lint#0`, state: "running", waitingReason: null, pgid: 42, osUser: "ac" } },
      ],
      3000,
    );
    db.append([{ jobId: job, type: "node_run.completed", payload: { nodeRunId: `${job}/lint#0`, outcome: "passed", filesHashBefore: "t1", filesHashAfter: "t1", artifacts: [] } }], 4000);
    db.append([{ jobId: job, type: "job.state_changed", payload: { state: "failed", reason: "lint:failed" } }], 5000);
    expect(db.db.prepare("SELECT state, failure_reason, waiting_reason, created_at, updated_at FROM jobs").get()).toEqual({
      state: "failed",
      failure_reason: "lint:failed",
      waiting_reason: null,
      created_at: 1000,
      updated_at: 5000,
    });
    expect(db.db.prepare("SELECT state, outcome, pgid, os_user, started_at, ended_at FROM node_runs").get()).toEqual({
      state: "completed",
      outcome: "passed",
      pgid: 42,
      os_user: "ac",
      started_at: 3000,
      ended_at: 4000,
    });
    expect(db.events(job).map((e) => e.type)).toEqual(["job.created", "job.state_changed", "node_run.created", "node_run.state_changed", "node_run.completed", "job.state_changed"]);
    db.close();
  });

  it("keeps ordered attempt logs and their tails after the attempts end and the database reopens", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const db: ProjectDb = new ProjectDb(path);
    db.append([created]);
    for (const id of ["A1", "A2"]) {
      db.append([
        { jobId: job, type: "attempt.started", payload: { attemptId: id, nodeRunId: `${job}/code#0`, profile: "opus", connector: "claude-code", harnessVersion: "2.1.327", connectorVersion: "0.108.0", account: "claude", osUser: "ac", agentId: "agent-default", agentSession: "job" } },
      ], 10);
    }
    db.logs.write("A1", { dir: "out", msg: { id: 1 }, at: 13 });
    db.logs.write("A1", { dir: "err", line: "é", at: 12 });
    db.logs.write("A2", { dir: "cmd", text: "still running", at: 11 });
    db.append([{ jobId: job, type: "attempt.ended", payload: { attemptId: "A1", endReason: "done", model: "claude-opus-5-5", account: "claude", tokens: { input: 10, output: 20, cacheRead: 300, cacheWrite: 40 }, cost: 0.5 } }], 20);
    expect(db.db.prepare("SELECT model, end_reason FROM attempts WHERE id = 'A1'").get()).toEqual({ model: "claude-opus-5-5", end_reason: "done" });
    db.close();

    const reopened: ProjectDb = new ProjectDb(path);
    try {
      expect(reopened.logs.read("A1")).toEqual([{ dir: "out", msg: { id: 1 }, at: 13 }, { dir: "err", line: "é", at: 12 }]);
      expect(reopened.logs.tail("A1", 13)).toEqual({ bytes: Buffer.from('é","at":12}\n'), truncated: true });
      expect(reopened.logs.tail("A2", 1000)).toEqual({ bytes: Buffer.from('{"dir":"cmd","text":"still running","at":11}\n'), truncated: false });
      expect(reopened.logs.status("A1")).toBe("available");
      expect(reopened.logs.status("A2")).toBe("available");
    } finally {
      reopened.close();
    }
  });

  it("rejects an invalid event and writes nothing of its transaction", async () => {
    const db = new ProjectDb(join(await tempDir(), "pecore.db"));
    expect(() => db.append([created, { jobId: job, type: "job.state_changed", payload: { state: "lost", reason: null } } as never])).toThrow();
    expect(db.events()).toEqual([]);
    expect(db.db.prepare("SELECT count(*) AS n FROM jobs").get()).toEqual({ n: 0 });
    db.close();
  });

  it("keeps the queue item and its resolution", async () => {
    const db = new ProjectDb(join(await tempDir(), "pecore.db"));
    db.append([
      created,
      { jobId: job, type: "queue.added", payload: { itemId: "Q1", kind: "human-node", subject: { node: "human" }, subjectHash: "h", choices: ["approve", "reject"] } },
      { jobId: job, type: "queue.resolved", payload: { itemId: "Q1", state: "resolved", choice: "approve", note: null } },
    ]);
    expect(db.db.prepare("SELECT job_id, state, choice, choices FROM human_queue").get()).toEqual({ job_id: job, state: "resolved", choice: "approve", choices: '["approve","reject"]' });
    db.close();
  });
});

describe("chats.db", () => {
  it("migrates the saved Assistant and PM identity while dropping personality traits", async () => {
    const file: string = join(await tempDir(), "chats.db");
    const old: Database.Database = new Database(file);
    for (const name of ["chats-009-agent-contexts.sql", "chats-010-configuration.sql", "shared-012-catalog.sql"]) {
      old.exec(await readFile(new URL(`./migrations/${name}`, import.meta.url), "utf8"));
    }
    old.exec(`CREATE TABLE schema_version (version INTEGER PRIMARY KEY);
      INSERT INTO schema_version VALUES (13);
      INSERT INTO catalog_recipes (name, description, shipped, has_start_ports, max_node_runs, has_ends, has_layout)
        VALUES ('saved-recipe', 'Saved recipe', 0, 0, 60, 0, 0);
      INSERT INTO agents VALUES
        ('assistant', 0, 'assistant', 'Old Name', 'account', 'saved-model', 'high', 65536, 131072, NULL, 0),
        ('pm-project', 1, 'pm', 'Chris', 'old-account', 'old-model', NULL, 131072, 262144, '#DC2626', 1),
        ('custom', 2, 'agent', 'Reviewer', NULL, NULL, NULL, 131072, 262144, NULL, 0),
        ('coloured', 3, 'agent', 'Builder', NULL, NULL, NULL, 131072, 262144, '#123456', 1);
      INSERT INTO agent_traits VALUES ('assistant', 0, 'critical');
      INSERT INTO assistant_traits VALUES (0, 'bold');
      INSERT INTO agent_contexts VALUES ('assistant', 'Assistant context'), ('pm-default', 'Default context');`);
    old.close();
    const db: ChatsDb = new ChatsDb(file);
    try {
      const configuration = new Configuration(db.db);
      expect(configuration.agents().agents).toEqual([
        { id: "assistant", kind: "agent", name: "Assistant", color: "#FFFFFF", model: { account: "account", model: "saved-model", effort: "high" }, compaction: { auto: 65_536, max: 131_072 } },
        { id: "pm-project", kind: "pm", name: "Chris", color: "#DC2626", cardId: "agent-default" },
        { id: "custom", kind: "agent", name: "Reviewer", color: "#FFFFFF", model: null, compaction: { auto: 131_072, max: 262_144 } },
        { id: "coloured", kind: "agent", name: "Builder", color: "#123456", model: null, compaction: { auto: 131_072, max: 262_144 } },
      ]);
      expect(db.agentContext("assistant")).toBe("Assistant context");
      expect(db.agentContext("agent-default")).toBe("Default context");
      expect(db.db.prepare("SELECT count(*) FROM sqlite_schema WHERE name IN ('agent_traits', 'assistant_traits')").pluck().get()).toBe(0);
      expect(new Catalog(db.db).recipe("saved-recipe")).toMatchObject({ name: "saved-recipe", description: "Saved recipe" });
      expect(db.db.prepare("SELECT name FROM pragma_table_info('catalog_recipes') WHERE name = 'max_node_runs'").get()).toBeUndefined();
    } finally {
      db.close();
    }
  });

  it("replaces a saved Spec Writer node with the shipped Spec Reviewer", async () => {
    const file: string = join(await tempDir(), "chats.db");
    savedSpecWriter(file, 600);
    const db: ChatsDb = new ChatsDb(file);
    const templates: ChatsDb = new ChatsDb(":memory:");
    const library: Catalog = new Catalog(templates.db);
    try {
      await seedTemplates(library, shippedTemplates);
      const catalog = new Catalog(db.db);
      await seedTemplates(catalog, shippedTemplates);
      const shipped: Node = library.node("spec-reviewer")!;
      if (shipped.kind !== "agent") throw new Error("spec-reviewer is not an agent");
      expect(catalog.node("spec-writer")).toBeNull();
      expect(catalog.node("spec-reviewer")).toMatchObject({
        name: "spec-reviewer", prompt: "spec-reviewer.md", description: shipped.description,
        outcomes: shipped.outcomes, outputs: shipped.outputs, timeoutSec: shipped.timeoutSec,
      });
      expect(catalog.content("spec-reviewer.md")).toBe(library.content("spec-reviewer.md"));
      expect(catalog.content("spec-writer.md")).toBeNull();
      expect(catalog.recipe("mine")).toMatchObject({
        start: "spec-reviewer", onBaseChanged: "spec-reviewer",
        nodes: { "spec-reviewer": { use: "spec-reviewer" } },
        ends: [{ from: "spec-reviewer", on: "success", result: "succeeded" }, { from: "spec-reviewer", on: "rejected", result: "not_delivered" }],
        layout: { "spec-reviewer": { x: 0, y: 0 } },
      });
      expect(catalog.recipe("mine")?.nodes["spec-writer"]).toBeUndefined();
    } finally {
      templates.close();
      db.close();
    }
  });

  it("replaces a saved Spec Writer node whose shipped timeout was edited", async () => {
    const file: string = join(await tempDir(), "chats.db");
    savedSpecWriter(file, 1200);
    const db: ChatsDb = new ChatsDb(file);
    const templates: ChatsDb = new ChatsDb(":memory:");
    const library: Catalog = new Catalog(templates.db);
    try {
      await seedTemplates(library, shippedTemplates);
      const catalog = new Catalog(db.db);
      await seedTemplates(catalog, shippedTemplates);
      const shipped: Node = library.node("spec-reviewer")!;
      const reviewer: Node | null = catalog.node("spec-reviewer");
      if (shipped.kind !== "agent" || reviewer?.kind !== "agent") throw new Error("spec-reviewer is not an agent");
      expect(reviewer).toMatchObject({
        description: shipped.description, prompt: "spec-reviewer.md", timeoutSec: shipped.timeoutSec,
      });
      expect(reviewer.timeoutSec).not.toBe(1200);
      expect(catalog.content("spec-reviewer.md")).toBe(library.content("spec-reviewer.md"));
      expect(catalog.content("spec-writer.md")).toBeNull();
    } finally {
      templates.close();
      db.close();
    }
  });

  it("replaces a saved Human Review node with the shipped Human Code Review", async () => {
    const file: string = join(await tempDir(), "chats.db");
    savedHumanReview(file);
    const db: ChatsDb = new ChatsDb(file);
    const templates: ChatsDb = new ChatsDb(":memory:");
    const library: Catalog = new Catalog(templates.db);
    try {
      await seedTemplates(library, shippedTemplates);
      const catalog = new Catalog(db.db);
      await seedTemplates(catalog, shippedTemplates);
      const shipped: Node = library.node("human-code-review")!;
      expect(catalog.node("human-review")).toBeNull();
      expect(catalog.node("human-code-review")).toMatchObject({
        name: "human-code-review", description: shipped.description,
        interface: "code-review", outcomes: shipped.outcomes, outputs: shipped.outputs,
      });
      expect(catalog.node("human-report-review")).toMatchObject({
        name: "human-report-review", interface: "report-review",
        outcomes: ["approved", "changes_requested", "rejected"], outputs: { changes_requested: "feedback" },
      });
    } finally {
      templates.close();
      db.close();
    }
  });

  it("renames saved Human Review step ids and recipes while keeping job history", async () => {
    const dir: string = join(await tempDir(), "demo");
    await mkdir(dir, { recursive: true });
    const path: string = join(dir, "pecore.db");
    const templates: ChatsDb = new ChatsDb(":memory:");
    const library: Catalog = new Catalog(templates.db);
    await seedTemplates(library, shippedTemplates);
    const review: Node = Node.parse({
      name: "human-review", description: "Review the change", kind: "human", interface: "code-review",
      outcomes: ["approved", "changes_requested", "rejected"], outputs: { changes_requested: "code_review" },
    });
    const recipe: Recipe = Recipe.parse({
      name: "local-review", description: "Local review", start: "human-review", onBaseChanged: "human-review",
      layout: { "human-review": { x: 0, y: 0 }, review: { x: 400, y: 0 } },
      nodes: {
        "human-review": { use: "human-review" },
        review: { use: "human-review", reads: ["human-review"], requires: ["human-review"] },
      },
      edges: [{ from: "human-review", on: "approved", to: "review" }],
      ends: [
        { from: "human-review", on: "changes_requested", result: "not_delivered" },
        { from: "human-review", on: "rejected", result: "not_delivered" },
        { from: "review", on: "approved", result: "succeeded" },
        { from: "review", on: "changes_requested", result: "not_delivered" },
        { from: "review", on: "rejected", result: "not_delivered" },
        { from: "review", on: "stale", result: "failed" },
      ],
    });
    const successRecipe: Recipe = Recipe.parse({
      name: "local-success", description: "Local success", start: "human-review", successOutcomes: ["human-review:approved"],
      nodes: { "human-review": { use: "human-review" } }, layout: { "human-review": { x: 0, y: 0 } },
    });
    const definitions = await snapshotDefinitions(recipe, new Map([["human-review", review]]), "");
    const old: ProjectDb = new ProjectDb(path);
    old.definition.write({ id: "demo", name: "Demo", repo: null, folder: null, createRepo: null, baseBranch: "main", services: null, pm: null, tracker: null });
    old.catalog.saveNode(review);
    old.catalog.saveRecipe(recipe);
    old.catalog.saveRecipe(successRecipe);
    old.append([{ ...created, payload: { ...created.payload, recipe, definitions } }]);
    old.db.prepare("UPDATE schema_version SET version = 46").run();
    old.close();
    const project: ProjectDb = new ProjectDb(path, templates.db);
    try {
      expect(project.catalog.node("human-review")).toBeNull();
      expect(project.catalog.recipe("local-review")).toMatchObject({
        start: "human-code-review", onBaseChanged: "human-code-review",
        nodes: {
          "human-code-review": { use: "human-code-review" },
          review: { use: "human-code-review", reads: ["human-code-review"], requires: ["human-code-review"] },
        },
        edges: [{ from: "human-code-review", on: "approved", to: "review" }],
        layout: { "human-code-review": { x: 0, y: 0 }, review: { x: 400, y: 0 } },
      });
      expect(project.catalog.recipe("local-review")?.nodes["human-review"]).toBeUndefined();
      expect(project.catalog.recipe("local-success")).toMatchObject({
        start: "human-code-review", successOutcomes: ["human-code-review:approved"], nodes: { "human-code-review": { use: "human-code-review" } },
      });
      expect(project.catalog.node("human-code-review")).toMatchObject({
        description: library.node("human-code-review")?.description,
        interface: "code-review",
        outcomes: ["approved", "changes_requested", "rejected"],
        outputs: { changes_requested: "code_review" },
      });
      expect(project.events(job).find(({ type }) => type === "job.created")?.payload).toMatchObject({
        recipe: { nodes: { "human-review": { use: "human-review" } } },
        definitions: { nodes: { "human-review": { definition: { name: "human-review" } } } },
      });
      expect(jobDefinitions(project, job)?.nodes["human-review"]?.definition).toMatchObject({ name: "human-review" });
      const loaded = await loadProject(dir, shippedTemplates, project.definition.read(), { global: library, project: project.catalog });
      expect(loaded.errors).toEqual([]);
      expect(nextStep(loaded.recipes.get("local-review")!, loaded.nodes, [])).toEqual({ kind: "run", nodeId: "human-code-review", round: 0, viaEdge: null });
    } finally {
      project.close();
      templates.close();
    }
  });

  it("removes unused legacy tracker nodes from the global catalog", async () => {
    const file: string = join(await tempDir(), "chats.db");
    const old: ChatsDb = new ChatsDb(file);
    const catalog: Catalog = new Catalog(old.db);
    for (const name of legacyTrackerNames) {
      const node: Node = legacyTrackerNode(name);
      catalog.saveNode(node);
      if (node.kind === "agent") catalog.saveContent(node.prompt, `${name} prompt\n`);
    }
    catalog.saveNode(Node.parse({
      name: "post-delivery-to-ticket", description: "Post the delivery to the ticket", kind: "agent", prompt: "post-delivery-to-ticket.md",
      outcomes: ["success", "failure"], failOutcomes: ["failure"], changesFiles: false, timeoutSec: 120,
      agent: { tier: "standard" }, tracker: { access: "read-write", account: "project.account" },
    }));
    catalog.saveContent("post-delivery-to-ticket.md", "Post the delivery to the ticket.\n");
    catalog.saveRecipe(Recipe.parse({
      name: "read-ticket", description: "Read a ticket", start: "read",
      nodes: { read: { use: "github-ticket-read" } },
      ends: [{ from: "read", on: "success", result: "succeeded" }, { from: "read", on: "failure", result: "failed" }],
    }));
    old.db.prepare("UPDATE schema_version SET version = 47").run();
    old.close();

    const db: ChatsDb = new ChatsDb(file);
    try {
      const migrated: Catalog = new Catalog(db.db);
      expect(db.version()).toBe(48);
      expect(migrated.node("github-ticket-read")).toMatchObject({ kind: "agent", prompt: "github-ticket-read-tracker-agent.md" });
      expect(migrated.content("github-ticket-read-tracker-agent.md")).toBe("github-ticket-read prompt\n");
      expect(migrated.node("post-delivery-to-ticket")).toMatchObject({ kind: "agent", prompt: "post-delivery-to-ticket.md" });
      expect(migrated.content("post-delivery-to-ticket.md")).toBe("Post the delivery to the ticket.\n");
      for (const name of legacyTrackerNames.filter((candidate) => candidate !== "github-ticket-read")) {
        expect(migrated.node(name)).toBeNull();
        expect(migrated.content(`${name}-tracker-agent.md`)).toBeNull();
        expect(db.db.prepare("SELECT count(*) FROM catalog_node_lists WHERE node = ?").pluck().get(name)).toBe(0);
        expect(db.db.prepare("SELECT count(*) FROM catalog_node_params WHERE node = ?").pluck().get(name)).toBe(0);
        expect(db.db.prepare("SELECT count(*) FROM catalog_node_waits WHERE node = ?").pluck().get(name)).toBe(0);
      }
    } finally {
      db.close();
    }
  });

  it("removes unused legacy tracker nodes from a project catalog and keeps job history", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const old: ProjectDb = new ProjectDb(path);
    const catalog: Catalog = new Catalog(old.db);
    const read: Node = legacyTrackerNode("gitlab-ticket-read");
    const search: Node = legacyTrackerNode("gitlab-ticket-search");
    for (const node of [read, search]) {
      catalog.saveNode(node);
      if (node.kind === "agent") catalog.saveContent(node.prompt, `${node.name} prompt\n`);
    }
    const recipe: Recipe = Recipe.parse({
      name: "read-ticket", description: "Read a ticket", start: "read",
      nodes: { read: { use: read.name } },
      ends: [{ from: "read", on: "success", result: "succeeded" }, { from: "read", on: "failure", result: "failed" }],
    });
    catalog.saveRecipe(recipe);
    const definitions = await snapshotDefinitions(recipe, new Map([[read.name, read]]), "", {
      "gitlab-ticket-read-tracker-agent.md": "gitlab-ticket-read prompt\n",
    });
    const sidecars: Record<string, string> = { "gitlab-ticket-search-tracker-agent.md": "gitlab-ticket-search prompt\n" };
    definitions.nodes[search.name] = { definition: search, sidecars, hash: definitionHash({ definition: search, sidecars }) };
    old.append([{ ...created, payload: { ...created.payload, recipe, definitions } }]);
    old.db.prepare("UPDATE schema_version SET version = 47").run();
    old.close();

    const db: ProjectDb = new ProjectDb(path);
    try {
      expect(db.version()).toBe(48);
      expect(db.catalog.node("gitlab-ticket-read")).not.toBeNull();
      expect(db.catalog.content("gitlab-ticket-read-tracker-agent.md")).toBe("gitlab-ticket-read prompt\n");
      expect(db.catalog.node("gitlab-ticket-search")).toBeNull();
      expect(db.catalog.content("gitlab-ticket-search-tracker-agent.md")).toBeNull();
      expect(jobDefinitions(db, job)?.nodes["gitlab-ticket-search"]).toMatchObject({
        definition: { name: "gitlab-ticket-search", kind: "agent" },
      });
    } finally {
      db.close();
    }
  });

  it("drops the AI tool colours saved by an older database", async () => {
    const file: string = join(await tempDir(), "chats.db");
    const old: Database.Database = new Database(file);
    old.exec(await readFile(new URL("./migrations/chats-010-configuration.sql", import.meta.url), "utf8"));
    old.exec(`CREATE TABLE schema_version (version INTEGER PRIMARY KEY);
      INSERT INTO schema_version VALUES (39);
      INSERT INTO harness_colors (harness, color) VALUES ('codex', '#14B8A6');
      INSERT INTO settings VALUES (1, NULL, NULL, 4, NULL, 10, 300, '~', 0, NULL, 131072, 262144, NULL, 131072, 262144);`);
    old.close();
    const db = new ChatsDb(file);
    try {
      expect(db.version()).toBe(48);
      expect(db.db.prepare("SELECT count(*) FROM sqlite_schema WHERE name = 'harness_colors'").pluck().get()).toBe(0);
      expect(new Configuration(db.db).settings()).not.toHaveProperty("harnessColors");
    } finally {
      db.close();
    }
  });

  it("keeps existing accounts enabled when it adds the account switch", async () => {
    const file: string = join(await tempDir(), "chats.db");
    const old = new ChatsDb(file);
    old.db.prepare(`INSERT INTO accounts (id, position, kind, provider, connector, login, email, max_parallel)
      VALUES ('claude-code', 0, 'model', 'anthropic', 'claude-code', 'subscription', NULL, 2)`).run();
    restoreAccountColumns(old.db);
    old.db.exec("ALTER TABLE accounts DROP COLUMN enabled; DELETE FROM schema_version; INSERT INTO schema_version (version) VALUES (40)");
    old.close();

    const db = new ChatsDb(file);
    try {
      expect(db.version()).toBe(48);
      expect(new Configuration(db.db).accounts().accounts).toEqual([
        { id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription", email: null, maxParallel: 2, enabled: true },
      ]);
    } finally {
      db.close();
    }
  });

  it("writes new accounts enabled", () => {
    const db = new ChatsDb(":memory:");
    try {
      const configuration = new Configuration(db.db);
      configuration.write({ accounts: { accounts: [
        { id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription", email: null, maxParallel: 2 },
      ] } });
      expect(configuration.accounts().accounts[0]).toMatchObject({ id: "claude-code", enabled: true });
    } finally {
      db.close();
    }
  });

  it("applies its migrations and keeps the last notifications", async () => {
    const db = new ChatsDb(join(await tempDir(), "chats.db"));
    expect(db.version()).toBe(48);
    expect(db.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'catalog_node_waits'").get()).toEqual({ name: "catalog_node_waits" });
    for (let i = 0; i < notificationsKept + 3; i++) db.addNotification({ kind: "job", title: `n${i}`, body: "" }, 1000 + i);
    const kept = db.notifications();
    expect(kept).toHaveLength(notificationsKept);
    expect(kept[0]!.title).toBe(`n${notificationsKept + 2}`);
    db.close();
  });

  it("starts with the Assistant chat only, and replaces a database of an older version", async () => {
    const file = join(await tempDir(), "chats.db");
    const old = new ChatsDb(file);
    expect(old.chats()).toEqual([{ id: assistantChat, project: null }]);
    old.addMessage(assistantChat, "user", "hello", []);
    for (const name of old.db.prepare<[], string>("SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE 'catalog_%' ORDER BY rowid DESC").pluck().all()) {
      old.db.exec(`DROP TABLE "${name}"`);
    }
    old.db.exec(`DROP TABLE agent_contexts; DROP TABLE settings; DROP TABLE ui_preferences;
      DROP TABLE agents; DROP TABLE tier_profiles;
      DROP TABLE profiles; DROP TABLE accounts; DROP TABLE auto_setup_profiles; DROP TABLE theme_tokens; DROP TABLE themes;
      UPDATE schema_version SET version = 5`);
    old.close();
    const db = new ChatsDb(file);
    expect(db.version()).toBe(48);
    expect(db.messages(assistantChat)).toEqual([]);
    db.close();
  });

  it("keeps each agent's context after reopening the database", async () => {
    const path: string = join(await tempDir(), "chats.db");
    const db: ChatsDb = new ChatsDb(path);
    db.setAgentContext("assistant", "# Small changes");
    db.setAgentContext("agent-default", "# Check dependencies");
    db.setAgentContext("assistant", "# Ask before changing scope");
    db.close();

    const reopened: ChatsDb = new ChatsDb(path);
    try {
      expect(reopened.agentContext("assistant")).toBe("# Ask before changing scope");
      expect(reopened.agentContext("agent-default")).toBe("# Check dependencies");
      expect(reopened.agentContext("unknown")).toBe("");
    } finally {
      reopened.close();
    }
  });

  it("keeps one Project Manager chat per project and counts unread Assistant replies", async () => {
    const db = new ChatsDb(join(await tempDir(), "chats.db"));
    const demo: string = db.projectChat("demo");
    expect(db.projectChat("demo")).toBe(demo);
    expect(db.projectChat("shop")).not.toBe(demo);
    db.addMessage(assistantChat, "user", "hi", []);
    db.addMessage(assistantChat, "assistant", "hello", []);
    expect(db.unread(assistantChat)).toBe(1);
    db.markRead(assistantChat);
    expect(db.unread(assistantChat)).toBe(0);
    db.addMessage(assistantChat, "assistant", "more", []);
    expect(db.unread(assistantChat)).toBe(1);
    db.close();
  });

  it("marks notifications seen", async () => {
    const db = new ChatsDb(join(await tempDir(), "chats.db"));
    db.addNotification({ kind: "job-finished", title: "Fix login", body: "done" });
    expect(db.unseenNotifications()).toBe(1);
    db.markNotificationsSeen();
    expect(db.unseenNotifications()).toBe(0);
    expect(db.notifications()).toMatchObject([{ title: "Fix login", seen: true }]);
    db.close();
  });
});
