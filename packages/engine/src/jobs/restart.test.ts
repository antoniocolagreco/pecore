import { cp, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Node, Workflow } from "@pecore/schemas";
import type { JobRequest, ProjectInput } from "@pecore/schemas";
import { setTestConfiguration } from "../../test/configuration";
import { createProjectWithWorkflows } from "../../test/project";
import { shippedTemplates, tempDir } from "../../test/tmp";
import { jobDefinitions } from "../definitions/snapshot";
import { queueHandlers } from "../api/routes/queue";
import { Engine } from "../main";
import { gitApp } from "../workdir/git-as";
import { branchHead, jobBranch } from "../workdir/repo";
import { repositoryDir } from "../workdir/worktrees";
import { storedJobRequest, storedRequestHash } from "./request";

const queueItemId = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const resolvedItemId = "01ARZ3NDEKTSV4RRFFQ69G5FAW";
const newItemId = "01ARZ3NDEKTSV4RRFFQ69G5FAX";

const writeNode = (script: string): object => ({
  name: "write",
  description: "writes a file",
  kind: "command",
  script,
  params: { type: "object", properties: { text: { type: "string" } } },
  outcomes: ["done"],
  filesAccess: "write",
  outcomeRules: [{ exitCode: 0, outcome: "done" }],
  timeoutSec: 30,
});

const checkNode = (script: string): object => ({
  name: "check",
  description: "checks the file",
  kind: "command",
  script,
  outcomes: ["success", "failure"],
  failOutcomes: ["failure"],
  filesAccess: "read",
  outcomeRules: [
    { exitCode: 0, outcome: "success" },
    { exitCode: "other", outcome: "failure" },
  ],
  timeoutSec: 30,
});

const writeStep = { use: "write", params: { text: "{project.vars.text}" } };
const workflows: Record<string, object> = {
  retry: {
    name: "retry",
    description: "write, commit and check",
    start: "write",
    nodes: { write: writeStep, commit: { use: "git-commit" }, check: { use: "check" } },
    edges: [
      { from: "write", on: "done", to: "commit" },
      { from: "commit", on: "success", to: "check" },
    ],
    ends: [
      { from: "commit", on: "failure", result: "failed" },
      { from: "check", on: "success", result: "succeeded" },
      { from: "check", on: "failure", result: "failed" },
    ],
  },
  review: {
    name: "review",
    description: "write and wait for a human",
    start: "write",
    nodes: { write: writeStep, human: { use: "human-code-review" } },
    edges: [{ from: "write", on: "done", to: "human" }],
    ends: [
      { from: "human", on: "approved", result: "succeeded" },
      { from: "human", on: "changes_requested", result: "not_delivered" },
      { from: "human", on: "rejected", result: "not_delivered" },
    ],
  },
  short: {
    name: "short",
    description: "writes and ends not delivered",
    start: "write",
    nodes: { write: writeStep },
    ends: [{ from: "write", on: "done", result: "not_delivered" }],
  },
};

const fixedRetry: object = {
  name: "retry",
  description: "write, check and commit",
  start: "write",
  nodes: { write: writeStep, commit: { use: "git-commit" }, check: { use: "check" } },
  edges: [
    { from: "write", on: "done", to: "check" },
    { from: "check", on: "success", to: "commit" },
  ],
  ends: [
    { from: "check", on: "failure", result: "failed" },
    { from: "commit", on: "success", result: "succeeded" },
    { from: "commit", on: "failure", result: "failed" },
  ],
};

