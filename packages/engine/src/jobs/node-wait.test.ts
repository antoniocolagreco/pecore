import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import { Node, Workflow } from "@pecore/schemas";
import type { StoredEvent } from "@pecore/schemas";
import { expect, it, vi } from "vitest";
import { apiProject } from "../../test/api-project";
import { Engine } from "../main";

const intervalSec: number = 30;
const interval: number = intervalSec * 1000;
const realSetTimeout: typeof globalThis.setTimeout = globalThis.setTimeout;

async function until<T>(read: () => T | undefined | false): Promise<T> {
  const stopAt: number = performance.now() + 10_000;
  for (;;) {
    const value: T | undefined | false = read();
    if (value) return value;
    if (performance.now() >= stopAt) throw new Error("timed out");
    await delay(20);
  }
}

async function advanceUntil(read: () => boolean): Promise<void> {
  for (let i: number = 0; i < 500; i++) {
    if (read()) return;
    await vi.advanceTimersByTimeAsync(20);
    await new Promise<void>((resolve) => realSetTimeout(resolve, 5));
  }
  if (!read()) throw new Error("timed out");
}

async function setup(timeoutSec: number, pendingChecks: number) {
  const fixture = await apiProject();
  try {
    const { ctx } = fixture.engine.project("demo");
    fixture.engine.catalog.saveNode(Node.parse({
      name: "poll-preview", description: "Check whether the preview is ready", kind: "command",
      script: 'count=0; if [ -f attempts.txt ]; then read -r count < attempts.txt; fi; count=$((count + 1)); echo "$count" > attempts.txt; [ "$count" -gt "$PECORE_PARAMS_PENDINGCHECKS" ] || exit 3',
      params: { type: "object", properties: { pendingChecks: { type: "integer" } }, required: ["pendingChecks"] },
      filesAccess: "write", timeoutSec: 5, wait: { intervalSec, timeoutSec }, outcomes: ["success"],
      outcomeRules: [{ exitCode: 3, outcome: "pending" }, { exitCode: 0, outcome: "success" }],
    }));
    fixture.engine.catalog.saveNode(Node.parse({
      name: "finish-preview", description: "Continue from the check", kind: "command",
      script: 'echo "$PECORE_PARAMS_MESSAGE"',
      params: { type: "object", properties: { message: { type: "string" } }, required: ["message"] },
      filesAccess: "read", timeoutSec: 5, outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
    }));
    fixture.engine.catalog.saveWorkflow(Workflow.parse({
      name: "preview", description: "Wait for the preview", start: "check",
      nodes: {
        check: { use: "poll-preview", params: { pendingChecks } },
        ready: { use: "finish-preview", params: { message: "ready" } },
        expired: { use: "finish-preview", params: { message: "expired" } },
      },
      edges: [{ from: "check", on: "success", to: "ready" }, { from: "check", on: "timeout", to: "expired" }],
      ends: [{ from: "ready", on: "success", result: "succeeded" }, { from: "expired", on: "success", result: "failed" }],
    }));
    ctx.db.definition.write({ ...ctx.project, workflows: ["preview"] });
    expect(await fixture.engine.reloadProject("demo")).toEqual([]);
    fixture.engine.configuration.write({ settings: { ...ctx.settings, limits: { jobs: 1, agents: 4 } } });
    expect(await fixture.engine.reloadGlobal()).toEqual([]);
    return fixture;
  } catch (error) {
    await fixture.close();
    throw error;
  }
}

function scheduled(engine: Engine, id: string): Extract<StoredEvent, { type: "node_run.state_changed" }>[] {
  return engine.project("demo").ctx.db.events(id).filter((e): e is Extract<StoredEvent, { type: "node_run.state_changed" }> =>
    e.type === "node_run.state_changed" && e.payload.waitingReason === "node_wait");
}

function attempts(engine: Engine, job: string): { started_at: number; end_reason: string | null }[] {
  return engine.project("demo").ctx.db.db.prepare<[string], { started_at: number; end_reason: string | null }>(
    "SELECT started_at, end_reason FROM attempts WHERE node_run_id = ? ORDER BY rowid",
  ).all(job + "/check#0");
}

function outcomes(engine: Engine, job: string): [string, string][] {
  return engine.project("demo").ctx.db.events(job).flatMap((e): [string, string][] =>
    e.type === "node_run.completed" ? [[e.payload.nodeRunId, e.payload.outcome]] : []);
}

