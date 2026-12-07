import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { Workflow } from "@pecore/schemas";
import type { CodeReviewArtifact, PullRequestState } from "@pecore/schemas";
import { setTestConfiguration } from "../../test/configuration";
import { forgeProject, until } from "../../test/forge-project";
import { Engine } from "../main";
import { gitApp } from "../workdir/git-as";
import { jobCommit } from "./stacked";

async function useWorkflow(f: Awaited<ReturnType<typeof forgeProject>>, workflow: unknown) {
  f.engine.catalog.saveWorkflow(Workflow.parse(workflow));
  const p = f.engine.project("shop");
  p.ctx.db.definition.write({ ...p.ctx.project, workflows: [(workflow as { name: string }).name] });
  await f.engine.reloadProject("shop");
  return f.engine.project("shop");
}

async function delivered() {
  const fixture = await forgeProject();
  const { forge, engine } = fixture;
  const p = engine.project("shop");
  const id: string = await engine.createJob("shop", { title: "Add hello", request: "x", ticketId: "7" });
  await until(() => p.executor.job(id).state === "succeeded");
  const pr = (await forge.state()).prs[0]!;
  const setPr = async (patch: Partial<typeof pr>): Promise<void> => {
    const s = await forge.state();
    await forge.set({ prs: s.prs.map((item) => item.url === pr.url ? { ...item, ...patch } : item) });
  };
  const restarted = () => p.ctx.db.events(id).filter((e) => e.type === "job.restarted");
  return { ...fixture, p, id, pr, setPr, restarted };
}

it("a change request restarts from Start with the request as feedback, once, also after a restart", async () => {
  const f = await delivered();
  try {
    await f.setPr({ reviewDecision: "CHANGES_REQUESTED", comments: [{ id: "1", author: "ada", body: "Use the schema.", createdAt: "2026-12-06T00:00:00Z" }] });
    await f.p.executor.checkPullRequests();
    await until(() => f.restarted().length === 1);
    expect(f.restarted()[0]).toMatchObject({ payload: { reason: "changes_requested", feedback: expect.stringContaining("ada: Use the schema.") } });
    expect(f.p.ctx.db.db.prepare("SELECT node FROM node_runs WHERE job_id = ? AND restart = 1 ORDER BY rowid").pluck().all(f.id)[0]).toBe("write");
    await until(() => f.p.executor.job(f.id).state === "succeeded");
    expect(f.p.executor.job(f.id).restart_count).toBe(1);
    await f.engine.shutdown();

    const again = await Engine.start({ home: f.home, templates: f.templates, agents: f.agents, checkLogins: false });
    try {
      const q = again.project("shop");
      await q.executor.checkPullRequests();
      expect(q.ctx.db.events(f.id).filter((e) => e.type === "job.restarted")).toHaveLength(1);
      expect(q.executor.job(f.id)).toMatchObject({ state: "succeeded", restart_count: 1 });
    } finally {
      await again.shutdown();
    }
  } finally {
    await f.engine.shutdown().catch(() => undefined);
  }
}, 60_000);

it("a conflict restarts from Start, updates the branch by the project setting and carries the conflict as feedback", async () => {
  const f = await delivered();
  try {
    const before: string = f.forge.remoteHead("acme/shop", `factory/${f.id}`)!;
    f.forge.advance("acme/shop", "main", "later.txt");
    const target: string = f.forge.remoteHead("acme/shop", "main")!;
    await f.setPr({ mergeable: "CONFLICTING" });
    await f.p.executor.checkPullRequests();
    await until(() => f.restarted().length === 1);
    expect(f.restarted()[0]).toMatchObject({ payload: { reason: "conflict", feedback: expect.stringContaining("conflicts with main") } });
    await until(() => f.p.executor.job(f.id).state === "succeeded");
    const after: string = f.forge.remoteHead("acme/shop", `factory/${f.id}`)!;
    expect(after).not.toBe(before);
    expect(await gitApp(f.forge.remote("acme/shop"), ["show", `${after}:later.txt`])).toContain("later");
    expect(jobCommit(f.p.ctx.db, f.p.ctx.db.events(f.id))).toBe(after);
    expect(f.p.executor.job(f.id).base).toBe(target);
    const diff = f.p.executor.artifacts(f.id).findLast(({ type }) => type === "diff")!;
    const patch: string = f.p.ctx.db.requireArtifact(diff).toString("utf8");
    expect(patch).toContain("hello.txt");
    expect(patch).not.toContain("later.txt");
  } finally {
    await f.engine.shutdown();
  }
}, 60_000);

it("updates the branch by merge when the project chooses merge", async () => {
  const f = await delivered();
  try {
    f.p.ctx.db.definition.write({ ...f.p.ctx.project, repositories: f.p.ctx.project.repositories.map((repository) => ({ ...repository, updateBranches: "merge" })) });
    await f.engine.reloadProject("shop");
    const q = f.engine.project("shop");
    f.forge.advance("acme/shop", "main", "merged.txt");
    await f.setPr({ mergeable: "CONFLICTING" });
    await q.executor.checkPullRequests();
    await until(() => q.ctx.db.events(f.id).filter((e) => e.type === "job.restarted").length === 1);
    await until(() => q.executor.job(f.id).state === "succeeded");
    const head: string = f.forge.remoteHead("acme/shop", `factory/${f.id}`)!;
    expect((await gitApp(f.forge.remote("acme/shop"), ["rev-list", "--parents", "-n", "1", head])).trim().split(" ")).toHaveLength(3);
    expect(await gitApp(f.forge.remote("acme/shop"), ["show", `${head}:merged.txt`])).toContain("merged");
  } finally {
    await f.engine.shutdown();
  }
}, 60_000);

