import { cp, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Node } from "@pecore/schemas";
import { createProjectWithWorkflows } from "../../test/project";
import { shippedTemplates, tempDir } from "../../test/tmp";
import { jobDefinitions } from "../definitions/snapshot";
import { Engine } from "../main";
import { gitApp } from "../workdir/git-as";
import { branchHead, jobBranch } from "../workdir/repo";
import { storedJobRequest, storedRequestHash } from "./request";

const writeNode = (script: string): object => ({
  name: "write",
  description: "writes a file",
  kind: "command",
  script,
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

const workflows: Record<string, object> = {
  retry: {
    name: "retry",
    description: "write, commit and check",
    start: "write",
    nodes: { write: { use: "write" }, commit: { use: "git-commit" }, check: { use: "check" } },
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
    nodes: { write: { use: "write" }, human: { use: "human-code-review" } },
    edges: [{ from: "write", on: "done", to: "human" }],
    ends: [
      { from: "human", on: "approved", result: "succeeded" },
      { from: "human", on: "changes_requested", result: "not_delivered" },
      { from: "human", on: "rejected", result: "not_delivered" },
    ],
  },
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
  await createProjectWithWorkflows(engine, { id: "demo", name: "Demo", repo: null }, [selected]);
  return { root, engine, project: engine.project("demo") };
}

describe("restart from scratch", () => {
  it("discards the old run and starts again with the current workflow and the same request", async () => {
    const { engine, project } = await setup("echo old > old.txt", "exit 1", "retry");
    try {
      const id: string = await engine.createJob("demo", { title: "Add a file", request: "Add the file", workflow: "retry" });
      const failed = await until(() => project.executor.job(id).state === "failed" && project.executor.job(id));
      expect(failed.failure_reason).toContain("check");
      const request = storedJobRequest(project.executor.job(id));
      const requestHash = storedRequestHash(project.executor.job(id));
      const repo: string = join(project.ctx.dir, "repo.git");
      const base: string = project.executor.job(id).base;
      const oldHead: string = (await branchHead(repo, jobBranch(id)))!;
      expect(oldHead).not.toBe(base);
      expect((await gitApp(repo, ["show", `${jobBranch(id)}:old.txt`])).trim()).toBe("old");
      expect(await readdir(join(project.ctx.dir, "work", id))).toContain("old.txt");

      const db = project.ctx.db.db;
      const oldRunIds: string[] = db.prepare<[string], string>("SELECT id FROM node_runs WHERE job_id = ?").pluck().all(id);
      const oldAttempts: string[] = db.prepare<[string], string>("SELECT a.id FROM attempts a JOIN node_runs n ON a.node_run_id = n.id WHERE n.job_id = ?").pluck().all(id);
      const oldArtifacts: { sha256: string }[] = db.prepare<[string], { sha256: string }>("SELECT sha256 FROM artifacts WHERE job_id = ?").all(id);
      const oldEvents: string[] = db.prepare<[string], string>("SELECT id FROM events WHERE job_id = ? AND type <> 'job.created'").pluck().all(id);
      expect(oldRunIds.length).toBeGreaterThan(0);
      expect(oldAttempts.length).toBeGreaterThan(0);
      expect(oldArtifacts.length).toBeGreaterThan(0);
      expect(oldEvents.length).toBeGreaterThan(0);
      expect(db.prepare<[string], number>("SELECT count(*) FROM attempt_logs WHERE attempt_id IN (SELECT a.id FROM attempts a JOIN node_runs n ON a.node_run_id = n.id WHERE n.job_id = ?)").pluck().get(id)).toBeGreaterThan(0);

      engine.catalog.saveNode(Node.parse(writeNode("echo new > new.txt")));
      engine.catalog.saveNode(Node.parse(checkNode("test -f new.txt")));
      expect(await engine.reloadProject("demo")).toEqual([]);

      await project.executor.restart(id);
      await until(() => project.executor.job(id).state === "succeeded");

      expect(storedJobRequest(project.executor.job(id))).toEqual(request);
      expect(storedRequestHash(project.executor.job(id))).toBe(requestHash);
      expect(project.executor.job(id)).toMatchObject({ state: "succeeded", archived: 0, restart_count: 0, restart_pending: 0 });
      expect((jobDefinitions(project.ctx.db, id)!.nodes.check!.definition as Node)).toMatchObject({ kind: "command", script: "test -f new.txt" });

      const newHead: string = (await branchHead(repo, jobBranch(id)))!;
      expect(newHead).not.toBe(oldHead);
      expect((await gitApp(repo, ["ls-tree", "--name-only", `refs/heads/${jobBranch(id)}`])).trim().split("\n")).toEqual(["new.txt"]);
      expect(await readdir(join(project.ctx.dir, "work"))).toEqual([]);

      expect(db.prepare<[string], string>("SELECT id FROM node_runs WHERE job_id = ?").pluck().all(id).sort()).toEqual(
        [`${id}/check#0`, `${id}/commit#0`, `${id}/write#0`].sort(),
      );
      for (const attempt of oldAttempts) {
        expect(db.prepare("SELECT 1 FROM attempts WHERE id = ?").get(attempt)).toBeUndefined();
        expect(db.prepare("SELECT 1 FROM attempt_logs WHERE attempt_id = ? LIMIT 1").get(attempt)).toBeUndefined();
      }
      for (const { sha256 } of oldArtifacts) expect(db.prepare("SELECT 1 FROM artifacts WHERE job_id = ? AND sha256 = ?").get(id, sha256)).toBeUndefined();
      for (const event of oldEvents) expect(db.prepare("SELECT 1 FROM events WHERE id = ?").get(event)).toBeUndefined();
      expect(db.prepare("SELECT count(*) FROM attempt_logs").pluck().get()).toBeGreaterThan(0);
      const events = project.ctx.db.events(id);
      expect(events.filter((event) => event.type === "job.created")).toHaveLength(1);
      expect(events.filter((event) => event.type === "job.recreated")).toHaveLength(1);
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
});
