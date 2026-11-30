import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Node, Recipe } from "@pecore/schemas";
import { afterEach, expect, it, vi } from "vitest";
import { forgeProject } from "../../test/forge-project";
import { restoreAccountColumns } from "../../test/legacy-catalog";
import { jobDefinitions } from "../definitions/snapshot";
import { homePaths } from "../home/layout";
import { Engine } from "../main";
import { ChatsDb } from "../store/chats-db";
import { ProjectDb } from "../store/project-db";
import { gitApp } from "../workdir/git-as";

type CheckRun = { node: string; reset_at: number | null; wait_deadline_at: number | null; outcome: string | null };

function runs(db: ProjectDb, job: string): CheckRun[] {
  return db.db.prepare<[string], CheckRun>("SELECT * FROM node_runs WHERE job_id = ? ORDER BY rowid").all(job);
}

async function until<T>(read: () => T | undefined | false): Promise<T> {
  const deadline: number = performance.now() + 10_000;
  for (;;) {
    const result: T | undefined | false = read();
    if (result) return result;
    if (performance.now() >= deadline) throw new Error("timed out");
    await delay(25);
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("runs a correction with the CI report and completes delivery after the next check", async () => {
  const fixture = await forgeProject();
  let engine: Engine = fixture.engine;
  try {
    const { ctx } = engine.project("shop");
    const recipe: Recipe = Recipe.parse({
      name: "with-ci", description: "Publish and check tests", start: "write",
      nodes: {
        write: { use: "write-spec" }, fix: { use: "fix-tests", reads: ["ci"] },
        commit: { use: "git-commit" }, push: { use: "git-push" }, pr: { use: "open-pr", reads: ["write"] }, ci: { use: "check-ci", reads: ["pr"] },
      },
      edges: [
        { from: "write", on: "done", to: "commit" }, { from: "commit", on: "success", to: "push" },
        { from: "push", on: "success", to: "pr" }, { from: "pr", on: "success", to: "ci" },
        { from: "ci", on: "failure", to: "fix" }, { from: "fix", on: "done", to: "commit" },
      ],
      successOutcomes: ["ci:success"],
    });
    engine.catalog.saveRecipe(recipe);
    engine.catalog.saveNode(Node.parse({
      name: "fix-tests", description: "Make a new commit with the CI report", kind: "command",
      script: "jq -ej '.log' > ci-log.txt && echo fixed >> hello.txt", inputs: ["log"],
      filesAccess: "write", outcomes: ["done"], outcomeRules: [{ exitCode: 0, outcome: "done" }], timeoutSec: 10,
    }));
    ctx.db.definition.write({ ...ctx.project, recipes: ["with-ci"] });
    expect(await engine.reloadProject("shop")).toEqual([]);
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const job: string = await engine.createJob("shop", { title: "Exercise CI", request: "x" });
    const first: string = await until<string>(() => {
      const current = engine.project("shop").executor.job(job);
      return current.waiting_reason === "node_wait" ? fixture.forge.remoteHead("acme/shop", current.branch) ?? undefined : undefined;
    });
    const initial = runs(engine.project("shop").ctx.db, job).find(({ node }) => node === "ci")!;
    await engine.shutdown();
    engine = await Engine.start({ home: fixture.home, templates: fixture.templates });
    const { ctx: reopened, executor } = engine.project("shop");
    const branch: string = executor.job(job).branch;
    expect(executor.job(job).waiting_reason).toBe("node_wait");
    expect(runs(reopened.db, job).find(({ node }) => node === "ci")).toMatchObject({
      reset_at: initial.reset_at, wait_deadline_at: initial.wait_deadline_at,
    });
    await fixture.forge.set({ checks: { [first]: [{ name: "tests", bucket: "fail", link: "https://github.com/acme/shop/actions/runs/1", description: "unit tests failed" }] } });
    await vi.advanceTimersByTimeAsync(30_000);
    const second: string = await until<string>(() => {
      const next = fixture.forge.remoteHead("acme/shop", branch);
      return executor.job(job).waiting_reason === "node_wait" && next && next !== first ? next : undefined;
    });
    await fixture.forge.set({ checks: { [second]: [{ name: "tests", bucket: "pass", link: "" }] } });
    await vi.advanceTimersByTimeAsync(30_000);
    await until(() => executor.job(job).state === "succeeded");
    expect((await fixture.forge.state()).prs).toHaveLength(1);
    expect(runs(engine.project("shop").ctx.db, job).filter(({ node }) => node === "ci").map(({ outcome }) => outcome)).toEqual(["failure", "success"]);
    expect(await gitApp(fixture.forge.remote("acme/shop"), ["show", `${second}:ci-log.txt`])).toContain("unit tests failed");
  } finally {
    await engine.shutdown();
  }
}, 35000);

it("starts a saved delivery with its migrated account commands and CI setting", async () => {
  const fixture = await forgeProject();
  let engine: Engine = fixture.engine;
  try {
    await engine.pauseAll();
    const job: string = await engine.createJob("shop", { title: "Migrate a queued delivery", request: "x" });
    const projectPath: string = join(engine.project("shop").ctx.dir, "pecore.db");
    await engine.shutdown();

    const chats = new ChatsDb(homePaths(fixture.home).chatsDb);
    try {
      restoreAccountColumns(chats.db);
      chats.db.exec(`UPDATE catalog_version SET format = '18';
        UPDATE catalog_recipes SET ci_after = 'pr', ci_on = 'success', ci_interval_sec = 30, ci_timeout_sec = 120,
          ci_max_corrections = 0, shipped = 0 WHERE name = 'deliver';
        UPDATE catalog_recipe_lists SET value = 'pr:ci_passed' WHERE recipe = 'deliver' AND field = 'successOutcomes';
        INSERT INTO catalog_recipe_lists VALUES ('deliver', 'ciChecks', 0, 'tests');
        UPDATE schema_version SET version = 44`);
    } finally {
      chats.close();
    }
    const projectDb = new ProjectDb(projectPath);
    try {
      restoreAccountColumns(projectDb.db);
      const ci: string = JSON.stringify({ after: "pr", on: "success", intervalSec: 30, timeoutSec: 120, maxCorrections: 0, checks: ["tests"] });
      projectDb.db.prepare(`UPDATE jobs SET recipe = json_set(recipe, '$.ci', json(?), '$.successOutcomes[0]', 'pr:ci_passed') WHERE id = ?`).run(ci, job);
      projectDb.db.prepare(`UPDATE events SET payload = json_set(payload,
        '$.recipe.ci', json(?), '$.recipe.successOutcomes[0]', 'pr:ci_passed',
        '$.definitions.nodes.git-push.definition.kind', 'repository',
        '$.definitions.nodes.open-pr.definition.kind', 'repository') WHERE job_id = ? AND type = 'job.created'`).run(ci, job);
      projectDb.db.exec("UPDATE schema_version SET version = 44");
    } finally {
      projectDb.close();
    }

    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    engine = await Engine.start({ home: fixture.home, templates: fixture.templates });
    const { ctx, executor } = engine.project("shop");
    const commit: string = await until(() => executor.job(job).waiting_reason === "node_wait"
      ? fixture.forge.remoteHead("acme/shop", executor.job(job).branch) ?? undefined : undefined);
    const snapshot = jobDefinitions(ctx.db, job)!;
    expect(snapshot.nodes["git-push"]?.definition).toMatchObject({ kind: "command", account: "gh-test" });
    expect(snapshot.nodes["open-pr"]?.definition).toMatchObject({ kind: "command", account: "gh-test" });
    const check: string = ctx.defs.recipes.get("deliver")!.nodes["check-ci"]!.use;
    expect(snapshot.nodes[check]?.definition).toMatchObject({ kind: "command", account: "project.account" });
    expect(ctx.defs.errors).toEqual([]);
    await fixture.forge.set({ checks: { [commit]: [{ name: "tests", bucket: "pass", link: "" }, { name: "other", bucket: "pending", link: "" }] } });
    await vi.advanceTimersByTimeAsync(30_000);
    await until(() => executor.job(job).state === "succeeded");
    expect((await fixture.forge.state()).prs).toHaveLength(1);
  } finally {
    await engine.shutdown();
  }
}, 20000);

it("routes unfinished CI to the timeout outcome at the node deadline", async () => {
  const { engine } = await forgeProject();
  try {
    const { ctx, executor } = engine.project("shop");
    engine.catalog.saveNode(Node.parse({ ...engine.catalog.node("check-ci"), wait: { intervalSec: 30, timeoutSec: 15 } }));
    const delivery: Recipe = engine.catalog.recipe("deliver")!;
    engine.catalog.saveRecipe(Recipe.parse({
      ...delivery, successOutcomes: [], nodes: { ...delivery.nodes, ci: { use: "check-ci", reads: ["pr"] } },
      edges: [...delivery.edges, { from: "pr", on: "success", to: "ci" }],
      ends: [
        { from: "commit", on: "failure", result: "failed" },
        { from: "push", on: "failure", result: "failed" }, { from: "pr", on: "failure", result: "failed" },
        { from: "ci", on: "success", result: "succeeded" }, { from: "ci", on: "failure", result: "failed" },
        { from: "ci", on: "timeout", result: "not_delivered" },
      ],
    }));
    ctx.db.definition.write({ ...ctx.project, recipes: ["deliver"] });
    expect(await engine.reloadProject("shop")).toEqual([]);
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const job: string = await engine.createJob("shop", { title: "Check for timeout", request: "x" });
    await until(() => executor.job(job).waiting_reason === "node_wait");
    await vi.advanceTimersByTimeAsync(15_000);
    await until(() => executor.job(job).state === "not_delivered");
    expect(runs(engine.project("shop").ctx.db, job).find(({ node }) => node === "ci")).toMatchObject({ state: "completed", outcome: "timeout" });
  } finally {
    await engine.shutdown();
  }
}, 15000);