it("a merged or closed pull request completes the job without an agent", async () => {
  const f = await delivered();
  try {
    const runs = f.p.ctx.db.db.prepare("SELECT count(*) FROM node_runs WHERE job_id = ?").pluck().get(f.id) as number;
    await f.forge.merge(f.pr.url);
    await f.p.executor.checkPullRequests();
    expect(f.p.executor.job(f.id)).toMatchObject({ state: "succeeded", merged_at: expect.any(Number) });
    expect(f.p.ctx.db.db.prepare("SELECT count(*) FROM node_runs WHERE job_id = ?").pluck().get(f.id)).toBe(runs);
    expect(f.restarted()).toHaveLength(0);

    const g = await delivered();
    try {
      await g.setPr({ state: "CLOSED" });
      await g.p.executor.checkPullRequests();
      expect(g.p.executor.job(g.id)).toMatchObject({ state: "succeeded", merged_at: null });
      expect(g.restarted()).toHaveLength(0);
    } finally {
      await g.engine.shutdown();
    }
  } finally {
    await f.engine.shutdown();
  }
}, 90_000);


it("completes once when the pull request is closed on every check", async () => {
  const f = await delivered();
  try {
    await f.setPr({ state: "CLOSED" });
    await f.p.executor.checkPullRequests();
    await f.p.executor.checkPullRequests();
    expect(f.p.executor.job(f.id)).toMatchObject({ state: "succeeded", merged_at: null });
    expect(f.p.ctx.db.events(f.id).filter((e) => e.type === "job.completion_requested")).toHaveLength(0);
    expect(f.p.ctx.db.events(f.id).filter((e) => e.type === "job.state_changed" && e.payload.state === "succeeded")).toHaveLength(1);
    expect(f.p.ctx.db.events(f.id).filter((e) => e.type === "job.pull_request_state" && e.payload.state === "closed")).toHaveLength(1);
  } finally {
    await f.engine.shutdown();
  }
}, 60_000);

it("completes a running job when its pull request is merged", async () => {
  const f = await delivered();
  try {
    await f.setPr({ title: "Changed title", reviewDecision: "CHANGES_REQUESTED" });
    await f.p.executor.checkPullRequests();
    await until(() => f.p.ctx.db.events(f.id).some((e) => e.type === "effect.requested" && e.payload.node === "delivery"));
    await f.forge.merge(f.pr.url);
    await f.p.executor.checkPullRequests();
    await until(() => f.p.executor.job(f.id).state === "succeeded");
    expect(f.p.ctx.db.events(f.id).filter((e) => e.type === "job.completion_requested")).toHaveLength(1);
    expect(f.p.ctx.db.db.prepare("SELECT count(*) FROM node_runs WHERE job_id = ? AND state IN ('running', 'waiting', 'pending')").pluck().get(f.id)).toBe(0);
  } finally {
    await f.engine.shutdown();
  }
}, 60_000);

it("reserves the jobs waiting for merge slots atomically", async () => {
  const f = await delivered();
  try {
    await f.setPr({ state: "CLOSED" });
    await f.p.executor.checkPullRequests();
    await setTestConfiguration(f.home, "settings", { jobsWaitingForMerge: 1 });
    await f.engine.reloadGlobal();
    expect(f.engine.reserveMergeSlot("first")).toBe(true);
    expect(f.engine.reserveMergeSlot("second")).toBe(false);
    f.engine.releaseMergeSlot("first");
    expect(f.engine.reserveMergeSlot("second")).toBe(true);
    f.engine.releaseMergeSlot("second");
  } finally {
    await f.engine.shutdown();
  }
}, 60_000);

it("does not retarget a normal pull request from the follow check", async () => {
  const f = await delivered();
  try {
    await f.setPr({ base: "release" });
    await f.p.executor.checkPullRequests();
    const states = f.p.ctx.db.events(f.id).filter((e) => e.type === "job.pull_request_state");
    expect(states.at(-1)).toMatchObject({ payload: { base: "release" } });
    expect(f.p.executor.job(f.id).target).toBe("main");
    expect(f.p.ctx.db.events(f.id).filter((e) => e.type === "effect.requested" && e.payload.node === "delivery-retarget")).toHaveLength(0);
  } finally {
    await f.engine.shutdown();
  }
}, 60_000);

it("delivers each job to its own repository in one project", async () => {
  const fixture = await forgeProject({ severalRepositories: true });
  try {
    const project = fixture.engine.project("shop");
    await expect(fixture.engine.createJob("shop", { title: "Missing repository", request: "Add hello" }))
      .rejects.toThrow("Choose a repository for this job.");
    const shop: string = await fixture.engine.createJob("shop", { title: "Update storefront", request: "Add hello", repositoryId: "shop" });
    const admin: string = await fixture.engine.createJob("shop", { title: "Update admin", request: "Add hello", repositoryId: "admin" });
    await until(() => project.executor.job(shop).state === "succeeded" && project.executor.job(admin).state === "succeeded");
    expect(project.executor.job(shop).repository_id).toBe("shop");
    expect(project.executor.job(admin).repository_id).toBe("admin");
    expect((await fixture.forge.state()).prs.map(({ repo, head }) => ({ repo, head }))).toEqual(expect.arrayContaining([
      { repo: "acme/shop", head: `factory/${shop}` },
      { repo: "acme/shop-admin", head: `factory/${admin}` },
    ]));
    expect((await fixture.forge.state()).prs).toHaveLength(2);
  } finally {
    await fixture.engine.shutdown();
  }
}, 60_000);

it("refuses a stacked job in another repository than its parent", async () => {
  const fixture = await forgeProject({ severalRepositories: true });
  try {
    const project = fixture.engine.project("shop");
    const parent: string = await fixture.engine.createJob("shop", { title: "Update storefront", request: "Add hello", repositoryId: "shop" });
    await until(() => project.executor.job(parent).state === "succeeded");
    await expect(fixture.engine.createJob("shop", { title: "Update admin", request: "Add hello", repositoryId: "admin", parentJobId: parent }))
      .rejects.toThrow("A stacked job must use its parent job’s repository.");
    const child: string = await fixture.engine.createJob("shop", { title: "More storefront", request: "Add hello", parentJobId: parent });
    expect(project.executor.job(child).repository_id).toBe("shop");
  } finally {
    await fixture.engine.shutdown();
  }
}, 60_000);

