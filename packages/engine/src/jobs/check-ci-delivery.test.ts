import { setTimeout as delay } from "node:timers/promises";
import { Node, Workflow } from "@pecore/schemas";
import { afterEach, expect, it, vi } from "vitest";
import { forgeProject } from "../../test/forge-project";
import { Engine } from "../main";
import type { ProjectDb } from "../store/project-db";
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

function fixturePr(engine: Engine): void {
  const node: Node = Node.parse({
    name: "fixture-pr", description: "Open a pull request for the pushed branch", kind: "command",
    account: "project.account", inputs: ["pull_request"], outcomes: ["success", "failure"], outputs: { success: "pull_request" },
    failOutcomes: ["failure"], filesAccess: "none", timeoutSec: 30,
    script: `set -eu
repo="$PECORE_PROJECT_REPO_OWNER/$PECORE_PROJECT_REPO_NAME"
draft=$(jq -ce '.pull_request')
title=$(printf '%s\n' "$draft" | jq -er '.title')
body=$(printf '%s\n' "$draft" | jq -er '.body')
url=$(gh pr list --repo "$repo" --head "$PECORE_JOB_BRANCH" --json url --jq '.[0].url // empty')
if [ -z "$url" ]; then
  url=$(printf '%s' "$body" | gh pr create --repo "$repo" --base "$PECORE_JOB_TARGET" --head "$PECORE_JOB_BRANCH" --title "$title" --body-file -)
fi
printf '%s\n' "$draft" | jq -c --arg url "$url" '. + {url: $url}'`,
    outputRules: { success: { stdoutJson: "" } },
    outcomeRules: [{ exitCode: 0, outcome: "success" }, { exitCode: "other", outcome: "failure" }],
  });
  engine.catalog.saveNode(node);
  for (const { ctx } of engine.projects.values()) ctx.defs.nodes.set("fixture-pr", node);
}

it("runs a correction with the CI report and completes delivery after the next check", async () => {
  const fixture = await forgeProject();
  let engine: Engine = fixture.engine;
  try {
    const { ctx } = engine.project("shop");
    fixturePr(engine);
    const workflow: Workflow = Workflow.parse({
      name: "with-ci", description: "Publish and check tests", start: "write",
      nodes: {
        write: { use: "write-spec" }, fix: { use: "fix-tests", reads: ["ci"] },
        commit: { use: "git-commit" }, push: { use: "git-push" }, pr: { use: "fixture-pr", reads: ["write"] }, ci: { use: "check-ci", reads: ["pr"] },
      },
      edges: [
        { from: "write", on: "done", to: "commit" }, { from: "commit", on: "success", to: "push" },
        { from: "push", on: "success", to: "pr" }, { from: "pr", on: "success", to: "ci" },
        { from: "ci", on: "failure", to: "fix" }, { from: "fix", on: "done", to: "commit" },
      ],
      ends: [
        { from: "commit", on: "failure", result: "failed" },
        { from: "push", on: "failure", result: "failed" },
        { from: "pr", on: "failure", result: "failed" },
        { from: "ci", on: "success", result: "succeeded" },
        { from: "ci", on: "timeout", result: "not_delivered" },
      ],
    });
    engine.catalog.saveWorkflow(workflow);
    engine.catalog.saveNode(Node.parse({
      name: "fix-tests", description: "Make a new commit with the CI report", kind: "command",
      script: "jq -ej '.log' > ci-log.txt && echo fixed >> hello.txt", inputs: ["log"],
      filesAccess: "write", outcomes: ["done"], outcomeRules: [{ exitCode: 0, outcome: "done" }], timeoutSec: 10,
    }));
    ctx.db.definition.write({ ...ctx.project, workflows: ["with-ci"] });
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
      const current = executor.job(job);
      return current.waiting_reason === "node_wait" && next && next !== first ? next : undefined;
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

it("routes unfinished CI to the timeout outcome at the node deadline", async () => {
  const { engine } = await forgeProject();
  try {
    const { ctx, executor } = engine.project("shop");
    fixturePr(engine);
    engine.catalog.saveNode(Node.parse({ ...engine.catalog.node("check-ci"), wait: { intervalSec: 30, timeoutSec: 15 } }));
    const workflow: Workflow = Workflow.parse({
      name: "with-timeout", description: "Publish and wait for CI", start: "write",
      nodes: {
        write: { use: "write-spec" }, commit: { use: "git-commit" }, push: { use: "git-push" },
        pr: { use: "fixture-pr", reads: ["write"] }, ci: { use: "check-ci", reads: ["pr"] },
      },
      edges: [
        { from: "write", on: "done", to: "commit" }, { from: "commit", on: "success", to: "push" },
        { from: "push", on: "success", to: "pr" }, { from: "pr", on: "success", to: "ci" },
      ],
      ends: [
        { from: "commit", on: "failure", result: "failed" },
        { from: "push", on: "failure", result: "failed" }, { from: "pr", on: "failure", result: "failed" },
        { from: "ci", on: "success", result: "succeeded" }, { from: "ci", on: "failure", result: "failed" },
        { from: "ci", on: "timeout", result: "not_delivered" },
      ],
    });
    engine.catalog.saveWorkflow(workflow);
    ctx.db.definition.write({ ...ctx.project, workflows: ["with-timeout"] });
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