it("checks a Command at each interval, releases the job slot and follows success", async () => {
  const { engine, call, close } = await setup(120, 2);
  try {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const first: string = await engine.createJob("demo", { title: "Check a preview", request: "Wait for it" });
    const firstWait = await until(() => scheduled(engine, first)[0]);
    expect(firstWait.payload.resetAt).toBe(firstWait.at + interval);
    expect((await call("getJob", { params: { id: first } })).nodeRuns).toMatchObject([
      { state: "waiting", outcome: null, waitingReason: "node_wait", resetAt: firstWait.at + interval },
    ]);
    expect(engine.why(first).reasons).toMatchObject([{ reason: "node_wait", until: firstWait.at + interval }]);
    const second: string = await engine.createJob("demo", { title: "Check another preview", request: "Wait for it" });
    await until(() => scheduled(engine, second)[0]);
    await engine.project("demo").executor.stop(second);
    await vi.advanceTimersByTimeAsync(interval - 1);
    expect(attempts(engine, first)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    const secondWait = await until(() => scheduled(engine, first)[1]);
    expect(secondWait.payload.resetAt).toBe(firstWait.at + 2 * interval);
    await vi.advanceTimersByTimeAsync(interval - 1);
    expect(attempts(engine, first)).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    await until(() => engine.findJob(first).job.state === "succeeded");
    expect(attempts(engine, first)).toEqual([
      { started_at: firstWait.at, end_reason: "pending" },
      { started_at: firstWait.at + interval, end_reason: "pending" },
      { started_at: firstWait.at + 2 * interval, end_reason: "success" },
    ]);
    expect(outcomes(engine, first)).toEqual([[first + "/check#0", "success"], [first + "/ready#0", "success"]]);
  } finally {
    vi.useRealTimers();
    await close();
  }
});

it("routes timeout at the deadline between scheduled checks", async () => {
  const { engine, close } = await setup(45, 3);
  try {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const id: string = await engine.createJob("demo", { title: "Check a preview", request: "Wait for it" });
    await until(() => scheduled(engine, id)[0]);
    await vi.advanceTimersByTimeAsync(interval);
    await until(() => scheduled(engine, id)[1]);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(engine.findJob(id).job.state).toBe("waiting");
    await vi.advanceTimersByTimeAsync(1);
    await until(() => engine.findJob(id).job.state === "failed");
    expect(attempts(engine, id).map(({ end_reason }) => end_reason)).toEqual(["pending", "pending"]);
    expect(outcomes(engine, id)).toEqual([[id + "/check#0", "timeout"], [id + "/expired#0", "success"]]);
  } finally {
    vi.useRealTimers();
    await close();
  }
});

it.each(["waiting", "waking"])("resumes a %s check at its stored time after restart", async (phase) => {
  const { engine, home, close } = await setup(120, 2);
  let restarted: Engine | undefined;
  let closed: boolean = false;
  try {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const id: string = await engine.createJob("demo", { title: "Check a preview", request: "Wait for it" });
    const wait = await until(() => scheduled(engine, id)[0]);
    await vi.advanceTimersByTimeAsync(10_000);
    if (phase === "waking") {
      engine.project("demo").ctx.db.append([{ jobId: id, type: "job.state_changed", payload: { state: "running", reason: null } }]);
    }
    await close();
    closed = true;
    restarted = await Engine.start({ home, templates: join(home, "..", "templates") });
    const reopened: Engine = restarted;
    expect(reopened.findJob(id).job).toMatchObject({ state: "waiting", waiting_reason: "node_wait" });
    expect(reopened.why(id).reasons[0]?.until).toBe(wait.payload.resetAt);
    expect(reopened.project("demo").ctx.db.events(id).filter((e) => e.type === "node_run.wait_started").map((e) => e.payload.deadline)).toEqual([wait.at + 120_000]);
    expect(attempts(reopened, id)).toEqual([{ started_at: wait.at, end_reason: "pending" }]);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(attempts(reopened, id)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await until(() => scheduled(reopened, id)[1]);
    expect(attempts(reopened, id).map(({ started_at }) => started_at)).toEqual([wait.at, wait.payload.resetAt]);
  } finally {
    vi.useRealTimers();
    if (restarted) await restarted.shutdown();
    if (!closed) await close();
  }
});

it("runs a check that is already due when the engine restarts", async () => {
  const { engine, home, close } = await setup(120, 3);
  let restarted: Engine | undefined;
  let closed: boolean = false;
  try {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const id: string = await engine.createJob("demo", { title: "Check a preview", request: "Wait for it" });
    const wait = await until(() => scheduled(engine, id)[0]);
    await close();
    closed = true;
    await vi.advanceTimersByTimeAsync(interval + 1_000);
    restarted = await Engine.start({ home, templates: join(home, "..", "templates") });
    const reopened: Engine = restarted;
    await advanceUntil(() => attempts(reopened, id)[1]?.end_reason === "pending");
    const ran = attempts(reopened, id);
    expect(ran.map(({ end_reason }) => end_reason)).toEqual(["pending", "pending"]);
    expect(ran[1]!.started_at).toBeGreaterThanOrEqual(wait.payload.resetAt!);
    expect(reopened.findJob(id).job).toMatchObject({ state: "waiting", waiting_reason: "node_wait" });
  } finally {
    vi.useRealTimers();
    if (restarted) await restarted.shutdown();
    if (!closed) await close();
  }
});

it("ends with timeout when the deadline passed while the engine was stopped", async () => {
  const { engine, home, close } = await setup(45, 3);
  let restarted: Engine | undefined;
  let closed: boolean = false;
  try {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const id: string = await engine.createJob("demo", { title: "Check a preview", request: "Wait for it" });
    await until(() => scheduled(engine, id)[0]);
    await close();
    closed = true;
    await vi.advanceTimersByTimeAsync(46_000);
    restarted = await Engine.start({ home, templates: join(home, "..", "templates") });
    const reopened: Engine = restarted;
    await advanceUntil(() => reopened.findJob(id).job.state === "failed");
    expect(attempts(reopened, id).map(({ end_reason }) => end_reason)).toEqual(["pending"]);
    expect(outcomes(reopened, id)).toEqual([[id + "/check#0", "timeout"], [id + "/expired#0", "success"]]);
  } finally {
    vi.useRealTimers();
    if (restarted) await restarted.shutdown();
    if (!closed) await close();
  }
});