it("reports no merge for an archived job whose repository was removed", async () => {
  const fixture = await forgeProject({ severalRepositories: true });
  try {
    const project = fixture.engine.project("shop");
    const admin: string = await fixture.engine.createJob("shop", { title: "Update admin", request: "Add hello", repositoryId: "admin" });
    await until(() => project.executor.job(admin).state === "succeeded");
    await project.executor.archive(admin);
    project.ctx.db.definition.write({ ...project.ctx.project, repositories: project.ctx.project.repositories.filter(({ id }) => id !== "admin") });
    expect(await fixture.engine.reloadProject("shop")).toEqual([]);
    expect(await project.executor.checkMerge(admin)).toBe(false);
    await project.executor.checkPullRequests();
  } finally {
    await fixture.engine.shutdown();
  }
}, 60_000);

it("moves a child's pull request to the parent's target after the parent merges, and a conflict restarts it", async () => {
  const f = await forgeProject();
  try {
    const p = f.engine.project("shop");
    const parent: string = await f.engine.createJob("shop", { title: "Parent", request: "x" });
    await until(() => p.executor.job(parent).state === "succeeded");
    const child: string = await f.engine.createJob("shop", { title: "Child", request: "y", parentJobId: parent });
    await until(() => p.executor.job(child).state === "succeeded");
    expect(p.executor.job(child).target).toBe(`factory/${parent}`);
    const prs = (await f.forge.state()).prs;
    const parentPr = prs.find((pr) => pr.head === `factory/${parent}`)!;
    const childPr = prs.find((pr) => pr.head === `factory/${child}`)!;
    expect(childPr.base).toBe(`factory/${parent}`);

    await f.forge.merge(parentPr.url);
    await p.executor.checkPullRequests();
    expect(p.executor.job(child).target).toBe("main");
    expect((await f.forge.state()).prs.find((pr) => pr.url === childPr.url)?.base).toBe("main");

    const s = await f.forge.state();
    await f.forge.set({ prs: s.prs.map((pr) => pr.url === childPr.url ? { ...pr, mergeable: "CONFLICTING" } : pr) });
    await p.executor.checkPullRequests();
    expect(p.ctx.db.events(child).filter((e) => e.type === "job.restarted")).toHaveLength(1);
    expect(p.ctx.db.events(child).find((e) => e.type === "job.restarted")).toMatchObject({ payload: { reason: "conflict" } });
  } finally {
    await f.engine.shutdown();
  }
}, 90_000);

it("starts a child before its parent's delivery and opens its PR after the parent pushes the branch", async () => {
  const f = await forgeProject();
  try {
    const parentWorkflow: Workflow = Workflow.parse({
      name: "early-parent", description: "Write, commit, wait for a person, then deliver", start: "write",
      nodes: {
        write: { use: "write-spec" }, commit: { use: "git-commit", unblockChildJobs: true },
        decide: { use: "human-decision" }, delivery: { use: "delivery", reads: ["write"] },
      },
      edges: [
        { from: "write", on: "done", to: "commit" },
        { from: "commit", on: "success", to: "decide" },
        { from: "decide", on: "yes", to: "delivery" },
        { from: "delivery", on: "needs_rework", to: "write" },
      ],
      ends: [
        { from: "commit", on: "failure", result: "failed" },
        { from: "decide", on: "no", result: "not_delivered" },
        { from: "delivery", on: "success", result: "succeeded" },
      ],
    });
    const childWorkflow: Workflow = Workflow.parse({
      name: "early-child", description: "Write, commit and deliver", start: "write",
      nodes: { write: { use: "write-spec" }, commit: { use: "git-commit", unblockChildJobs: true }, delivery: { use: "delivery", reads: ["write"] } },
      edges: [
        { from: "write", on: "done", to: "commit" },
        { from: "commit", on: "success", to: "delivery" },
        { from: "delivery", on: "needs_rework", to: "write" },
      ],
      ends: [
        { from: "commit", on: "failure", result: "failed" },
        { from: "delivery", on: "success", result: "succeeded" },
      ],
    });
    f.engine.catalog.saveWorkflow(parentWorkflow);
    f.engine.catalog.saveWorkflow(childWorkflow);
    const first = f.engine.project("shop");
    first.ctx.db.definition.write({ ...first.ctx.project, workflows: ["early-parent", "early-child"] });
    await f.engine.reloadProject("shop");
    const p = f.engine.project("shop");

    const parent: string = await f.engine.createJob("shop", { title: "Parent", request: "x", workflow: "early-parent" });
    const item = await until(() => p.ctx.db.db.prepare("SELECT id, subject_hash FROM human_queue WHERE job_id = ? AND state = 'open'").get(parent) as { id: string; subject_hash: string } | undefined);
    const commit = jobCommit(p.ctx.db, p.ctx.db.events(parent))!;
    expect(commit).toMatch(/^[0-9a-f]{40}$/);
    expect(f.forge.remoteHead("acme/shop", `factory/${parent}`)).toBeNull();

    const child: string = await f.engine.createJob("shop", { title: "Child", request: "y", workflow: "early-child", parentJobId: parent });
    await until(() => p.executor.job(child).waiting_reason === "network");
    expect(p.executor.job(child)).toMatchObject({ state: "waiting", base: commit });
    expect(f.forge.remoteHead("acme/shop", `factory/${parent}`)).toBeNull();

    await p.executor.answer(item.id, "yes", null, item.subject_hash);
    await until(() => p.executor.job(parent).state === "succeeded", 60_000);
    expect(f.forge.remoteHead("acme/shop", `factory/${parent}`)).not.toBeNull();
    await p.executor.release(child, ["network"]);
    await until(() => p.executor.job(child).state === "succeeded", 60_000);

    const prs = (await f.forge.state()).prs;
    expect(prs.find((pr) => pr.head === `factory/${child}`)?.base).toBe(`factory/${parent}`);
  } finally {
    await f.engine.shutdown();
  }
}, 120_000);

