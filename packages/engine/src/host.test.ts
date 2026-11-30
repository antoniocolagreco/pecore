import { EventEmitter } from "node:events";
import { cp, mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient, Node, Recipe } from "@pecore/schemas";
import type { EngineMessage, MainMessage } from "@pecore/schemas";
import { createProjectWithRecipes } from "../test/project";
import { shippedTemplates, tempDir } from "../test/tmp";
import { until } from "../test/forge-project";
import { host } from "./host";

function fakePort() {
  const fromMain = new EventEmitter();
  const sent: EngineMessage[] = [];
  return {
    sent,
    port: { postMessage: (m: EngineMessage) => sent.push(m), on: (_: "message", fn: (e: { data: unknown }) => void) => fromMain.on("message", fn) },
    send: (m: MainMessage) => fromMain.emit("message", { data: m }),
  };
}

async function resources() {
  const dir = await tempDir();
  await cp(shippedTemplates, join(dir, "templates"), { recursive: true });
  await mkdir(join(dir, "connectors"));
  await mkdir(join(dir, "adapters"));
  await writeFile(join(dir, "adapters.json"), JSON.stringify({ adapters: {} }));
  return dir;
}

beforeEach(async () => {
  const home: string = await tempDir();
  const bin: string = join(home, "bin");
  await mkdir(bin);
  await Promise.all(["gh", "glab", "aws", "docker", "podman", "getent"].map((name) =>
    writeFile(join(bin, name), "#!/bin/sh\nexit 1\n", { mode: 0o700 })));
  vi.stubEnv("HOME", home);
  vi.stubEnv("PATH", `${bin}:${process.env.PATH ?? ""}`);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("engine host over parentPort", () => {
  it("creates PECORE_HOME with mode 0700, sends ready with the API port and token, answers active?, and shuts down", async () => {
    const { port, sent, send } = fakePort();
    const home = join(await tempDir(), "home");
    const started = await host(port, { home, resources: await resources(), version: "1.2.3" });
    expect(started).not.toBeNull();
    expect((await stat(home)).mode & 0o777).toBe(0o700);
    const ready = sent.find((m) => m.type === "ready");
    expect(ready).toMatchObject({ type: "ready", port: expect.any(Number), token: expect.any(String) });
    const call = apiClient({ port: started!.api.port, token: started!.api.token });
    expect(await call("getStatus")).toMatchObject({ version: "1.2.3" });
    send({ type: "active?" });
    expect(sent.filter((m) => m.type === "active")).toEqual([{ type: "active", jobs: 0 }]);
    send({ type: "shutdown" });
    await until(() => sent.some((m) => m.type === "shutdown.done"));
    await expect(stat(join(home, "run", "api.json"))).rejects.toThrow();
  });

  it("does not count a job waiting between periodic checks as active", async () => {
    const { port, sent, send } = fakePort();
    const started = await host(port, { home: join(await tempDir(), "home"), resources: await resources(), version: "1" });
    const engine = started!.engine;
    engine.catalog.saveNode(Node.parse({
      name: "wait-check", description: "Check readiness", kind: "command",
      script: "exit 3", filesAccess: "read", timeoutSec: 5,
      outcomes: ["success"], wait: { intervalSec: 30, timeoutSec: 300 },
      outcomeRules: [{ exitCode: 3, outcome: "pending" }, { exitCode: 0, outcome: "success" }],
    }));
    engine.catalog.saveRecipe(Recipe.parse({
      name: "wait", description: "Wait for readiness", start: "check",
      nodes: { check: { use: "wait-check" } },
      ends: [{ from: "check", on: "success", result: "succeeded" }, { from: "check", on: "timeout", result: "failed" }],
    }));
    await createProjectWithRecipes(engine, { id: "demo", name: "Demo", repo: null }, ["wait"]);
    const id: string = await engine.createJob("demo", { title: "Wait for readiness", request: "Wait" });
    await until(() => engine.findJob(id).job.waiting_reason === "node_wait");
    send({ type: "active?" });
    expect(sent.filter((m) => m.type === "active")).toEqual([{ type: "active", jobs: 0 }]);
    send({ type: "shutdown" });
    await until(() => sent.some((m) => m.type === "shutdown.done"));
  });

  it("routes the admin prompt through the main process and reports its failure", async () => {
    const { port, sent, send } = fakePort();
    const started = await host(port, { home: join(await tempDir(), "home"), resources: await resources(), version: "1" });
    const result = started!.engine.setProtectedMode(false, true).catch((e: Error) => e.message);
    const admin = await until(() => sent.find((m): m is Extract<EngineMessage, { type: "admin" }> => m.type === "admin"));
    expect(admin.script).toContain("pecore-agent");
    send({ type: "admin.result", id: admin.id, ok: false, error: "dismissed" });
    expect(await result).toBe("dismissed");
    expect(started!.engine.global().settings.protectedMode).toBe(false);
    send({ type: "shutdown" });
    await until(() => sent.some((m) => m.type === "shutdown.done"));
  });

  it("sends error when the engine cannot start", async () => {
    const { port, sent } = fakePort();
    const home = join(await tempDir(), "home");
    await mkdir(home, { recursive: true });
    await writeFile(join(home, "chats.db"), "invalid SQLite database");
    expect(await host(port, { home, resources: await resources(), version: "1" })).toBeNull();
    expect(sent).toEqual([{ type: "error", message: expect.any(String) }]);
  });
});
