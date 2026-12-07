import { existsSync } from "node:fs";
import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { monotonicFactory } from "ulid";
import { describe, expect, it } from "vitest";
import { Node, Workflow } from "@pecore/schemas";
import { setTestConfiguration } from "../../test/configuration";
import { createProjectWithWorkflows } from "../../test/project";
import { shippedTemplates, tempDir } from "../../test/tmp";
import { jobRequest, jobRequestHash } from "../jobs/request";
import { Engine } from "../main";
import { workdirOf } from "../workdir/worktrees";
import { jobDefinitions } from "./snapshot";

const marker = (root: string) => join(root, "ran");

async function setup() {
  const root = await tempDir();
  const lib = join(root, "templates");
  await cp(shippedTemplates, lib, { recursive: true });
  await writeFile(
    join(lib, "nodes", "notify.json"),
    JSON.stringify({
      name: "notify",
      description: "a Command with an account",
      kind: "command",
      account: "git-fixture",
      script: `echo first >> ${marker(root)}`,
      probe: ["/bin/sh", "-c", "exit 0"],
      outcomes: ["done", "failed"],
      failOutcomes: ["failed"],
      filesAccess: "none",
      outcomeRules: [
        { exitCode: 0, outcome: "done" },
        { exitCode: "other", outcome: "failed" },
      ],
      timeoutSec: 30,
    }),
  );
  await writeFile(join(lib, "workflows", "notify.json"), JSON.stringify({ name: "notify", description: "one Command with an account", start: "n", nodes: { n: { use: "notify" } }, ends: [{ from: "n", on: "done", result: "succeeded" }, { from: "n", on: "failed", result: "failed" }] }));
  const home: string = join(root, "home");
  await setTestConfiguration(home, "accounts", { accounts: [{ id: "git-fixture", kind: "forge", forge: "git", tool: "git", host: "forge.example.com", user: "", author: { name: "", email: "" } }] });
  const engine = await Engine.start({ home, templates: lib });
  await createProjectWithWorkflows(engine, { id: "demo", name: "Demo", repositories: [{ id: "repository", remote: null }] }, ["notify"]);
  return { root, home, lib, engine, p: engine.project("demo") };
}