it("a branch behind the target or a new comment alone starts nothing, and two changes produce one restart", async () => {
  const f = await delivered();
  try {
    f.forge.advance("acme/shop", "main", "behind.txt");
    await f.setPr({ mergeable: "MERGEABLE", comments: [{ id: "1", author: "ada", body: "Nice.", createdAt: "2026-12-06T00:00:00Z" }] });
    await f.p.executor.checkPullRequests();
    expect(f.restarted()).toHaveLength(0);
    expect(f.p.executor.job(f.id).state).toBe("succeeded");

    await f.setPr({ reviewDecision: "CHANGES_REQUESTED", mergeable: "CONFLICTING" });
    await f.p.executor.checkPullRequests();
    await until(() => f.restarted().length === 1);
    expect(f.restarted()).toHaveLength(1);
    expect(f.restarted()[0]).toMatchObject({ payload: { reason: "conflict" } });
  } finally {
    await f.engine.shutdown();
  }
}, 60_000);

it("waits before opening a pull request when the jobs waiting for merge limit is reached", async () => {
  const f = await delivered();
  try {
    await setTestConfiguration(f.home, "settings", { jobsWaitingForMerge: 1 });
    await f.engine.reloadGlobal();
    const second: string = await f.engine.createJob("shop", { title: "Add another hello", request: "y" });
    await until(() => f.p.ctx.db.db.prepare("SELECT 1 FROM node_runs WHERE job_id = ? AND node = 'delivery' AND state = 'waiting'").get(second));
    expect((await f.forge.state()).prs).toHaveLength(1);
    expect(f.p.executor.job(second).waiting_reason).toBe("node_wait");

    await f.forge.merge(f.pr.url);
    await f.p.executor.checkPullRequests();
    f.p.ctx.db.db.prepare("UPDATE node_runs SET reset_at = ? WHERE job_id = ? AND state = 'waiting'").run(Date.now() - 1, second);
    await f.p.executor.checkNodeWaits();
    await until(() => f.p.executor.job(second).state === "succeeded");
    expect((await f.forge.state()).prs).toHaveLength(2);
  } finally {
    await f.engine.shutdown();
  }
}, 90_000);


it("keeps a change request found while running when the workflow ends failed", async () => {
  const f = await forgeProject({
    nodes: {
      "slow-fail": {
        name: "slow-fail", description: "waits, then fails", kind: "command",
        script: "exit 1", outcomes: ["failure"], failOutcomes: ["failure"], filesAccess: "none",
        outcomeRules: [{ exitCode: "other", outcome: "failure" }], timeoutSec: 30,
      },
    },
  });
  try {
    const p = await useWorkflow(f, {
      name: "deliver-fail", description: "Deliver, then fail", start: "write",
      nodes: { write: { use: "write-spec" }, commit: { use: "git-commit" }, delivery: { use: "delivery", reads: ["write"] }, decide: { use: "human-decision" }, slow: { use: "slow-fail" } },
      edges: [
        { from: "write", on: "done", to: "commit" },
        { from: "commit", on: "success", to: "delivery" },
        { from: "delivery", on: "success", to: "decide" },
        { from: "decide", on: "yes", to: "slow" },
      ],
      ends: [
        { from: "commit", on: "failure", result: "failed" },
        { from: "delivery", on: "needs_rework", result: "not_delivered" },
        { from: "decide", on: "no", result: "not_delivered" },
        { from: "slow", on: "failure", result: "failed" },
      ],
    });
    const id: string = await f.engine.createJob("shop", { title: "Fail after delivery", request: "x" });
    const item = await until(() => p.ctx.db.db.prepare("SELECT id, subject_hash FROM human_queue WHERE job_id = ? AND state = 'open'").get(id) as { id: string; subject_hash: string } | undefined, 60_000);
    const pr = (await f.forge.state()).prs[0]!;
    await f.forge.set({ prs: (await f.forge.state()).prs.map((entry) => entry.url === pr.url ? { ...entry, reviewDecision: "CHANGES_REQUESTED" } : entry) });
    await p.executor.checkPullRequests();
    expect(p.executor.job(id)).toMatchObject({ state: "waiting", restart_pending: 1 });
    await p.executor.answer(item.id, "yes", null, item.subject_hash);
    await until(() => p.executor.job(id).state === "failed", 30_000);
    expect(p.executor.job(id).restart_pending).toBe(1);
    await p.executor.resume(id);
    expect(p.ctx.db.events(id).filter((e) => e.type === "job.restarted")).toHaveLength(1);
    expect(p.executor.job(id).state).toBe("running");
    await p.executor.stop(id);
  } finally {
    await f.engine.shutdown();
  }
}, 90_000);

it("retries a child base change after a transient fetch failure", async () => {
  const f = await forgeProject();
  const remote = f.forge.remote("acme/shop");
  const main = f.forge.remoteHead("acme/shop", "main")!;
  try {
    const p = f.engine.project("shop");
    const parent: string = await f.engine.createJob("shop", { title: "Parent", request: "x" });
    await until(() => p.executor.job(parent).state === "succeeded");
    const child: string = await f.engine.createJob("shop", { title: "Child", request: "y", parentJobId: parent });
    await until(() => p.executor.job(child).state === "succeeded");
    const parentPr = (await f.forge.state()).prs.find((item) => item.head === `factory/${parent}`)!;
    execFileSync("git", ["--git-dir", remote, "update-ref", "-d", "refs/heads/main"]);
    await f.forge.merge(parentPr.url);
    await p.executor.checkPullRequests();
    await until(() => p.executor.job(parent).state === "succeeded", 60_000);
    expect(p.executor.job(child).target).toBe("main");
    expect(p.executor.job(child).base).not.toBe(main);
    expect(p.ctx.db.events(child).some((e) => e.type === "job.base_change_requested")).toBe(true);
    execFileSync("git", ["--git-dir", remote, "update-ref", "refs/heads/main", main]);
    await p.executor.kick();
    await until(() => p.executor.job(child).base === main, 30_000);
  } finally {
    execFileSync("git", ["--git-dir", remote, "update-ref", "refs/heads/main", main]);
    await f.engine.shutdown();
  }
}, 120_000);