async function until<T>(fn: () => T | undefined | false, ms = 20000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = fn();
    if (value) return value;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function setup(write: string, check: string, selected: string) {
  const root = await tempDir();
  const lib = join(root, "templates");
  await cp(shippedTemplates, lib, { recursive: true });
  await writeFile(join(lib, "nodes", "write.json"), JSON.stringify(writeNode(write)));
  await writeFile(join(lib, "nodes", "check.json"), JSON.stringify(checkNode(check)));
  for (const [name, workflow] of Object.entries(workflows)) await writeFile(join(lib, "workflows", `${name}.json`), JSON.stringify(workflow));
  const engine = await Engine.start({ home: join(root, "home"), templates: lib });
  const input: ProjectInput = {
    id: "demo",
    name: "Demo",
    repositories: [{ id: "repository", remote: null }],
    variables: { text: "old" },
    workflowKnowledge: { retry: { write: ["old.md"] } },
  };
  await createProjectWithWorkflows(engine, input, [selected]);
  return { root, engine, project: engine.project("demo") };
}

describe("restart from scratch", () => {
  it("discards the old run and starts again with the current workflow, variables, knowledge and attachments", async () => {
    const { engine, project } = await setup("printf '%s' \"$PECORE_PARAMS_TEXT\" > old.txt", "exit 1", "retry");
    try {
      const id: string = await engine.createJob("demo", {
        title: "Add a file", request: "Add the file", workflow: "retry",
        attachments: [{ name: "note.txt", data: Buffer.from("keep me") }],
      });
      const failed = await until(() => project.executor.job(id).state === "failed" && project.executor.job(id));
      expect(failed.failure_reason).toContain("check");
      const request: JobRequest = storedJobRequest(project.executor.job(id));
      const requestHash: string = storedRequestHash(project.executor.job(id));
      const repo: string = repositoryDir(project.ctx.dir, "repository");
      const base: string = project.executor.job(id).base;
      const oldHead: string = (await branchHead(repo, jobBranch(id)))!;
      expect(oldHead).not.toBe(base);
      expect((await gitApp(repo, ["show", `${jobBranch(id)}:old.txt`])).trim()).toBe("old");
      expect(await readdir(join(project.ctx.dir, "work", id))).toContain("old.txt");
      const attachment = project.executor.artifacts(id).find((artifact) => artifact.type === "attachment")!;
      expect(project.ctx.db.requireArtifact(attachment).toString()).toBe("keep me");

      const db = project.ctx.db.db;
      const oldFeedback = project.ctx.db.saveArtifact(id, "old-artifacts", "feedback.txt", "feedback", "old feedback", null);
      project.ctx.db.saveArtifact(id, "old-artifacts", "log.txt", "log", "old log", null);
      project.ctx.db.saveArtifact(id, "old-artifacts", "spec.json", "spec", JSON.stringify({ feature: "Old", scenarios: [] }), null);
      project.ctx.db.saveArtifact(id, "old-artifacts", "code-review.json", "code_review", JSON.stringify({ baseSha: base, reviews: [], riskSnippets: [] }), null);
      project.ctx.db.saveArtifact(id, "old-artifacts", "pull-request.json", "pull_request", JSON.stringify({ title: "Old", body: "" }), null);
      project.ctx.db.saveArtifact(id, "old-artifacts", "pull-request-state.json", "pull_request_state", JSON.stringify({ url: "https://forge.example.com/pr/0", state: "open", draft: true, mergeable: "unknown", review: "none", base: "main", comments: [], checkedAt: 1 }), null);
      const oldRunIds: string[] = db.prepare<[string], string>("SELECT id FROM node_runs WHERE job_id = ?").pluck().all(id);
      const oldAttempts: string[] = db.prepare<[string], string>("SELECT a.id FROM attempts a JOIN node_runs n ON a.node_run_id = n.id WHERE n.job_id = ?").pluck().all(id);
      const oldArtifacts: { type: string; sha256: string }[] = db.prepare<[string], { type: string; sha256: string }>("SELECT type, sha256 FROM artifacts WHERE job_id = ? AND type <> 'attachment'").all(id);
      const oldEvents: string[] = db.prepare<[string], string>("SELECT id FROM events WHERE job_id = ? AND type <> 'job.created' AND type NOT LIKE 'queue.%'").pluck().all(id);
      expect(oldRunIds.length).toBeGreaterThan(0);
      expect(oldAttempts.length).toBeGreaterThan(0);
      expect(oldArtifacts.length).toBeGreaterThan(0);
      expect(oldEvents.length).toBeGreaterThan(0);
      expect(db.prepare<[string], number>("SELECT count(*) FROM attempt_logs WHERE attempt_id IN (SELECT a.id FROM attempts a JOIN node_runs n ON a.node_run_id = n.id WHERE n.job_id = ?)").pluck().get(id)).toBeGreaterThan(0);

      project.ctx.db.append([
        {
          jobId: id,
          type: "queue.added",
          payload: {
            itemId: queueItemId, kind: "human-node", subjectHash: "old-item-hash", choices: ["approved"],
            subject: {
              interface: "decision", node: "check", description: "Old decision", notes: ["approved"], show: [], filesHash: "old",
              job: { title: "Add a file", request: "Add the file" },
            },
          },
        },
        {
          jobId: id,
          type: "queue.added",
          payload: {
            itemId: resolvedItemId, kind: "human-node", subjectHash: "resolved-item-hash", choices: ["approved", "rejected"],
            subject: {
              interface: "decision", node: "check", description: "Old resolved decision", notes: ["approved"], show: [oldFeedback], filesHash: "old",
              job: { title: "Add a file", request: "Add the file" },
            },
          },
        },
      ]);
      project.ctx.db.append([{ jobId: id, type: "queue.resolved", payload: { itemId: resolvedItemId, state: "resolved", choice: "approved", note: "old answer" } }]);
      expect(db.prepare<[string], string>("SELECT state FROM human_queue WHERE id = ?").pluck().get(queueItemId)).toBe("open");

      await project.executor.archive(id);
      expect(project.executor.job(id).archived).toBe(1);
      expect(await readdir(join(project.ctx.dir, "work"))).toEqual([]);

      engine.catalog.saveNode(Node.parse(writeNode("printf '%s' \"$PECORE_PARAMS_TEXT\" > new.txt")));
      engine.catalog.saveNode(Node.parse(checkNode("test -f new.txt && test -f .pecore/attachments/note.txt")));
      engine.catalog.saveWorkflow(Workflow.parse(fixedRetry));
      const current = project.ctx.db.definition.read()!;
      project.ctx.db.definition.write({ ...current, variables: { text: "new" }, workflowKnowledge: { retry: { write: ["new.md"] } } });
      expect(await engine.reloadProject("demo")).toEqual([]);

      await project.executor.restart(id);
      await until(() => project.executor.job(id).state === "succeeded");

      expect(storedJobRequest(project.executor.job(id))).toEqual(request);
      expect(storedRequestHash(project.executor.job(id))).toBe(requestHash);
      expect(project.executor.job(id)).toMatchObject({ state: "succeeded", archived: 0, restart_count: 0, restart_pending: 0 });
      expect(jobDefinitions(project.ctx.db, id)).toMatchObject({ knowledgeByStep: { write: ["new.md"] } });
      expect(project.ctx.db.requireArtifact(attachment).toString()).toBe("keep me");

      const newHead: string = (await branchHead(repo, jobBranch(id)))!;
      expect(newHead).not.toBe(oldHead);
      expect((await gitApp(repo, ["ls-tree", "--name-only", `refs/heads/${jobBranch(id)}`])).trim().split("\n")).toEqual(["new.txt"]);
      expect(await gitApp(repo, ["show", `${jobBranch(id)}:new.txt`])).toBe("new");
      expect(await readdir(join(project.ctx.dir, "work"))).toEqual([]);

      expect(db.prepare<[string], string>("SELECT node FROM node_runs WHERE job_id = ? ORDER BY rowid").pluck().all(id)).toEqual(["write", "check", "commit"]);
      for (const attempt of oldAttempts) {
        expect(db.prepare("SELECT 1 FROM attempts WHERE id = ?").get(attempt)).toBeUndefined();
        expect(db.prepare("SELECT 1 FROM attempt_logs WHERE attempt_id = ? LIMIT 1").get(attempt)).toBeUndefined();
      }
      for (const { type, sha256 } of oldArtifacts) expect(db.prepare("SELECT 1 FROM artifacts WHERE job_id = ? AND type = ? AND sha256 = ?").get(id, type, sha256)).toBeUndefined();
      for (const event of oldEvents) expect(db.prepare("SELECT 1 FROM events WHERE id = ?").get(event)).toBeUndefined();
      expect(db.prepare("SELECT count(*) FROM attempt_logs").pluck().get()).toBeGreaterThan(0);
      expect(db.prepare<[string], { state: string; note: string }>("SELECT state, note FROM human_queue WHERE id = ?").get(queueItemId)).toEqual({ state: "cancelled", note: "the job restarted" });
      expect(db.prepare<[string], { state: string; choice: string; note: string }>("SELECT state, choice, note FROM human_queue WHERE id = ?").get(resolvedItemId)).toEqual({ state: "resolved", choice: "approved", note: "old answer" });
      const [cancelledItem] = await queueHandlers(engine).listQueue({ params: undefined, query: { id: queueItemId }, body: undefined });
      const [resolvedItem] = await queueHandlers(engine).listQueue({ params: undefined, query: { id: resolvedItemId }, body: undefined });
      expect(cancelledItem).toMatchObject({ state: "cancelled", hasRemovedArtifacts: true });
      expect(resolvedItem).toMatchObject({ state: "resolved", choice: "approved", hasRemovedArtifacts: true });
      project.ctx.db.append([{
        jobId: id,
        type: "queue.added",
        payload: {
          itemId: newItemId, kind: "human-node", subjectHash: "new-item-hash", choices: ["approved"],
          subject: {
            interface: "decision", node: "write", description: "New decision", notes: ["approved"], show: [], filesHash: "new",
            job: { title: "Add a file", request: "Add the file" },
          },
        },
      }]);
      const [newItem] = await queueHandlers(engine).listQueue({ params: undefined, query: { id: newItemId }, body: undefined });
      expect(newItem).toMatchObject({ state: "open", hasRemovedArtifacts: false });
      const queueEvents = project.ctx.db.events(id).filter((event) => event.type.startsWith("queue."));
      expect(queueEvents.some((event) => event.type === "queue.added")).toBe(true);
      expect(queueEvents.some((event) => event.type === "queue.resolved")).toBe(true);
      const events = project.ctx.db.events(id);
      expect(events.filter((event) => event.type === "job.created")).toHaveLength(1);
      expect(events.filter((event) => event.type === "job.recreated")).toHaveLength(1);

      db.prepare("UPDATE jobs SET merged_at = 1, pull_request_url = 'https://forge.example.com/pr/1', pull_request_state = 'open', restart_count = 2 WHERE id = ?").run(id);
      await project.executor.restart(id);
      await until(() => project.executor.job(id).state === "succeeded");
      expect(project.executor.job(id)).toMatchObject({
        state: "succeeded", merged_at: null, pull_request_url: null, pull_request_state: null, restart_count: 0,
      });
    } finally {
      await engine.shutdown();
    }
  }, 30000);

  it("restarts a not_delivered job", async () => {
    const { engine, project } = await setup("printf '%s' \"$PECORE_PARAMS_TEXT\" > old.txt", "exit 0", "short");
    try {
      const id: string = await engine.createJob("demo", { title: "Stop short", request: "Stop short", workflow: "short" });
      await until(() => project.executor.job(id).state === "not_delivered");
      const oldAttempt: string = project.ctx.db.db.prepare<[string], string>("SELECT a.id FROM attempts a JOIN node_runs n ON a.node_run_id = n.id WHERE n.job_id = ?").pluck().get(id)!;
      await project.executor.restart(id);
      await until(() => project.executor.job(id).state === "not_delivered");
      expect(project.ctx.db.db.prepare<[string], string>("SELECT a.id FROM attempts a JOIN node_runs n ON a.node_run_id = n.id WHERE n.job_id = ?").pluck().get(id)).not.toBe(oldAttempt);
      expect(project.ctx.db.events(id).filter((event) => event.type === "job.recreated")).toHaveLength(1);
    } finally {
      await engine.shutdown();
    }
  }, 30000);

  it("refuses to restart a job that is not final", async () => {
    const { engine, project } = await setup("echo old > old.txt", "exit 1", "review");
    try {
      const id: string = await engine.createJob("demo", { title: "Review the file", request: "Review the file", workflow: "review" });
      await until(() => project.executor.job(id).state === "waiting" && project.executor.job(id).waiting_reason === "human");
      await expect(project.executor.restart(id)).rejects.toThrow(/waiting/);
      expect(project.executor.job(id)).toMatchObject({ state: "waiting", waiting_reason: "human" });
      expect(project.ctx.db.db.prepare<[string], number>("SELECT count(*) FROM node_runs WHERE job_id = ?").pluck().get(id)).toBe(2);
    } finally {
      await engine.shutdown();
    }
  }, 30000);

  it("keeps merge reservations when restart or delete is refused", async () => {
    const { root, engine, project } = await setup("echo old > old.txt", "exit 1", "review");
    try {
      await setTestConfiguration(join(root, "home"), "settings", { jobsWaitingForMerge: 1 });
      await engine.reloadGlobal();
      const id: string = await engine.createJob("demo", { title: "Review the file", request: "Review the file", workflow: "review" });
      await until(() => project.executor.job(id).state === "waiting");
      expect(engine.reserveMergeSlot(id)).toBe(true);
      await expect(project.executor.restart(id)).rejects.toThrow(/waiting/);
      expect(engine.reserveMergeSlot("next")).toBe(false);
      await expect(project.executor.remove(id)).rejects.toThrow(/waiting/);
      expect(engine.reserveMergeSlot("next")).toBe(false);
      await project.executor.stop(id);
    } finally {
      await engine.shutdown();
    }
  }, 30000);
});
