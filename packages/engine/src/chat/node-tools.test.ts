import { commandFilesAccessNote, Node } from "@pecore/schemas";
import type { ForgeAccount } from "@pecore/schemas";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi, afterEach } from "vitest";
import { apiProject } from "../../test/api-project";
import * as repository from "../runners/repository";
import { appUser } from "../runners/process";
import { workdirOf } from "../workdir/worktrees";
import { gitWork } from "../workdir/git-as";
import { callNodeTool, NodeProposal, runApprovedNode } from "./node-tools";

afterEach(() => vi.restoreAllMocks());

async function waitingJob(t: Awaited<ReturnType<typeof apiProject>>): Promise<string> {
  const { ctx, executor } = t.engine.project("demo");
  const job: string = await t.engine.createJob("demo", { title: "Chat files", request: "Use the job files", recipe: "reviewed" });
  await expect.poll(() => executor.job(job).state, { timeout: 10_000 }).toBe("waiting");
  expect(existsSync(workdirOf(ctx.dir, job))).toBe(true);
  return job;
}

function saveAccountCommand(t: Awaited<ReturnType<typeof apiProject>>, name: string, filesAccess: "read" | "write", script: string, extra: Record<string, unknown> = {}): ForgeAccount {
  const account: ForgeAccount = {
    id: "git-account", kind: "forge", forge: "git", host: "git.example.com", tool: "git", user: "",
    author: { name: "Test", email: "test@example.com" },
  };
  t.engine.project("demo").ctx.forgeAccount = (id: string) => id === account.id ? account : undefined;
  t.engine.catalog.saveNode(Node.parse({
    name, description: "Use the job files", kind: "command", account: account.id, readOnly: true,
    filesAccess, script, timeoutSec: 30, outcomes: ["success"],
    outcomeRules: [{ exitCode: 0, outcome: "success" }],
    ...extra,
  }));
  return account;
}

async function approve(t: Awaited<ReturnType<typeof apiProject>>, name: string, job: string): Promise<{ diff?: string; diffTruncated?: boolean }> {
  const proposed = await callNodeTool(t.engine, "demo", name, { jobId: job });
  expect(proposed.value).toEqual({ state: "awaiting_answer" });
  const proposal = NodeProposal.parse("nodeProposal" in proposed.target ? proposed.target.nodeProposal : null);
  return await runApprovedNode(t.engine, proposal) as { diff?: string; diffTruncated?: boolean };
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
    const result = await approve(t, "chat-write", job);
    expect(result.diff).toContain("chat-write.txt");
  } finally {
    await t.close();
  }
}, 30_000);

it("redacts account credentials from a chat Write diff", async () => {
  const t = await apiProject();
  try {
    const token: string = "secret-token-value";
    vi.spyOn(repository, "repositoryEnv").mockResolvedValue({ GH_TOKEN: token });
    const job: string = await waitingJob(t);
    saveAccountCommand(t, "chat-write-secret", "write", "printf '%s\\n' \"$GH_TOKEN\" > secret.txt");
    const result = await approve(t, "chat-write-secret", job);
    expect(result.diff).toContain("[redacted]");
    expect(result.diff).not.toContain(token);
  } finally {
    await t.close();
  }
}, 30_000);

it("caps a chat Write diff at the artifact limit", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    saveAccountCommand(t, "chat-write-large", "write", "head -c 250000 /dev/zero | tr '\\0' x > big.txt");
    const result = await approve(t, "chat-write-large", job);
    expect(result.diff).toHaveLength(200_000);
    expect(result.diffTruncated).toBe(true);
  } finally {
    await t.close();
  }
}, 30_000);

it("rejects a chat Read that changes an ignored file and restores it", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    await writeFile(join(workdir, ".gitignore"), "ignored.txt\n");
    saveAccountCommand(t, "chat-read-ignored", "read", "printf 'changed\\n' > ignored.txt");
    await expect(callNodeTool(t.engine, "demo", "chat-read-ignored", { jobId: job })).rejects.toThrow("READ_ONLY_VIOLATION");
    expect(existsSync(join(workdir, "ignored.txt"))).toBe(false);
  } finally {
    await t.close();
  }
}, 30_000);

it("rejects a chat Read that moves Git HEAD and restores it", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    const head: string = (await gitWork(appUser, workdir, ["rev-parse", "HEAD"])).trim();
    saveAccountCommand(t, "chat-read-git", "read", "git commit --allow-empty -q -m changed");
    await expect(callNodeTool(t.engine, "demo", "chat-read-git", { jobId: job })).rejects.toThrow("READ_ONLY_VIOLATION");
    expect((await gitWork(appUser, workdir, ["rev-parse", "HEAD"])).trim()).toBe(head);
  } finally {
    await t.close();
  }
}, 30_000);

it("reports a failed restore when a chat Read deletes .git", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    saveAccountCommand(t, "chat-read-git-deleted", "read", "rm -rf .git");
    await expect(callNodeTool(t.engine, "demo", "chat-read-git-deleted", { jobId: job })).rejects.toThrow("READ_ONLY_VIOLATION");
  } finally {
    await t.close();
  }
}, 30_000);

it("restores a failed Write chat run and includes its diff in the error", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    saveAccountCommand(t, "chat-write-failed", "write", "printf 'changed\\n' > failed.txt; exit 1", {
      outcomes: ["success", "failure"], failOutcomes: ["failure"],
      outcomeRules: [{ exitCode: 0, outcome: "success" }, { exitCode: 1, outcome: "failure" }],
    });
    await expect(approve(t, "chat-write-failed", job)).rejects.toThrow(/did not complete[\s\S]*failed\.txt/);
    expect(existsSync(join(workdir, "failed.txt"))).toBe(false);
  } finally {
    await t.close();
  }
}, 30_000);

it("restores a pending Write chat run and includes its diff in the error", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    saveAccountCommand(t, "chat-write-pending", "write", "printf 'changed\\n' > pending.txt; exit 75", {
      wait: { intervalSec: 30, timeoutSec: 300 }, outcomes: ["success", "failure"], failOutcomes: ["failure"],
      outcomeRules: [{ exitCode: 75, outcome: "pending" }, { exitCode: 0, outcome: "success" }, { exitCode: "other", outcome: "failure" }],
    });
    await expect(approve(t, "chat-write-pending", job)).rejects.toThrow(/still pending[\s\S]*pending\.txt/);
    expect(existsSync(join(workdir, "pending.txt"))).toBe(false);
  } finally {
    await t.close();
  }
}, 30_000);

it("restores an invalid-output Write chat run and includes its diff in the error", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    saveAccountCommand(t, "chat-write-invalid", "write", "printf 'changed\\n' > invalid.txt; printf 'not-a-sha'", {
      outputs: { success: "sha" }, outputRules: { success: { stdoutLastLine: "sha" } },
    });
    await expect(approve(t, "chat-write-invalid", job)).rejects.toThrow(/invalid output[\s\S]*invalid\.txt/);
    expect(existsSync(join(workdir, "invalid.txt"))).toBe(false);
  } finally {
    await t.close();
  }
}, 30_000);