it("records the pushed commit and the pull request when delivery times out", async () => {
  const f = await forgeProject({ deliveryTimeoutSec: 1 });
  try {
    await f.forge.set({ hang: "pr checks" });
    const p = await useWorkflow(f, {
      name: "deliver-timeout", description: "Deliver and stop on timeout", start: "write",
      nodes: { write: { use: "write-spec" }, commit: { use: "git-commit" }, delivery: { use: "delivery", reads: ["write"] } },
      edges: [{ from: "write", on: "done", to: "commit" }, { from: "commit", on: "success", to: "delivery" }],
      ends: [
        { from: "commit", on: "failure", result: "failed" },
        { from: "delivery", on: "success", result: "succeeded" },
        { from: "delivery", on: "needs_rework", result: "not_delivered" },
      ],
    });
    const id: string = await f.engine.createJob("shop", { title: "Timeout", request: "x" });
    await until(() => p.executor.job(id).state === "not_delivered", 60_000);
    const job = p.executor.job(id);
    expect(job.pull_request_url).not.toBeNull();
    expect(p.executor.artifacts(id).some(({ type }) => type === "pull_request")).toBe(true);
    expect(jobCommit(p.ctx.db, p.ctx.db.events(id))).toBe(f.forge.remoteHead("acme/shop", `factory/${id}`));
    const feedback = p.executor.artifacts(id).filter(({ type }) => type === "feedback").at(-1)!;
    expect(p.ctx.db.requireArtifact(feedback).toString("utf8")).toContain("timeout");
    const state = await f.forge.state();
    const pr = state.prs[0]!;
    await f.forge.set({ prs: state.prs.map((item) => item.url === pr.url ? { ...item, state: "CLOSED" } : item) });
    await p.executor.checkPullRequests();
    await setTestConfiguration(f.home, "settings", { jobsWaitingForMerge: 1 });
    await f.engine.reloadGlobal();
    expect(f.engine.reserveMergeSlot("next")).toBe(true);
    f.engine.releaseMergeSlot("next");
  } finally {
    await f.engine.shutdown();
  }
}, 90_000);

it("finds a pull request opened before its file was written when delivery times out", async () => {
  const f = await forgeProject({ deliveryTimeoutSec: 1 });
  try {
    await f.forge.set({ hang: "pr create" });
    const p = await useWorkflow(f, {
      name: "deliver-pr-timeout", description: "Deliver and time out during PR creation", start: "write",
      nodes: { write: { use: "write-spec" }, commit: { use: "git-commit" }, delivery: { use: "delivery", reads: ["write"] } },
      edges: [{ from: "write", on: "done", to: "commit" }, { from: "commit", on: "success", to: "delivery" }],
      ends: [
        { from: "commit", on: "failure", result: "failed" },
        { from: "delivery", on: "success", result: "succeeded" },
        { from: "delivery", on: "needs_rework", result: "not_delivered" },
      ],
    });
    const id: string = await f.engine.createJob("shop", { title: "PR timeout", request: "x" });
    await until(() => p.executor.job(id).state === "not_delivered", 60_000);
    const pr = (await f.forge.state()).prs[0]!;
    expect(p.executor.job(id).pull_request_url).toBe(pr.url);
    expect(p.executor.artifacts(id).some(({ type }) => type === "pull_request")).toBe(true);
    expect(jobCommit(p.ctx.db, p.ctx.db.events(id))).toBe(f.forge.remoteHead("acme/shop", `factory/${id}`));
  } finally {
    await f.engine.shutdown();
  }
}, 90_000);

it("does not record an unpushed commit when delivery times out during push", async () => {
  const f = await forgeProject({ deliveryTimeoutSec: 1 });
  try {
    await f.forge.set({ hangBefore: "push" });
    const p = await useWorkflow(f, {
      name: "deliver-push-timeout", description: "Deliver and time out before push", start: "write",
      nodes: { write: { use: "write-spec" }, commit: { use: "git-commit" }, delivery: { use: "delivery", reads: ["write"] } },
      edges: [{ from: "write", on: "done", to: "commit" }, { from: "commit", on: "success", to: "delivery" }],
      ends: [
        { from: "commit", on: "failure", result: "failed" },
        { from: "delivery", on: "success", result: "succeeded" },
        { from: "delivery", on: "needs_rework", result: "not_delivered" },
      ],
    });
    const id: string = await f.engine.createJob("shop", { title: "Push timeout", request: "x" });
    await until(() => p.executor.job(id).state === "not_delivered", 60_000);
    expect(f.forge.remoteHead("acme/shop", `factory/${id}`)).toBeNull();
    expect(p.executor.job(id).pull_request_url).toBeNull();
    expect(p.ctx.db.events(id).some((e) => e.type === "job.pull_request_state")).toBe(false);
    expect(p.executor.artifacts(id).some(({ type, name }) => type === "sha" && name === "delivered-sha.txt")).toBe(false);
  } finally {
    await f.engine.shutdown();
  }
}, 90_000);

