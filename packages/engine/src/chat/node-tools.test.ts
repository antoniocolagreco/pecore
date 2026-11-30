import { commandFilesAccessNote, Node } from "@pecore/schemas";
import type { ForgeAccount } from "@pecore/schemas";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi, afterEach } from "vitest";
import { apiProject } from "../../test/api-project";
import * as repository from "../runners/repository";
import { appUser } from "../runners/process";
import { workdirOf } from "../workdir/worktrees";
import { gitWork, gitWorkResult } from "../workdir/git-as";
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

it("rejects a chat Read whose sha output accompanies a branch change", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    const branch: string = (await gitWork(appUser, workdir, ["symbolic-ref", "--short", "HEAD"])).trim();
    saveAccountCommand(t, "chat-read-branch-sha", "read", "git checkout -q -b other; git rev-parse HEAD", {
      outputs: { success: "sha" }, outputRules: { success: { stdoutLastLine: "sha" } },
    });
    await expect(callNodeTool(t.engine, "demo", "chat-read-branch-sha", { jobId: job })).rejects.toThrow("READ_ONLY_VIOLATION");
    expect((await gitWork(appUser, workdir, ["symbolic-ref", "--short", "HEAD"])).trim()).toBe(branch);
  } finally {
    await t.close();
  }
}, 30_000);

it("aborts a rebase started by a chat Read", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    const branch: string = (await gitWork(appUser, workdir, ["symbolic-ref", "--short", "HEAD"])).trim();
    const rebase: string = (await gitWork(appUser, workdir, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-merge"])).trim();
    saveAccountCommand(t, "chat-read-rebase", "read", [
      'branch=$(git symbolic-ref --short HEAD)',
      'git checkout -q -b rebase-read',
      'printf "side\\n" > rebase.txt',
      'git add rebase.txt',
      'git commit -q -m side',
      'git checkout -q "$branch"',
      'printf "base\\n" > rebase.txt',
      'git add rebase.txt',
      'git commit -q -m base',
      'git rebase rebase-read || true',
    ].join("; "));
    await expect(callNodeTool(t.engine, "demo", "chat-read-rebase", { jobId: job })).rejects.toThrow("READ_ONLY_VIOLATION");
    expect((await gitWork(appUser, workdir, ["symbolic-ref", "--short", "HEAD"])).trim()).toBe(branch);
    expect(existsSync(rebase)).toBe(false);
  } finally {
    await t.close();
  }
}, 30_000);

it("does not delete a pre-existing untracked file when a chat Read adds an ignore rule for it", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    await writeFile(join(workdir, "existing.txt"), "keep\n");
    saveAccountCommand(t, "chat-read-ignore-old", "read", "printf 'existing.txt\\n' > .gitignore");
    await expect(callNodeTool(t.engine, "demo", "chat-read-ignore-old", { jobId: job })).rejects.toThrow("READ_ONLY_VIOLATION");
    expect(await readFile(join(workdir, "existing.txt"), "utf8")).toBe("keep\n");
  } finally {
    await t.close();
  }
}, 30_000);

it("restores a modified file inside an existing ignored directory", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    await writeFile(join(workdir, ".gitignore"), ".cache/\n");
    await mkdir(join(workdir, ".cache"));
    await writeFile(join(workdir, ".cache", "value"), "original\n");
    saveAccountCommand(t, "chat-read-ignored-dir", "read", "printf 'changed\\n' > .cache/value");
    await expect(callNodeTool(t.engine, "demo", "chat-read-ignored-dir", { jobId: job })).rejects.toThrow("READ_ONLY_VIOLATION");
    expect(await readFile(join(workdir, ".cache", "value"), "utf8")).toBe("original\n");
  } finally {
    await t.close();
  }
}, 30_000);

