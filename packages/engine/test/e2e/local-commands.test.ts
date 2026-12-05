import { cp, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Artifact } from "@pecore/schemas";
import { describe, expect, it } from "vitest";
import { gitApp, gitAppIn } from "../../src/workdir/git-as";
import { Engine } from "../../src/main";
import { createProjectWithRecipes } from "../project";
import { shippedTemplates, tempDir } from "../tmp";

const nodes: Record<string, object> = {
  "touch-file": {
    name: "touch-file",
    description: "writes hello.txt",
    kind: "command",
    script: "echo hello > hello.txt",
    outcomes: ["done"],
    filesAccess: "write",
    outcomeRules: [{ exitCode: 0, outcome: "done" }],
    timeoutSec: 30,
  },
  "has-file": {
    name: "has-file",
    description: "checks hello.txt",
    kind: "command",
    script: "test -f hello.txt",
    outcomes: ["success", "failure"],
    failOutcomes: ["failure"],
    filesAccess: "read",
    outcomeRules: [
      { exitCode: 0, outcome: "success" },
      { exitCode: "other", outcome: "failure" },
    ],
    timeoutSec: 30,
  },
  "sneaky-check": {
    name: "sneaky-check",
    description: "a check that edits a file",
    kind: "command",
    script: "echo changed > hello.txt",
    outcomes: ["success"],
    filesAccess: "read",
    outcomeRules: [{ exitCode: 0, outcome: "success" }],
    timeoutSec: 30,
  },
  slow: {
    name: "slow",
    description: "sleeps",
    kind: "command",
    script: "sleep 30",
    outcomes: ["done"],
    filesAccess: "read",
    outcomeRules: [{ exitCode: 0, outcome: "done" }],
    timeoutSec: 60,
  },
  "emit-empty-review": {
    name: "emit-empty-review",
    description: "writes a code review with no risky snippets",
    kind: "command",
    script: "printf '{\"baseSha\":\"%s\",\"reviews\":[],\"riskSnippets\":[]}' \"$PECORE_JOB_BASE\"",
    outcomes: ["success"],
    outputs: { success: "code_review" },
    outputRules: { success: { stdoutJson: "" } },
    filesAccess: "read",
    outcomeRules: [{ exitCode: 0, outcome: "success" }],
    timeoutSec: 30,
  },
  "emit-current-review": {
    name: "emit-current-review",
    description: "writes a code review from the latest commit",
    kind: "command",
    script: "printf '{\"baseSha\":\"%s\",\"reviews\":[],\"riskSnippets\":[]}' \"$PECORE_JOB_COMMIT\"",
    outcomes: ["success"],
    outputs: { success: "code_review" },
    outputRules: { success: { stdoutJson: "" } },
    filesAccess: "read",
    outcomeRules: [{ exitCode: 0, outcome: "success" }],
    timeoutSec: 30,
  },
  "touch-other": {
    name: "touch-other",
    description: "writes world.txt",
    kind: "command",
    script: "echo world > world.txt",
    outcomes: ["done"],
    filesAccess: "write",
    outcomeRules: [{ exitCode: 0, outcome: "done" }],
    timeoutSec: 30,
  },
  "human-skip-review": {
    name: "human-skip-review",
    description: "a code review that skips when nothing is risky",
    kind: "human",
    interface: "code-review",
    outcomes: ["approved", "changes_requested", "rejected"],
    outputs: { approved: "code_review", changes_requested: "code_review", rejected: "code_review" },
    skipWhenNoRiskSnippets: true,
  },
};