it("records delivery artifacts when a pending delivery reaches its deadline", async () => {
  const f = await forgeProject({ deliveryTimeoutSec: 1 });
  try {
    await f.forge.set({ checks: { "*": [{ name: "tests", bucket: "pending", link: "https://github.com/acme/shop/actions/runs/1" }] } });
    const p = await useWorkflow(f, {
      name: "deliver-pending", description: "Deliver and wait for CI", start: "write",
      nodes: { write: { use: "write-spec" }, commit: { use: "git-commit" }, delivery: { use: "delivery", reads: ["write"] } },
      edges: [{ from: "write", on: "done", to: "commit" }, { from: "commit", on: "success", to: "delivery" }],
      ends: [
        { from: "commit", on: "failure", result: "failed" },
        { from: "delivery", on: "success", result: "succeeded" },
        { from: "delivery", on: "needs_rework", result: "not_delivered" },
      ],
    });
    const id: string = await f.engine.createJob("shop", { title: "Pending", request: "x" });
    await until(() => p.ctx.db.db.prepare("SELECT 1 FROM node_runs WHERE job_id = ? AND node = 'delivery' AND state = 'waiting'").get(id), 60_000);
    p.ctx.db.db.prepare("UPDATE node_runs SET reset_at = ?, wait_deadline_at = ? WHERE job_id = ? AND state = 'waiting'").run(Date.now() - 1, Date.now() - 1, id);
    await p.executor.checkNodeWaits();
    await until(() => p.executor.job(id).state === "not_delivered", 30_000);
    const job = p.executor.job(id);
    expect(job.pull_request_url).not.toBeNull();
    expect(p.executor.artifacts(id).some(({ type }) => type === "pull_request")).toBe(true);
    expect(jobCommit(p.ctx.db, p.ctx.db.events(id))).toBe(f.forge.remoteHead("acme/shop", `factory/${id}`));
  } finally {
    await f.engine.shutdown();
  }
}, 90_000);

it("does not restart a completed job after its pull request is merged", async () => {
  const f = await delivered();
  const held = f.p.ctx.held;
  try {
    f.p.ctx.held = () => true;
    await f.setPr({ reviewDecision: "CHANGES_REQUESTED" });
    await f.p.executor.checkPullRequests();
    expect(f.p.executor.job(f.id)).toMatchObject({ state: "succeeded", restart_pending: 1 });
    expect(f.restarted()).toHaveLength(0);
    await f.forge.merge(f.pr.url);
    await f.p.executor.checkPullRequests();
    expect(f.p.executor.job(f.id)).toMatchObject({ state: "succeeded", restart_pending: 0 });
    f.p.ctx.held = held;
    await f.p.executor.kick();
    expect(f.restarted()).toHaveLength(0);
  } finally {
    f.p.ctx.held = held;
    await f.engine.shutdown();
  }
}, 60_000);

it("waits for Resume to restart a stopped job after a change request", async () => {
  const f = await forgeProject();
  try {
    const p = await useWorkflow(f, {
      name: "deliver-review", description: "Deliver and wait for a human review", start: "write",
      nodes: { write: { use: "write-spec" }, commit: { use: "git-commit" }, delivery: { use: "delivery", reads: ["write"] }, review: { use: "human-code-review" } },
      edges: [
        { from: "write", on: "done", to: "commit" },
        { from: "commit", on: "success", to: "delivery" },
        { from: "delivery", on: "success", to: "review" },
      ],
      ends: [
        { from: "commit", on: "failure", result: "failed" },
        { from: "delivery", on: "needs_rework", result: "not_delivered" },
        { from: "review", on: "approved", result: "succeeded" },
        { from: "review", on: "changes_requested", result: "failed" },
        { from: "review", on: "rejected", result: "not_delivered" },
      ],
    });
    const id: string = await f.engine.createJob("shop", { title: "Review", request: "x" });
    await until(() => p.ctx.db.db.prepare("SELECT 1 FROM human_queue WHERE job_id = ? AND state = 'open'").get(id), 60_000);
    const pr = (await f.forge.state()).prs[0]!;
    await p.executor.stop(id);
    expect(p.executor.job(id).state).toBe("stopped");
    const state = await f.forge.state();
    await f.forge.set({ prs: state.prs.map((item) => item.url === pr.url ? { ...item, reviewDecision: "CHANGES_REQUESTED" } : item) });
    await p.executor.checkPullRequests();
    expect(p.executor.job(id)).toMatchObject({ state: "stopped", restart_pending: 1 });
    expect(p.ctx.db.events(id).filter((e) => e.type === "job.restarted")).toHaveLength(0);
    await p.executor.resume(id);
    expect(p.ctx.db.events(id).filter((e) => e.type === "job.restarted")).toHaveLength(1);
    await until(() => p.ctx.db.db.prepare("SELECT 1 FROM human_queue WHERE job_id = ? AND state = 'open'").get(id), 60_000);
    expect(p.executor.job(id).restart_count).toBe(1);
  } finally {
    await f.engine.shutdown();
  }
}, 90_000);

it("completes instead of resuming when the pull request merged while stopped", async () => {
  const f = await forgeProject();
  try {
    const p = await useWorkflow(f, {
      name: "deliver-review-merged", description: "Deliver and wait for a human review", start: "write",
      nodes: { write: { use: "write-spec" }, commit: { use: "git-commit" }, delivery: { use: "delivery", reads: ["write"] }, review: { use: "human-code-review" } },
      edges: [
        { from: "write", on: "done", to: "commit" },
        { from: "commit", on: "success", to: "delivery" },
        { from: "delivery", on: "success", to: "review" },
      ],
      ends: [
        { from: "commit", on: "failure", result: "failed" },
        { from: "delivery", on: "needs_rework", result: "not_delivered" },
        { from: "review", on: "approved", result: "succeeded" },
        { from: "review", on: "changes_requested", result: "failed" },
        { from: "review", on: "rejected", result: "not_delivered" },
      ],
    });
    const id: string = await f.engine.createJob("shop", { title: "Review merged", request: "x" });
    await until(() => p.ctx.db.db.prepare("SELECT 1 FROM human_queue WHERE job_id = ? AND state = 'open'").get(id), 60_000);
    const pr = (await f.forge.state()).prs[0]!;
    await p.executor.stop(id);
    const state = await f.forge.state();
    await f.forge.set({ prs: state.prs.map((item) => item.url === pr.url ? { ...item, reviewDecision: "CHANGES_REQUESTED" } : item) });
    await p.executor.checkPullRequests();
    expect(p.executor.job(id)).toMatchObject({ state: "stopped", restart_pending: 1 });
    await f.forge.merge(pr.url);
    await p.executor.resume(id);
    expect(p.executor.job(id).state).toBe("succeeded");
    expect(p.ctx.db.events(id).filter((e) => e.type === "job.restarted")).toHaveLength(0);
  } finally {
    await f.engine.shutdown();
  }
}, 90_000);

