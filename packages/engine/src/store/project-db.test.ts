import { createHash } from "node:crypto";
import { join } from "node:path";
import type { Artifact } from "@pecore/schemas";
import { describe, expect, it } from "vitest";
import { tempDir } from "../../test/tmp";
import { jobRequest, jobRequestHash } from "../jobs/request";
import { assistantChat, ChatsDb, notificationsKept } from "./chats-db";
import { Configuration } from "./configuration";
import { ProjectDb } from "./project-db";

const job = "01JOB";

const request = jobRequest({ key: job, title: "Fix login", request: "Fix login", workflow: "empty" });

const created = {
  jobId: job,
  type: "job.created" as const,
  payload: { repositoryId: "repository", title: "Fix login", workflow: { name: "empty" }, request, requestHash: jobRequestHash(request), parentJobId: null, baseBranch: "main", base: "a".repeat(40), target: "main", branch: `factory/${job}` },
};

describe("pecore.db", () => {
  it("creates its schema in WAL mode", async () => {
    const path = join(await tempDir(), "pecore.db");
    const db = new ProjectDb(path);
    expect(db.db.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(db.db.prepare("SELECT name FROM pragma_table_info('catalog_nodes') WHERE name IN ('repository_account', 'repository_script', 'tracker_provider', 'tracker_script', 'tracker_account', 'runs_as', 'clean_checkout')").all()).toEqual([]);
    expect(db.db.prepare("SELECT name FROM pragma_table_info('catalog_workflows') WHERE name LIKE 'ci%'").all()).toEqual([]);
    expect(() => db.db.exec("INSERT INTO catalog_nodes (name, description, kind, shipped) VALUES ('tracker-node', 'Old tracker', 'tracker', 0)")).toThrow(/CHECK constraint failed/);
    expect(db.db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'catalog_node_waits'").get()).toEqual({ name: "catalog_node_waits" });
    const tables = db.db.prepare<[], string>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'catalog_%' ORDER BY name").pluck().all();
    expect(tables).toEqual([
      "artifacts", "attempt_logs", "attempts", "events", "human_queue", "jobs", "node_runs",
      "project_creation", "project_credentials", "project_definition", "project_knowledge_reads", "project_knowledge_steps",
      "project_knowledge_workflows", "project_repositories", "project_variables", "project_workflows", "tickets_seen",
    ]);
    db.close();
    const again = new ProjectDb(path);
    expect(again.db.prepare("SELECT count(*) AS n FROM jobs").get()).toEqual({ n: 0 });
    again.close();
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
        { jobId: job, type: "node_run.state_changed", payload: { nodeRunId: `${job}/lint#0`, state: "running", waitingReason: null, pgid: 42 } },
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
    expect(db.db.prepare("SELECT state, outcome, pgid, started_at, ended_at FROM node_runs").get()).toEqual({
      state: "completed",
      outcome: "passed",
      pgid: 42,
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
        { jobId: job, type: "attempt.started", payload: { attemptId: id, nodeRunId: `${job}/code#0`, profile: "opus", connector: "claude-code", harnessVersion: "2.1.327", connectorVersion: "0.108.0", account: "claude", agentId: "agent-default", agentSession: "job" } },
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

  it("creates its schema and keeps the last notifications", async () => {
    const db = new ChatsDb(join(await tempDir(), "chats.db"));
    expect(db.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'catalog_node_waits'").get()).toEqual({ name: "catalog_node_waits" });
    expect(db.db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'schema_version'").get()).toBeUndefined();
    for (let i = 0; i < notificationsKept + 3; i++) db.addNotification({ kind: "job", title: `n${i}`, body: "" }, 1000 + i);
    const kept = db.notifications();
    expect(kept).toHaveLength(notificationsKept);
    expect(kept[0]!.title).toBe(`n${notificationsKept + 2}`);
    db.close();
  });

  it("starts with the Assistant chat only", async () => {
    const db = new ChatsDb(join(await tempDir(), "chats.db"));
    expect(db.chats()).toEqual([{ id: assistantChat, project: null }]);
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
