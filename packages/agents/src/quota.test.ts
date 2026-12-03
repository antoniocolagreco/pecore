import { PassThrough } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readQuota } from "./quota";
import { claudeCodeReader } from "./readers/claude-code";
import { codexReader } from "./readers/codex";
import { readerFor } from "./readers";
import { fixturesDir, login, readFixture, replaySpawn, resolved } from "../test/helpers";
import type { Spawn } from "./types";

it("Claude keeps a year-less reset as text and formats a complete timestamp", () => {
  expect(claudeCodeReader.quota!("**5-hour limit** — **38%** · Resets Nov 18, 15:40")).toEqual([
    { kind: "five_hour", usedPercent: 38, resetsAt: null, resetText: "Nov 18, 15:40" },
  ]);
  expect(claudeCodeReader.quota!("**5-hour limit** — **38%** · Resets Nov 18, 2026, 15:40")).toEqual([
    expect.objectContaining({ kind: "five_hour", usedPercent: 38, resetsAt: expect.any(Number) }),
  ]);
});

it("Claude ignores model-scoped weekly windows", () => {
  expect(claudeCodeReader.quota!("**Weekly · Opus** — **91%** · Resets Nov 24, 08:00")).toEqual([]);
});

it("Codex reads only the codex group and leaves its missing window unavailable", () => {
  const text = [
    "**codex 5h limit:** 80% left (resets 15:40)",
    "**other Weekly limit:** 20% left",
  ].join("\n");
  expect(codexReader.quota!(text)).toEqual([
    { kind: "five_hour", usedPercent: 20, resetsAt: null, resetText: "15:40" },
  ]);
});

it("Codex reports no quota when the codex group is absent", () => {
  const text = [
    "**other 5h limit:** 80% left (resets 15:40)",
    "**other Weekly limit:** 20% left",
  ].join("\n");
  expect(codexReader.quota!(text)).toEqual([]);
});

it("only Claude and Codex expose a quota reader", () => {
  expect(readerFor("opencode").quota).toBeUndefined();
  expect(readerFor("pi").quota).toBeUndefined();
});

it("does not open a session for a connector without a quota command", async () => {
  const spawn: Spawn = async () => { throw new Error("must not spawn"); };
  expect(await readQuota({ connector: resolved({ quotaCommand: null }), login, spawn, cwd: "/tmp" })).toBeNull();
});

it("reads the windows from the turn metadata when the command text carries none", async () => {
  const spawn: Spawn = replaySpawn(readFixture(join(fixturesDir, "claude-code", "quota-meta.synthetic.jsonl")));
  const windows = await readQuota({ connector: resolved({ quotaCommand: "/usage", reader: "claude-code" }), login, spawn, cwd: "/tmp" });
  expect(windows).toEqual([
    { kind: "five_hour", usedPercent: 38, resetsAt: 1764000000000, resetText: null },
    { kind: "weekly", usedPercent: 61, resetsAt: 1765000000000, resetText: null },
  ]);
});

it("times out while opening the ACP session", async () => {
  const spawn: Spawn = async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let resolveExit!: (value: { code: number | null; signal: string | null }) => void;
    const exited = new Promise<{ code: number | null; signal: string | null }>((resolve) => (resolveExit = resolve));
    let buffer: string = "";
    stdin.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const message = JSON.parse(buffer.slice(0, newline)) as { id?: number; method?: string };
        buffer = buffer.slice(newline + 1);
        setTimeout(() => {
          if (message.method === "initialize") {
            stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: 1, agentCapabilities: {} } }) + "\n");
          } else if (message.method === "session/new") {
            stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { sessionId: "late" } }) + "\n");
          }
        }, 50);
      }
    });
    stdin.on("finish", () => resolveExit({ code: 0, signal: null }));
    return { stdin, stdout, stderr, pgid: 1, exited, stop: async () => resolveExit({ code: 0, signal: null }) };
  };
  await expect(readQuota({ connector: resolved({ quotaCommand: "/usage" }), login, spawn, cwd: "/tmp", timeoutMs: 10 }))
    .rejects.toThrow("quota read timed out");
  await delay(120);
});