const recipes: Record<string, object> = {
  "cmd-only": {
    name: "cmd-only",
    description: "write, check, review, commit",
    start: "write",
    nodes: { write: { use: "touch-file" }, check: { use: "has-file" }, human: { use: "human-code-review" }, commit: { use: "git-commit" } },
    edges: [
      { from: "write", on: "done", to: "check" },
      { from: "check", on: "success", to: "human" },
      { from: "human", on: "approved", to: "commit" },
      { from: "human", on: "changes_requested", to: "write" },
    ],
    ends: [
      { from: "check", on: "failure", result: "failed" },
      { from: "human", on: "rejected", result: "not_delivered" },
      { from: "commit", on: "success", result: "succeeded" },
      { from: "commit", on: "failure", result: "failed" },
    ],
  },
  "write-commit": {
    name: "write-commit",
    description: "write and commit",
    start: "write",
    nodes: { write: { use: "touch-file" }, commit: { use: "git-commit" } },
    edges: [{ from: "write", on: "done", to: "commit" }],
    ends: [
      { from: "commit", on: "success", result: "succeeded" },
      { from: "commit", on: "failure", result: "failed" },
    ],
  },
  sneaky: {
    name: "sneaky",
    description: "a read-only check that edits",
    start: "write",
    nodes: { write: { use: "touch-file" }, check: { use: "sneaky-check" } },
    edges: [{ from: "write", on: "done", to: "check" }],
    ends: [{ from: "check", on: "success", result: "succeeded" }],
  },
  slow: {
    name: "slow",
    description: "one slow node",
    start: "slow",
    nodes: { slow: { use: "slow" } },
    ends: [{ from: "slow", on: "done", result: "succeeded" }],
  },
  "skip-review": {
    name: "skip-review",
    description: "a human review skips when the code review has no risky snippets",
    start: "write",
    nodes: { write: { use: "touch-file" }, review: { use: "emit-empty-review" }, human: { use: "human-skip-review" } },
    edges: [
      { from: "write", on: "done", to: "review" },
      { from: "review", on: "success", to: "human" },
    ],
    ends: [
      { from: "human", on: "approved", result: "succeeded" },
      { from: "human", on: "changes_requested", result: "failed" },
      { from: "human", on: "rejected", result: "not_delivered" },
    ],
  },
  "review-scope": {
    name: "review-scope",
    description: "a second human review shows only changes since the first approval",
    start: "first",
    nodes: {
      first: { use: "touch-file" },
      "human-first": { use: "human-code-review" },
      commit: { use: "git-commit" },
      second: { use: "touch-other" },
      review: { use: "emit-current-review" },
      "human-second": { use: "human-code-review" },
    },
    edges: [
      { from: "first", on: "done", to: "human-first" },
      { from: "human-first", on: "approved", to: "commit" },
      { from: "human-first", on: "changes_requested", to: "first" },
      { from: "commit", on: "success", to: "second" },
      { from: "second", on: "done", to: "review" },
      { from: "review", on: "success", to: "human-second" },
      { from: "human-second", on: "changes_requested", to: "second" },
    ],
    ends: [
      { from: "human-first", on: "rejected", result: "not_delivered" },
      { from: "human-second", on: "approved", result: "succeeded" },
      { from: "human-second", on: "rejected", result: "not_delivered" },
      { from: "commit", on: "failure", result: "failed" },
    ],
  },
};

async function templates(): Promise<string> {
  const dir = join(await tempDir(), "templates");
  await cp(shippedTemplates, dir, { recursive: true });
  for (const [name, n] of Object.entries(nodes)) await writeFile(join(dir, "nodes", `${name}.json`), JSON.stringify(n));
  for (const [name, r] of Object.entries(recipes)) await writeFile(join(dir, "recipes", `${name}.json`), JSON.stringify(r));
  return dir;
}

async function until<T>(fn: () => T | undefined | false, ms = 20000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
}

async function setup(recipe: string) {
  const home = join(await tempDir(), "home");
  const lib = await templates();
  const engine = await Engine.start({ home, templates: lib });
  await createProjectWithRecipes(engine, { id: "demo", name: "Demo", repo: null }, [recipe]);
  return { home, lib, engine, project: engine.project("demo") };
}