it("completes a merged job even when a child retarget fails, then retries it", async () => {
  const f = await forgeProject();
  const forgeFile = join(f.templates, "forges", "github.json");
  const original = await readFile(forgeFile, "utf8");
  try {
    const p = f.engine.project("shop");
    const parent: string = await f.engine.createJob("shop", { title: "Parent", request: "x" });
    await until(() => p.executor.job(parent).state === "succeeded");
    const child: string = await f.engine.createJob("shop", { title: "Child", request: "y", parentJobId: parent });
    await until(() => p.executor.job(child).state === "succeeded");
    const prs = (await f.forge.state()).prs;
    const parentPr = prs.find((item) => item.head === `factory/${parent}`)!;
    const childPr = prs.find((item) => item.head === `factory/${child}`)!;
    await writeFile(join(f.templates, "forges", "nodes", "fail-retarget.sh"), "exit 1\n");
    await writeFile(forgeFile, JSON.stringify({ ...JSON.parse(original), retarget: "fail-retarget.sh" }));
    await f.forge.merge(parentPr.url);
    await p.executor.checkPullRequests();
    await until(() => p.executor.job(parent).state === "succeeded", 60_000);
    expect(p.executor.job(parent).merged_at).not.toBeNull();
    expect(p.executor.job(child).target).toBe("main");
    expect(p.ctx.db.events(child).some((e) => e.type === "job.retarget_requested")).toBe(true);
    expect(p.ctx.db.events(child).some((e) => e.type === "job.retarget_done")).toBe(false);
    await writeFile(forgeFile, original);
    await p.executor.checkPullRequests();
    expect(p.ctx.db.events(child).some((e) => e.type === "job.retarget_done")).toBe(true);
    expect((await f.forge.state()).prs.find((item) => item.url === childPr.url)?.base).toBe("main");
  } finally {
    await writeFile(forgeFile, original);
    await f.engine.shutdown();
  }
}, 120_000);

it("keeps a child's target and records an unsupported retarget when the forge cannot retarget", async () => {
  const f = await forgeProject();
  const forgeFile = join(f.templates, "forges", "github.json");
  const original = await readFile(forgeFile, "utf8");
  try {
    const p = f.engine.project("shop");
    const parent: string = await f.engine.createJob("shop", { title: "Parent", request: "x" });
    await until(() => p.executor.job(parent).state === "succeeded");
    const child: string = await f.engine.createJob("shop", { title: "Child", request: "y", parentJobId: parent });
    await until(() => p.executor.job(child).state === "succeeded");
    const createPr = (await f.forge.state()).prs.find((item) => item.head === `factory/${child}`)!;
    const parentPr = (await f.forge.state()).prs.find((item) => item.head === `factory/${parent}`)!;
    await writeFile(forgeFile, JSON.stringify({ ...JSON.parse(original), retarget: null }));
    await f.forge.merge(parentPr.url);
    await p.executor.checkPullRequests();
    expect(p.ctx.db.events(child).some((event) => event.type === "job.retarget_unsupported")).toBe(true);
    expect(p.ctx.db.events(child).some((event) => event.type === "job.retarget_done")).toBe(false);
    expect(p.executor.job(child).target).toBe(`factory/${parent}`);
    expect((await f.forge.state()).prs.find((item) => item.url === createPr.url)?.base).toBe(`factory/${parent}`);
    expect((await f.engine.why(child)).reasons.some((reason) => reason.reason === "retarget_unsupported" && reason.text.includes("cannot retarget"))).toBe(true);
  } finally {
    await writeFile(forgeFile, original);
    await f.engine.shutdown();
  }
}, 120_000);

it("releases a merge slot when a job is stopped or deleted", async () => {
  const f = await delivered();
  try {
    const state = await f.forge.state();
    await f.setPr({ state: "CLOSED" });
    await f.p.executor.checkPullRequests();
    await setTestConfiguration(f.home, "settings", { jobsWaitingForMerge: 1 });
    await f.engine.reloadGlobal();
    expect(f.engine.reserveMergeSlot(f.id)).toBe(true);
    await f.p.executor.stop(f.id);
    expect(f.engine.reserveMergeSlot("next")).toBe(true);
    f.engine.releaseMergeSlot("next");
    expect(f.engine.reserveMergeSlot(f.id)).toBe(true);
    await f.p.executor.remove(f.id);
    expect(f.engine.reserveMergeSlot("next")).toBe(true);
    f.engine.releaseMergeSlot("next");
    expect(state.prs).toHaveLength(1);
  } finally {
    await f.engine.shutdown();
  }
}, 90_000);