async function until<T>(fn: () => T | undefined | false, ms = 10000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe("commands with an account", () => {
  it("closes obsolete approval items on restart without starting a queued draft", async () => {
    const { home, lib, engine, p } = await setup();
    const ulid = monotonicFactory();
    const itemId: string = ulid();
    const jobId: string = ulid();
    try {
      const workflow = p.ctx.defs.workflows.get("notify")!;
      const request = jobRequest({ key: jobId, title: "Pending draft", request: "Notify about the draft", workflow: workflow.name });
      p.ctx.db.append([
        { jobId: null, type: "queue.added", payload: { itemId, kind: "workflow-change", subject: {}, subjectHash: "a".repeat(64), choices: ["confirm", "reject"] } },
        { jobId, type: "job.created", payload: { repositoryId: "repository", title: "Pending draft", workflow, request, requestHash: jobRequestHash(request), parentJobId: null, baseBranch: "main", base: "a".repeat(40), target: "main", branch: `factory/${jobId}`, workflowConfirmationId: itemId } },
        { jobId, type: "job.state_changed", payload: { state: "queued", reason: "confirmation" } },
      ]);
    } finally {
      await engine.shutdown();
    }
    const reopened: Engine = await Engine.start({ home, templates: lib });
    try {
      const project = reopened.project("demo");
      expect(project.ctx.db.db.prepare("SELECT state FROM human_queue WHERE id = ?").get(itemId)).toEqual({ state: "cancelled" });
      expect(project.executor.job(jobId)).toMatchObject({ state: "stopped", waiting_reason: null });
    } finally {
      await reopened.shutdown();
    }
  });

  it("runs an imported workflow and later edits to its script without queue items", async () => {
    const { root, engine, p } = await setup();
    try {
      const first: string = await engine.createJob("demo", { title: "First", request: "x" });
      await until(() => p.executor.job(first).state === "succeeded");
      engine.catalog.saveNode(Node.parse({ ...engine.catalog.node("notify"), script: `echo second >> ${marker(root)}` }));
      await engine.reloadProject("demo");
      const second: string = await engine.createJob("demo", { title: "Second", request: "x" });
      await until(() => p.executor.job(second).state === "succeeded");
      expect((await readFile(marker(root), "utf8")).trim()).toBe("first\nsecond");
      expect(p.ctx.db.db.prepare("SELECT id FROM human_queue").all()).toEqual([]);
    } finally {
      await engine.shutdown();
    }
  });

  it("runs a queued job with its original definitions after a restart", async () => {
    const { root, home, lib, engine, p } = await setup();
    let first: string;
    try {
      await engine.pauseAll();
      first = await engine.createJob("demo", { title: "First", request: "x" });
      expect(p.executor.job(first).state).toBe("queued");
      engine.catalog.saveNode(Node.parse({ ...engine.catalog.node("notify"), script: `echo second >> ${marker(root)}` }));
    } finally {
      await engine.shutdown();
    }
    const reopened: Engine = await Engine.start({ home, templates: lib });
    try {
      const project = reopened.project("demo");
      await until(() => project.executor.job(first).state === "succeeded");
      const second: string = await reopened.createJob("demo", { title: "Second", request: "x" });
      await until(() => project.executor.job(second).state === "succeeded");
      expect((await readFile(marker(root), "utf8")).trim()).toBe("first\nsecond");
      const firstSnapshot = jobDefinitions(project.ctx.db, first);
      const secondSnapshot = jobDefinitions(project.ctx.db, second);
      expect(firstSnapshot?.workflowHash).toBe(secondSnapshot?.workflowHash);
      expect(firstSnapshot?.nodes.notify?.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(firstSnapshot?.nodes.notify?.hash).not.toBe(secondSnapshot?.nodes.notify?.hash);
    } finally {
      await reopened.shutdown();
    }
  });

  it("follows a Decision's selected branch without treating it as a Review", async () => {
    const { root, engine, p } = await setup();
    try {
      engine.catalog.saveNode(Node.parse({
        name: "pick", description: "Choose a branch", kind: "human", interface: "decision",
        outcomes: ["approve", "b", "c"],
      }));
      engine.catalog.saveWorkflow(Workflow.parse({
        name: "pick", description: "Route a decision", start: "pick",
        nodes: { pick: { use: "pick", params: { question: "Which branch should run?" } }, gated: { use: "notify" }, free: { use: "notify" } },
        edges: [{ from: "pick", on: "approve", to: "gated" }, { from: "pick", on: "b", to: "free" }],
        ends: [
          { from: "pick", on: "c", result: "succeeded" },
          { from: "gated", on: "done", result: "succeeded" },
          { from: "gated", on: "failed", result: "failed" },
          { from: "free", on: "done", result: "succeeded" },
          { from: "free", on: "failed", result: "failed" },
        ],
      }));
      const project = { ...p.ctx.project, workflows: ["notify", "pick"] };
      p.ctx.db.definition.write(project);
      expect(await engine.reloadProject("demo")).toEqual([]);
      const decide = async (choice: string): Promise<string> => {
        const id: string = await engine.createJob("demo", { title: choice, workflow: "pick", request: "x" });
        const item = await until(() => p.ctx.db.db.prepare("SELECT id, subject_hash, subject FROM human_queue WHERE job_id = ? AND state = 'open'").get(id) as { id: string; subject_hash: string; subject: string } | undefined);
        expect(JSON.parse(item.subject)).toMatchObject({ interface: "decision", description: "Which branch should run?" });
        await p.executor.answer(item.id, choice, null, item.subject_hash);
        return id;
      };
      const gated: string = await decide("approve");
      await until(() => p.executor.job(gated).state === "succeeded");
      const free: string = await decide("b");
      await until(() => p.executor.job(free).state === "succeeded");
      const direct: string = await decide("c");
      await until(() => p.executor.job(direct).state === "succeeded");
      expect((await readFile(marker(root), "utf8")).trim()).toBe("first\nfirst");
    } finally {
      await engine.shutdown();
    }
  });

  it("refuses a review approval when the files changed during the review", async () => {
    const { engine, p } = await setup();
    try {
      engine.catalog.saveNode(Node.parse({
        name: "review", description: "Review the change", kind: "human", interface: "code-review",
        outcomes: ["approved", "changes_requested", "rejected"],
        outputs: { approved: "code_review", changes_requested: "code_review", rejected: "code_review" },
      }));
      engine.catalog.saveWorkflow(Workflow.parse({
        name: "review", description: "Review a change", start: "review",
        nodes: { review: { use: "review" } },
        ends: [
          { from: "review", on: "approved", result: "succeeded" },
          { from: "review", on: "changes_requested", result: "not_delivered" },
          { from: "review", on: "rejected", result: "not_delivered" },
        ],
      }));
      p.ctx.db.definition.write({ ...p.ctx.project, workflows: ["notify", "review"] });
      expect(await engine.reloadProject("demo")).toEqual([]);
      const job: string = await engine.createJob("demo", { title: "Review", workflow: "review", request: "x" });
      const item = await until(() => p.ctx.db.db.prepare("SELECT id, subject_hash FROM human_queue WHERE job_id = ? AND state = 'open'").get(job) as { id: string; subject_hash: string } | undefined);
      await writeFile(join(workdirOf(p.ctx.dir, job), "changed.txt"), "changed\n");
      await p.executor.answer(item.id, "approved", null, item.subject_hash);
      await until(() => p.executor.job(job).state === "failed");
      expect(p.executor.job(job).failure_reason).toBe("STALE_REVIEW");
    } finally {
      await engine.shutdown();
    }
  });

  it("does not commit when the files changed after the previous step", async () => {
    const { root, engine, p } = await setup();
    try {
      engine.catalog.saveNode(Node.parse({
        name: "gate", description: "Wait before the commit", kind: "human", interface: "decision", outcomes: ["go", "stop"],
      }));
      engine.catalog.saveNode(Node.parse({
        name: "commit", description: "Commit the job branch", kind: "command", filesAccess: "write", timeoutSec: 30,
        script: `echo ran > ${join(root, "commit-ran")}`,
        outcomes: ["done", "failed"], failOutcomes: ["failed"],
        outputs: { done: "sha" }, outputRules: { done: { stdoutLastLine: "sha" } },
        outcomeRules: [{ exitCode: 0, outcome: "done" }, { exitCode: "other", outcome: "failed" }],
      }));
      engine.catalog.saveWorkflow(Workflow.parse({
        name: "commit", description: "Commit after a gate", start: "gate",
        nodes: { gate: { use: "gate", params: { question: "Commit?" } }, commit: { use: "commit" } },
        edges: [{ from: "gate", on: "go", to: "commit" }],
        ends: [
          { from: "gate", on: "stop", result: "not_delivered" },
          { from: "commit", on: "done", result: "succeeded" },
          { from: "commit", on: "failed", result: "failed" },
        ],
      }));
      p.ctx.db.definition.write({ ...p.ctx.project, workflows: ["notify", "commit"] });
      expect(await engine.reloadProject("demo")).toEqual([]);
      const job: string = await engine.createJob("demo", { title: "Commit", workflow: "commit", request: "x" });
      const item = await until(() => p.ctx.db.db.prepare("SELECT id, subject_hash FROM human_queue WHERE job_id = ? AND state = 'open'").get(job) as { id: string; subject_hash: string } | undefined);
      await writeFile(join(workdirOf(p.ctx.dir, job), "changed.txt"), "changed\n");
      await p.executor.answer(item.id, "go", null, item.subject_hash);
      await until(() => p.executor.job(job).state === "failed");
      expect(p.executor.job(job).failure_reason).toBe("commit:failed");
      expect(existsSync(join(root, "commit-ran"))).toBe(false);
      const logs = p.ctx.db.db.prepare("SELECT content FROM artifacts WHERE job_id = ? AND type = 'log'").all(job) as { content: Buffer }[];
      expect(logs.map(({ content }) => content.toString()).join("\n")).toContain("The files changed after gate.");
    } finally {
      await engine.shutdown();
    }
  });
});