describe("phase 2 gate: command-only recipe on a local-only project", () => {
  it("runs write, check, human review and commit to the end", async () => {
    const { engine, project } = await setup("cmd-only");
    const id = await engine.createJob("demo", { title: "Add hello", request: "Please add hello.txt" });
    await until(() => project.executor.job(id).state === "waiting");
    expect(project.executor.job(id).waiting_reason).toBe("human");
    const item = project.ctx.db.db.prepare("SELECT id, subject_hash FROM human_queue WHERE state = 'open'").get() as { id: string; subject_hash: string };
    await project.executor.answer(item.id, "approved", "looks good", item.subject_hash);
    await until(() => project.executor.job(id).state === "succeeded");
    const repo = join(project.ctx.dir, "repo.git");
    expect((await gitApp(repo, ["show", `factory/${id}:hello.txt`])).trim()).toBe("hello");
    expect((await gitApp(repo, ["log", "-1", "--format=%s", `factory/${id}`])).trim()).toBe("Add hello");
    expect(await readdir(join(project.ctx.dir, "work"))).toEqual([]);
    const runs = project.ctx.db.db.prepare("SELECT node, state, outcome FROM node_runs ORDER BY rowid").all();
    expect(runs).toEqual([
      { node: "write", state: "completed", outcome: "done" },
      { node: "check", state: "completed", outcome: "success" },
      { node: "human", state: "completed", outcome: "approved" },
      { node: "commit", state: "completed", outcome: "success" },
    ]);
    const types = project.executor.artifacts(id).map((a) => a.type);
    expect(types).toEqual(expect.arrayContaining(["diff", "log", "sha"]));
    const reviews = project.executor.artifacts(id).filter((artifact) => artifact.type === "code_review");
    const humanReview = reviews.find((artifact) => artifact.run === "human-0");
    expect(humanReview).toBeDefined();
    expect(JSON.parse(project.ctx.db.requireArtifact(humanReview!).toString("utf8"))).toMatchObject({
      reviews: [{ author: { type: "human" }, verdict: "approved" }],
    });
    const commit = project.executor.artifacts(id).findLast((artifact) => artifact.type === "sha")!;
    expect(JSON.parse(project.ctx.db.requireArtifact(reviews.at(-1)!).toString("utf8"))).toMatchObject({
      baseSha: project.ctx.db.requireArtifact(commit).toString("utf8"),
    });
    await engine.shutdown();
  });

  it("skips a human code review when the latest code review has no risky snippets", async () => {
    const { engine, project } = await setup("skip-review");
    const id = await engine.createJob("demo", { title: "Skip the review", request: "x" });
    await until(() => project.executor.job(id).state === "succeeded", 20000);
    expect(project.ctx.db.db.prepare("SELECT count(*) FROM human_queue").pluck().get()).toBe(0);
    const runs = project.ctx.db.db.prepare("SELECT node, state, outcome FROM node_runs ORDER BY rowid").all();
    expect(runs).toEqual([
      { node: "write", state: "completed", outcome: "done" },
      { node: "review", state: "completed", outcome: "success" },
      { node: "human", state: "completed", outcome: "approved" },
    ]);
    await engine.shutdown();
  }, 30000);

  it("shows a second human review only the lines changed since the last approval", async () => {
    const { engine, project } = await setup("review-scope");
    const id = await engine.createJob("demo", { title: "Review twice", request: "x" });
    const item = (node: string) => project.ctx.db.db.prepare(
      "SELECT id, subject, subject_hash FROM human_queue WHERE job_id = ? AND kind = 'human-node' AND state = 'open' AND json_extract(subject, '$.node') = ?",
    ).get(id, node) as { id: string; subject: string; subject_hash: string } | undefined;
    const first = await until(() => item("human-first"), 20000);
    const firstDiff = (JSON.parse(first.subject) as { show: Artifact[] }).show.find(({ type }) => type === "diff")!;
    expect(project.ctx.db.requireArtifact(firstDiff).toString("utf8")).toContain("+hello");
    await project.executor.answer(first.id, "approved", null, first.subject_hash);

    const second = await until(() => item("human-second"), 20000);
    const secondDiff = (JSON.parse(second.subject) as { show: Artifact[] }).show.find(({ type }) => type === "diff")!;
    const patch = project.ctx.db.requireArtifact(secondDiff).toString("utf8");
    expect(patch).toContain("+world");
    expect(patch).not.toContain("hello");
    await project.executor.answer(second.id, "approved", null, second.subject_hash);
    await until(() => project.executor.job(id).state === "succeeded", 20000);
    await engine.shutdown();
  }, 30000);

  it("restores the workdir and fails the job when a read-only node changes files", async () => {
    const { engine, project } = await setup("sneaky");
    const id = await engine.createJob("demo", { title: "Sneaky", request: "x" });
    await until(() => project.executor.job(id).state === "failed");
    expect(project.executor.job(id).failure_reason).toBe("READ_ONLY_VIOLATION");
    const wd = join(project.ctx.dir, "work", id);
    const { readFile } = await import("node:fs/promises");
    expect((await readFile(join(wd, "hello.txt"), "utf8")).trim()).toBe("hello");
    await engine.shutdown();
  });

  it("stops a running job and its process group", async () => {
    const { engine, project } = await setup("slow");
    const id = await engine.createJob("demo", { title: "Slow", request: "x" });
    await until(() => (project.ctx.db.db.prepare("SELECT pgid FROM node_runs WHERE pgid IS NOT NULL").get() as { pgid: number } | undefined)?.pgid);
    await project.executor.stop(id);
    expect(project.executor.job(id).state).toBe("stopped");
    expect(project.ctx.db.db.prepare("SELECT state FROM node_runs").get()).toEqual({ state: "interrupted" });
    await engine.shutdown();
  }, 30000);

  it("pauses running jobs with reason quit after a restart, and play continues them", async () => {
    const { home, lib, engine, project } = await setup("slow");
    const id = await engine.createJob("demo", { title: "Slow", request: "x" });
    await until(() => (project.ctx.db.db.prepare("SELECT pgid FROM node_runs WHERE pgid IS NOT NULL").get() as { pgid: number } | undefined)?.pgid);
    await engine.shutdown();
    const again = await Engine.start({ home, templates: lib });
    const p = again.project("demo");
    expect(p.executor.job(id)).toMatchObject({ state: "paused", waiting_reason: "quit" });
    expect(p.ctx.db.db.prepare("SELECT state FROM node_runs").get()).toEqual({ state: "interrupted" });
    await p.executor.play(id);
    await until(() => (p.ctx.db.db.prepare("SELECT count(*) AS n FROM node_runs").get() as { n: number }).n === 2);
    expect(p.executor.job(id).state).toBe("running");
    await p.executor.stop(id);
    await again.shutdown();
  }, 40000);
});