it("gives needs_rework with the CI failure as feedback", async () => {
  const f = await forgeProject();
  try {
    await f.forge.set({ checks: { "*": [{ name: "tests", bucket: "fail", link: "https://github.com/acme/shop/actions/runs/1", description: "unit tests failed" }] } });
    const p = f.engine.project("shop");
    f.engine.catalog.saveWorkflow(Workflow.parse({
      name: "deliver-ci", description: "Deliver and stop on CI failure", start: "write",
      nodes: { write: { use: "write-spec" }, commit: { use: "git-commit" }, delivery: { use: "delivery", reads: ["write"] } },
      edges: [{ from: "write", on: "done", to: "commit" }, { from: "commit", on: "success", to: "delivery" }],
      ends: [
        { from: "commit", on: "failure", result: "failed" },
        { from: "delivery", on: "success", result: "succeeded" },
        { from: "delivery", on: "needs_rework", result: "not_delivered" },
      ],
    }));
    p.ctx.db.definition.write({ ...p.ctx.project, workflows: ["deliver-ci"] });
    await f.engine.reloadProject("shop");
    const id: string = await f.engine.createJob("shop", { title: "CI failure", request: "x" });
    await until(() => f.engine.project("shop").executor.job(id).state === "not_delivered");
    const runs = f.engine.project("shop").ctx.db.db.prepare<[string], { outcome: string | null }>(
      "SELECT outcome FROM node_runs WHERE job_id = ? AND node = 'delivery' ORDER BY rowid DESC LIMIT 1",
    ).all(id);
    expect(runs[0]?.outcome).toBe("needs_rework");
    const feedback = f.engine.project("shop").executor.artifacts(id).filter(({ type }) => type === "feedback").at(-1)!;
    expect(f.engine.project("shop").ctx.db.requireArtifact(feedback).toString("utf8")).toContain("unit tests failed");
    const job = f.engine.project("shop").executor.job(id);
    expect(job.pull_request_url).not.toBeNull();
    expect(f.engine.project("shop").executor.artifacts(id).some(({ type }) => type === "pull_request")).toBe(true);
    const pr = (await f.forge.state()).prs[0]!;
    await f.forge.merge(pr.url);
    await f.engine.project("shop").executor.checkPullRequests();
    expect(f.engine.project("shop").executor.job(id).state).toBe("succeeded");
  } finally {
    await f.engine.shutdown();
  }
}, 60_000);

it("leaves code review change requests open when Delivery runs", async () => {
  const sha = "0".repeat(40);
  const f = await forgeProject({
    nodes: {
      "open-review": {
        name: "open-review",
        description: "writes a code review with one open change request",
        kind: "command",
        script: `printf '%s' '{"baseSha":"${sha}","reviews":[{"id":"agent-1","author":{"id":"code-review","name":"Code Review","type":"agent"},"headSha":"${sha}","verdict":"changes_requested","summary":"One fix.","comments":[],"changeRequests":[{"id":"change-1","location":{"path":"hello.txt","side":"head","startLine":1,"endLine":1},"description":"Rename hello","reason":"Use the requested name.","status":"open"}],"createdAt":"2026-01-01T00:00:00.000Z"}],"riskSnippets":[]}'`,
        outcomes: ["success"],
        outputs: { success: "code_review" },
        outputRules: { success: { stdoutJson: "" } },
        filesAccess: "read",
        outcomeRules: [{ exitCode: 0, outcome: "success" }],
        timeoutSec: 30,
      },
    },
  });
  try {
    const p = await useWorkflow(f, {
      name: "deliver-reviewed", description: "Review, then deliver", start: "write",
      nodes: {
        write: { use: "write-spec" }, commit: { use: "git-commit" },
        review: { use: "open-review" }, delivery: { use: "delivery", reads: ["write"] },
      },
      edges: [
        { from: "write", on: "done", to: "commit" },
        { from: "commit", on: "success", to: "review" },
        { from: "review", on: "success", to: "delivery" },
      ],
      ends: [
        { from: "commit", on: "failure", result: "failed" },
        { from: "delivery", on: "success", result: "succeeded" },
        { from: "delivery", on: "needs_rework", result: "not_delivered" },
      ],
    });
    const statuses = (id: string): string[] => {
      const artifact = p.executor.artifacts(id).findLast(({ type }) => type === "code_review");
      expect(artifact).toBeDefined();
      const value = JSON.parse(p.ctx.db.requireArtifact(artifact!).toString("utf8")) as CodeReviewArtifact;
      return value.reviews.flatMap(({ changeRequests }) => changeRequests.map(({ status }) => status));
    };
    const success: string = await f.engine.createJob("shop", { title: "Review then deliver", request: "x" });
    await until(() => p.executor.job(success).state === "succeeded", 60_000);
    expect(statuses(success)).toEqual(["open"]);

    await f.forge.set({ checks: { "*": [{ name: "tests", bucket: "fail", link: "https://github.com/acme/shop/actions/runs/1" }] } });
    const rework: string = await f.engine.createJob("shop", { title: "Review then fail delivery", request: "x" });
    await until(() => p.executor.job(rework).state === "not_delivered", 60_000);
    expect(p.ctx.db.db.prepare<[string], string>("SELECT outcome FROM node_runs WHERE job_id = ? AND node = 'delivery'").pluck().get(rework)).toBe("needs_rework");
    expect(statuses(rework)).toEqual(["open"]);
  } finally {
    await f.engine.shutdown();
  }
}, 120_000);

it("records the pull request state for nodes to read", async () => {
  const f = await delivered();
  try {
    const artifacts = f.p.executor.artifacts(f.id).filter(({ type }) => type === "pull_request_state");
    expect(artifacts.length).toBeGreaterThan(0);
    const state = JSON.parse(f.p.ctx.db.requireArtifact(artifacts.at(-1)!).toString("utf8")) as PullRequestState;
    expect(state).toMatchObject({ url: f.pr.url, state: "open", base: "main" });
    const read = f.p.executor["readArtifacts"](f.id, ["delivery"]);
    expect(read.filter(({ artifact }) => artifact.type === "pull_request_state")).toMatchObject([{ node: "delivery", artifact: artifacts.at(-1) }]);
    expect(f.p.executor["readArtifacts"](f.id, ["commit"]).some(({ artifact }) => artifact.type === "pull_request_state")).toBe(false);
  } finally {
    await f.engine.shutdown();
  }
}, 60_000);