it("restores a deleted file inside an existing ignored directory", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    await writeFile(join(workdir, ".gitignore"), ".cache/\n");
    await mkdir(join(workdir, ".cache"));
    await writeFile(join(workdir, ".cache", "value"), "original\n");
    saveAccountCommand(t, "chat-read-ignored-delete", "read", "rm .cache/value");
    await expect(callNodeTool(t.engine, "demo", "chat-read-ignored-delete", { jobId: job })).rejects.toThrow("READ_ONLY_VIOLATION");
    expect(await readFile(join(workdir, ".cache", "value"), "utf8")).toBe("original\n");
  } finally {
    await t.close();
  }
}, 30_000);

it("removes a new file inside an existing ignored directory", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    await writeFile(join(workdir, ".gitignore"), ".cache/\n");
    await mkdir(join(workdir, ".cache"));
    saveAccountCommand(t, "chat-read-ignored-new", "read", "printf 'new\\n' > .cache/new.txt");
    await expect(callNodeTool(t.engine, "demo", "chat-read-ignored-new", { jobId: job })).rejects.toThrow("READ_ONLY_VIOLATION");
    expect(existsSync(join(workdir, ".cache", "new.txt"))).toBe(false);
  } finally {
    await t.close();
  }
}, 30_000);

it("restores a tag created by a chat Read", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    saveAccountCommand(t, "chat-read-tag", "read", "git update-ref refs/tags/read-tag HEAD");
    await expect(callNodeTool(t.engine, "demo", "chat-read-tag", { jobId: job })).rejects.toThrow("READ_ONLY_VIOLATION");
    expect((await gitWorkResult(appUser, workdir, ["rev-parse", "-q", "--verify", "refs/tags/read-tag"])).code).not.toBe(0);
  } finally {
    await t.close();
  }
}, 30_000);

it("restores a hook created by a chat Read", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    const common: string = (await gitWork(appUser, workdir, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
    const hook: string = join(common, "hooks", "pre-commit");
    saveAccountCommand(t, "chat-read-hook", "read", "h=$(git rev-parse --path-format=absolute --git-common-dir)/hooks/pre-commit; mkdir -p \"$(dirname \"$h\")\"; printf '#!/bin/sh\\n' > \"$h\"");
    await expect(callNodeTool(t.engine, "demo", "chat-read-hook", { jobId: job })).rejects.toThrow("READ_ONLY_VIOLATION");
    expect(existsSync(hook)).toBe(false);
  } finally {
    await t.close();
  }
}, 30_000);

it("restores local Git config changed by a chat Read", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    await gitWork(appUser, workdir, ["config", "--local", "user.name", "Before"]);
    saveAccountCommand(t, "chat-read-config", "read", "git config --local user.name After");
    await expect(callNodeTool(t.engine, "demo", "chat-read-config", { jobId: job })).rejects.toThrow("READ_ONLY_VIOLATION");
    expect((await gitWork(appUser, workdir, ["config", "--local", "--get", "user.name"])).trim()).toBe("Before");
  } finally {
    await t.close();
  }
}, 30_000);

it("restores staged changes after a chat Read changes the index", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    await gitWork(appUser, workdir, ["add", "hello.txt"]);
    const staged: string = (await gitWork(appUser, workdir, ["diff", "--cached", "--name-only"])).trim();
    expect(staged).toContain("hello.txt");
    saveAccountCommand(t, "chat-read-index", "read", "git reset -q");
    await expect(callNodeTool(t.engine, "demo", "chat-read-index", { jobId: job })).rejects.toThrow("READ_ONLY_VIOLATION");
    expect((await gitWork(appUser, workdir, ["diff", "--cached", "--name-only"])).trim()).toBe(staged);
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

it("reports a truncated diff when a failed Write chat run is large", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    saveAccountCommand(t, "chat-write-large-failed", "write", "head -c 250000 /dev/zero | tr '\\0' x > big.txt; exit 1", {
      outcomes: ["success", "failure"], failOutcomes: ["failure"],
      outcomeRules: [{ exitCode: 0, outcome: "success" }, { exitCode: 1, outcome: "failure" }],
    });
    const error: unknown = await approve(t, "chat-write-large-failed", job).catch((value: unknown) => value);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error & { diffTruncated?: boolean }).diffTruncated).toBe(true);
  } finally {
    await t.close();
  }
}, 30_000);
