import { commandFilesAccessNote, Node } from "@pecore/schemas";
import type { ForgeAccount } from "@pecore/schemas";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { apiProject } from "../../test/api-project";
import { workdirOf } from "../workdir/worktrees";
import { callNodeTool, NodeProposal, runApprovedNode } from "./node-tools";

async function waitingJob(t: Awaited<ReturnType<typeof apiProject>>): Promise<string> {
  const { ctx, executor } = t.engine.project("demo");
  const job: string = await t.engine.createJob("demo", { title: "Chat files", request: "Use the job files", recipe: "reviewed" });
  await expect.poll(() => executor.job(job).state, { timeout: 10_000 }).toBe("waiting");
  expect(existsSync(workdirOf(ctx.dir, job))).toBe(true);
  return job;
}

function saveAccountCommand(t: Awaited<ReturnType<typeof apiProject>>, name: string, filesAccess: "read" | "write", script: string): ForgeAccount {
  const account: ForgeAccount = {
    id: "git-account", kind: "forge", forge: "git", host: "git.example.com", tool: "git", user: "",
    author: { name: "Test", email: "test@example.com" },
  };
  t.engine.project("demo").ctx.forgeAccount = (id: string) => id === account.id ? account : undefined;
  t.engine.catalog.saveNode(Node.parse({
    name, description: "Use the job files", kind: "command", account: account.id, readOnly: true,
    filesAccess, script, timeoutSec: 30, outcomes: ["success"],
    outcomeRules: [{ exitCode: 0, outcome: "success" }],
  }));
  return account;
}

it("rejects a chat node whose periodic check is still pending", async () => {
  const { engine, close } = await apiProject();
  try {
    const account: ForgeAccount = {
      id: "git-account", kind: "forge", forge: "git", host: "git.example.com", tool: "git", user: "",
      author: { name: "Test", email: "test@example.com" },
    };
    engine.project("demo").ctx.forgeAccount = (id: string) => id === account.id ? account : undefined;
    engine.catalog.saveNode(Node.parse({
      name: "wait-for-tests", description: "Wait for the tests to finish", kind: "command", account: account.id,
      readOnly: true, script: "exit 75", filesAccess: "none", timeoutSec: 30,
      wait: { intervalSec: 30, timeoutSec: 300 },
      outcomes: ["success", "failure"], failOutcomes: ["failure"],
      outcomeRules: [{ exitCode: 75, outcome: "pending" }, { exitCode: "other", outcome: "failure" }],
    }));
    await expect(callNodeTool(engine, "demo", "wait-for-tests", {}))
      .rejects.toThrow("wait-for-tests is still pending. Run it again when the check finishes, or use it in a job.");
  } finally {
    await close();
  }
}, 15000);

it.each(["read", "write"] as const)("refuses an account node with Files Access %s in protected mode", async (filesAccess) => {
  const { engine, close } = await apiProject();
  try {
    const account: ForgeAccount = {
      id: "git-account", kind: "forge", forge: "git", host: "git.example.com", tool: "git", user: "",
      author: { name: "Test", email: "test@example.com" },
    };
    const { ctx } = engine.project("demo");
    ctx.forgeAccount = (id: string) => id === account.id ? account : undefined;
    engine.catalog.saveNode(Node.parse({
      name: "read-files", description: "Read the job files with an account", kind: "command", account: account.id,
      filesAccess, script: "true", timeoutSec: 30,
      outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
    }));
    const entry = engine.catalog.chatNode("read-files")!;
    expect(engine.catalog.approveChatNode("read-files", entry.hash)).toBe(true);
    const global = engine.global();
    vi.spyOn(engine, "global").mockReturnValue({ ...global, settings: { ...global.settings, protectedMode: true } });
    await expect(callNodeTool(engine, "demo", "read-files", {})).rejects.toThrow(commandFilesAccessNote);
  } finally {
    await close();
  }
});

it("restores a chat command that changes files with Files Access Read", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    saveAccountCommand(t, "chat-read", "read", "printf 'changed\\n' > chat-read.txt");
    const file: string = join(workdirOf(t.engine.project("demo").ctx.dir, job), "chat-read.txt");
    await expect(callNodeTool(t.engine, "demo", "chat-read", { jobId: job })).rejects.toThrow("READ_ONLY_VIOLATION");
    expect(existsSync(file)).toBe(false);
  } finally {
    await t.close();
  }
}, 30_000);

it("restores a failed chat command that changes files with Files Access Read", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    saveAccountCommand(t, "chat-read-failed", "read", "printf 'changed\\n' > chat-read-failed.txt; exit 1");
    const file: string = join(workdirOf(t.engine.project("demo").ctx.dir, job), "chat-read-failed.txt");
    await expect(callNodeTool(t.engine, "demo", "chat-read-failed", { jobId: job })).rejects.toThrow("READ_ONLY_VIOLATION");
    expect(existsSync(file)).toBe(false);
  } finally {
    await t.close();
  }
}, 30_000);

it("confirms a chat command with Files Access Write even when Allow writes is off and returns its diff", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    saveAccountCommand(t, "chat-write", "write", "printf 'changed\\n' > chat-write.txt");
    const proposed = await callNodeTool(t.engine, "demo", "chat-write", { jobId: job });
    expect(proposed.value).toEqual({ state: "awaiting_answer" });
    const proposal = NodeProposal.parse("nodeProposal" in proposed.target ? proposed.target.nodeProposal : null);
    const result = await runApprovedNode(t.engine, proposal) as { diff?: string };
    expect(result.diff).toContain("chat-write.txt");
  } finally {
    await t.close();
  }
}, 30_000);