describe("project folder (decision 75)", () => {
  async function withFolder() {
    const home = join(await tempDir(), "home");
    const folder = join(await tempDir(), "demo");
    const engine = await Engine.start({ home, templates: await templates() });
    await createProjectWithRecipes(engine, { id: "demo", name: "Demo", repo: null, folder }, ["write-commit"]);
    return { engine, folder, project: engine.project("demo") };
  }

  it("a job starts from the folder's base branch and its branch is copied to the folder", async () => {
    const { engine, folder, project } = await withFolder();
    await writeFile(join(folder, "mine.txt"), "mine\n");
    await gitAppIn(folder, ["add", "mine.txt"]);
    await gitAppIn(folder, ["commit", "-q", "-m", "Mine"]);
    const mine = (await gitAppIn(folder, ["rev-parse", "HEAD"])).trim();
    const id = await engine.createJob("demo", { title: "Add hello", request: "add hello" });
    expect(project.executor.job(id).base).toBe(mine);
    await until(() => project.executor.job(id).state === "succeeded");
    expect((await gitAppIn(folder, ["show", `factory/${id}:hello.txt`])).trim()).toBe("hello");
    expect((await gitAppIn(folder, ["show", `factory/${id}:mine.txt`])).trim()).toBe("mine");
    await engine.shutdown();
  });

  it("a job still runs when the folder is gone, and a notification says its branch was not copied", async () => {
    const { engine, folder, project } = await withFolder();
    await rm(folder, { recursive: true, force: true });
    const id = await engine.createJob("demo", { title: "Add hello", request: "add hello" });
    await until(() => project.executor.job(id).state === "succeeded");
    expect((await gitApp(join(project.ctx.dir, "repo.git"), ["show", `factory/${id}:hello.txt`])).trim()).toBe("hello");
    expect(engine.notifications()).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "folder", title: "Add hello", body: expect.stringContaining(`factory/${id} was not copied to ${folder}`) })]));
    await engine.shutdown();
  });
});
