import { Node } from "@pecore/schemas";
import type { ForgeAccount } from "@pecore/schemas";
import { existsSync } from "node:fs";
import { lstat, mkdir, readFile, readdir, readlink, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi, afterEach } from "vitest";
import { apiProject } from "../../test/api-project";
import * as repository from "../runners/repository";
import { workdirOf } from "../workdir/worktrees";
import { gitWork, gitWorkResult } from "../workdir/git-as";
import { callNodeTool, listNodeTools, NodeProposal, runApprovedNode } from "./node-tools";

afterEach(() => vi.restoreAllMocks());

async function waitingJob(t: Awaited<ReturnType<typeof apiProject>>): Promise<string> {
  const { ctx, executor } = t.engine.project("demo");
  const job: string = await t.engine.createJob("demo", { title: "Chat files", request: "Use the job files", workflow: "reviewed" });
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
    name, description: "Use the job files", kind: "command", account: account.id,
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
      name: "wait-for-tests", description: "Wait for the tests to finish", kind: "command", account: account.id, script: "exit 75", filesAccess: "none", timeoutSec: 30,
      wait: { intervalSec: 30, timeoutSec: 300 },
      outcomes: ["success", "failure"], failOutcomes: ["failure"],
      outcomeRules: [{ exitCode: 75, outcome: "pending" }, { exitCode: "other", outcome: "failure" }],
    }));
    const proposed = await callNodeTool(engine, "demo", "wait-for-tests", {});
    expect(proposed.value).toEqual({ state: "awaiting_answer" });
    const proposal = NodeProposal.parse("nodeProposal" in proposed.target ? proposed.target.nodeProposal : null);
    await expect(runApprovedNode(engine, proposal))
      .rejects.toThrow("wait-for-tests is still pending. Run it again when the check finishes, or use it in a job.");
  } finally {
    await close();
  }
}, 15000);


it("uses confirmation copy that matches Files Access", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    saveAccountCommand(t, "chat-read-copy", "read", "true");
    saveAccountCommand(t, "chat-write-copy", "write", "true");
    const read = await callNodeTool(t.engine, "demo", "chat-read-copy", { jobId: job });
    const write = await callNodeTool(t.engine, "demo", "chat-write-copy", { jobId: job });
    expect(JSON.stringify(read.target)).toContain("Run this node with the project account?");
    expect(JSON.stringify(read.target)).not.toContain("make the change shown below");
    expect(JSON.stringify(write.target)).toContain("Allow this node to make the change shown below?");
  } finally {
    await t.close();
  }
});

it("restores a chat command that changes files with Files Access Read", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    saveAccountCommand(t, "chat-read", "read", "printf 'changed\\n' > chat-read.txt");
    const file: string = join(workdirOf(t.engine.project("demo").ctx.dir, job), "chat-read.txt");
    await expect(approve(t, "chat-read", job)).rejects.toThrow("READ_ONLY_VIOLATION");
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
    await expect(approve(t, "chat-read-failed", job)).rejects.toThrow("READ_ONLY_VIOLATION");
    expect(existsSync(file)).toBe(false);
  } finally {
    await t.close();
  }
}, 30_000);

it("confirms a chat command with Files Access Write and returns its diff", async () => {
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

it("rejects a chat Read that moves Git HEAD and restores it", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    const head: string = (await gitWork(workdir, ["rev-parse", "HEAD"])).trim();
    saveAccountCommand(t, "chat-read-git", "read", "git commit --allow-empty -q -m changed");
    await expect(approve(t, "chat-read-git", job)).rejects.toThrow("READ_ONLY_VIOLATION");
    expect((await gitWork(workdir, ["rev-parse", "HEAD"])).trim()).toBe(head);
  } finally {
    await t.close();
  }
}, 30_000);

it("reports a failed restore when a chat Read deletes .git", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    saveAccountCommand(t, "chat-read-git-deleted", "read", "rm -rf .git");
    await expect(approve(t, "chat-read-git-deleted", job)).rejects.toThrow("READ_ONLY_VIOLATION");
  } finally {
    await t.close();
  }
}, 30_000);

it("reports a failed restore when a chat Read replaces the Git directory", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    const gitDir: string = (await gitWork(workdir, ["rev-parse", "--path-format=absolute", "--git-dir"])).trim();
    saveAccountCommand(t, "chat-read-git-replaced", "read",
      "d=$(git rev-parse --path-format=absolute --git-dir); rm -rf \"$d\"; mkdir \"$d\"; printf 'keep\\n' > \"$d/keep\"");
    await expect(approve(t, "chat-read-git-replaced", job))
      .rejects.toThrow(/READ_ONLY_VIOLATION[\s\S]*Restore failed: The Git directory[\s\S]*was replaced; it was left untouched and its changes were not restored\./);
    expect(await readFile(join(gitDir, "keep"), "utf8")).toBe("keep\n");
    expect(await readdir(gitDir)).toEqual(["keep"]);
  } finally {
    await t.close();
  }
}, 30_000);

it("reports a failed restore when a Read changes a replacement Git directory", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    const gitDir: string = (await gitWork(workdir, ["rev-parse", "--path-format=absolute", "--git-dir"])).trim();
    saveAccountCommand(t, "chat-read-git-copied", "read",
      "d=$(git rev-parse --path-format=absolute --git-dir); cp -a \"$d\" \"$d-copy\"; rm -rf \"$d\"; mv \"$d-copy\" \"$d\"; printf 'keep\\n' > \"$d/keep\"");
    const failure: unknown = await approve(t, "chat-read-git-copied", job).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain("READ_ONLY_VIOLATION");
    expect((failure as Error).message).toContain("is marked read-only. Restore failed: The Git directory");
    expect((failure as Error).message).toContain("was replaced; it was left untouched and its changes were not restored.");
    expect(await readFile(join(gitDir, "keep"), "utf8")).toBe("keep\n");
  } finally {
    await t.close();
  }
}, 30_000);

it("reports a failed restore when a failed write changed the Git directory", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    const gitDir: string = (await gitWork(workdir, ["rev-parse", "--path-format=absolute", "--git-dir"])).trim();
    saveAccountCommand(t, "chat-write-git-replaced", "write",
      "d=$(git rev-parse --path-format=absolute --git-dir); cp -a \"$d\" \"$d-copy\"; rm -rf \"$d\"; mv \"$d-copy\" \"$d\"; printf 'keep\\n' > \"$d/keep\"; printf 'changed\\n' > failed.txt; exit 1",
      {
        outcomes: ["success", "failure"], failOutcomes: ["failure"],
        outcomeRules: [{ exitCode: 0, outcome: "success" }, { exitCode: 1, outcome: "failure" }],
      });
    const failure: unknown = await approve(t, "chat-write-git-replaced", job).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain("did not complete");
    expect((failure as Error).message).toContain("Restore failed: The Git directory");
    expect((failure as Error).message).toContain("was replaced; it was left untouched and its changes were not restored.");
    expect(await readFile(join(gitDir, "keep"), "utf8")).toBe("keep\n");
    expect(await readFile(join(workdir, "failed.txt"), "utf8")).toBe("changed\n");
  } finally {
    await t.close();
  }
}, 30_000);

it("does not report changes restored when the diff fails and restore is refused", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    const gitDir: string = (await gitWork(workdir, ["rev-parse", "--path-format=absolute", "--git-dir"])).trim();
    saveAccountCommand(t, "chat-write-git-bare", "write",
      "d=$(git rev-parse --path-format=absolute --git-dir); rm -rf \"$d\"; git init -q --bare \"$d\"; git --git-dir=\"$d\" config core.bare false; printf 'keep\\n' > \"$d/keep\"; printf 'changed\\n' > changed.txt");
    const failure: unknown = await approve(t, "chat-write-git-bare", job).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain("The diff could not be read");
    expect((failure as Error).message).toContain("changes were not restored");
    expect((failure as Error).message).toContain("Restore failed: The Git directory");
    expect((failure as Error).message).toContain("was replaced; it was left untouched and its changes were not restored.");
    expect((failure as Error).message).not.toContain("changes were restored.");
    expect(await readFile(join(gitDir, "keep"), "utf8")).toBe("keep\n");
    expect(await readFile(join(workdir, "changed.txt"), "utf8")).toBe("changed\n");
  } finally {
    await t.close();
  }
}, 30_000);

it("rejects a chat Read whose sha output accompanies a branch change", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    const branch: string = (await gitWork(workdir, ["symbolic-ref", "--short", "HEAD"])).trim();
    saveAccountCommand(t, "chat-read-branch-sha", "read", "git checkout -q -b other; git rev-parse HEAD", {
      outputs: { success: "sha" }, outputRules: { success: { stdoutLastLine: "sha" } },
    });
    await expect(approve(t, "chat-read-branch-sha", job)).rejects.toThrow("READ_ONLY_VIOLATION");
    expect((await gitWork(workdir, ["symbolic-ref", "--short", "HEAD"])).trim()).toBe(branch);
  } finally {
    await t.close();
  }
}, 30_000);

it("aborts a rebase started by a chat Read", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    const branch: string = (await gitWork(workdir, ["symbolic-ref", "--short", "HEAD"])).trim();
    const rebase: string = (await gitWork(workdir, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-merge"])).trim();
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
    await expect(approve(t, "chat-read-rebase", job)).rejects.toThrow("READ_ONLY_VIOLATION");
    expect((await gitWork(workdir, ["symbolic-ref", "--short", "HEAD"])).trim()).toBe(branch);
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
    await expect(approve(t, "chat-read-ignore-old", job)).rejects.toThrow("READ_ONLY_VIOLATION");
    expect(await readFile(join(workdir, "existing.txt"), "utf8")).toBe("keep\n");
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
    await expect(approve(t, "chat-read-tag", job)).rejects.toThrow("READ_ONLY_VIOLATION");
    expect((await gitWorkResult(workdir, ["rev-parse", "-q", "--verify", "refs/tags/read-tag"])).code).not.toBe(0);
  } finally {
    await t.close();
  }
}, 30_000);

it("restores a hook created by a chat Read", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    const common: string = (await gitWork(workdir, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
    const hook: string = join(common, "hooks", "pre-commit");
    saveAccountCommand(t, "chat-read-hook", "read", "h=$(git rev-parse --path-format=absolute --git-common-dir)/hooks/pre-commit; mkdir -p \"$(dirname \"$h\")\"; printf '#!/bin/sh\\n' > \"$h\"");
    await expect(approve(t, "chat-read-hook", job)).rejects.toThrow("READ_ONLY_VIOLATION");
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
    await gitWork(workdir, ["config", "--local", "user.name", "Before"]);
    saveAccountCommand(t, "chat-read-config", "read", "git config --local user.name After");
    await expect(approve(t, "chat-read-config", job)).rejects.toThrow("READ_ONLY_VIOLATION");
    expect((await gitWork(workdir, ["config", "--local", "--get", "user.name"])).trim()).toBe("Before");
  } finally {
    await t.close();
  }
}, 30_000);

it("restores a symlinked Git config without writing through it", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    const config: string = (await gitWork(workdir, ["rev-parse", "--path-format=absolute", "--git-path", "config"])).trim();
    const external: string = join(t.home, "external-config");
    await writeFile(external, "outside\n");
    saveAccountCommand(t, "chat-read-config-link", "read", `ln -sf ${JSON.stringify(external)} "$(git rev-parse --path-format=absolute --git-path config)"`);
    await expect(approve(t, "chat-read-config-link", job)).rejects.toThrow("READ_ONLY_VIOLATION");
    expect((await lstat(config)).isSymbolicLink()).toBe(false);
    expect(await readFile(external, "utf8")).toBe("outside\n");
  } finally {
    await t.close();
  }
}, 30_000);

it("removes a symlink hook without writing through it", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    const common: string = (await gitWork(workdir, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
    const hook: string = join(common, "hooks", "pre-commit");
    const external: string = join(t.home, "external-hook");
    await writeFile(external, "#!/bin/sh\n");
    saveAccountCommand(t, "chat-read-hook-link", "read", `h=$(git rev-parse --path-format=absolute --git-common-dir)/hooks/pre-commit; mkdir -p "$(dirname "$h")"; ln -sf ${JSON.stringify(external)} "$h"`);
    await expect(approve(t, "chat-read-hook-link", job)).rejects.toThrow("READ_ONLY_VIOLATION");
    expect(existsSync(hook)).toBe(false);
    expect(await readFile(external, "utf8")).toBe("#!/bin/sh\n");
  } finally {
    await t.close();
  }
}, 30_000);

it("restores a symlinked hooks directory", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    const common: string = (await gitWork(workdir, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
    const hooks: string = join(common, "hooks");
    const external: string = join(t.home, "external-hooks");
    await mkdir(external);
    await writeFile(join(external, "pre-commit"), "#!/bin/sh\n");
    saveAccountCommand(t, "chat-read-hooks-link", "read", `h=$(git rev-parse --path-format=absolute --git-common-dir)/hooks; rm -rf "$h"; ln -s ${JSON.stringify(external)} "$h"`);
    await expect(approve(t, "chat-read-hooks-link", job)).rejects.toThrow("READ_ONLY_VIOLATION");
    expect((await lstat(hooks)).isSymbolicLink()).toBe(false);
    expect(await readFile(join(external, "pre-commit"), "utf8")).toBe("#!/bin/sh\n");
  } finally {
    await t.close();
  }
}, 30_000);

it("restores a symlinked .git entry without writing through it", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    const gitEntry: string = join(workdir, ".git");
    const before: string = await readFile(gitEntry, "utf8");
    const external: string = join(t.home, "external-git");
    await mkdir(external);
    await writeFile(join(external, "keep"), "outside\n");
    saveAccountCommand(t, "chat-read-git-link", "read", `rm -f .git; ln -s ${JSON.stringify(external)} .git`);
    await expect(approve(t, "chat-read-git-link", job)).rejects.toThrow("READ_ONLY_VIOLATION");
    expect((await lstat(gitEntry)).isSymbolicLink()).toBe(false);
    expect(await readFile(gitEntry, "utf8")).toBe(before);
    expect(await readFile(join(external, "keep"), "utf8")).toBe("outside\n");
  } finally {
    await t.close();
  }
}, 30_000);

it.each(["file", "link", "missing"] as const)("refuses to restore through a symlinked parent for a %s hook target", async (target) => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    await writeFile(join(workdir, ".gitignore"), "sub/\n");
    await mkdir(join(workdir, "sub", ".githooks"), { recursive: true });
    if (target === "file") await writeFile(join(workdir, "sub", ".githooks", "pre-commit"), "#!/bin/sh\n");
    if (target === "link") await symlink("target ", join(workdir, "sub", ".githooks", "pre-commit"));
    await gitWork(workdir, ["config", "--local", "core.hooksPath", "sub/.githooks"]);
    const external: string = join(t.home, `external-parent-${target}`);
    await mkdir(external);
    if (target !== "missing") await mkdir(join(external, ".githooks"));
    if (target === "file") await writeFile(join(external, ".githooks", "pre-commit"), "changed\n");
    if (target === "link") await symlink("other", join(external, ".githooks", "pre-commit"));
    saveAccountCommand(t, "chat-read-parent-link", "read", `rm -rf sub; ln -s ${JSON.stringify(external)} sub`);
    await expect(approve(t, "chat-read-parent-link", job)).rejects.toThrow("READ_ONLY_VIOLATION");
    if (target === "file") expect(await readFile(join(external, ".githooks", "pre-commit"), "utf8")).toBe("changed\n");
    if (target === "link") expect(await readlink(join(external, ".githooks", "pre-commit"))).toBe("other");
    if (target === "missing") expect(existsSync(join(external, ".githooks"))).toBe(false);
    expect((await lstat(join(workdir, "sub"))).isSymbolicLink()).toBe(true);
  } finally {
    await t.close();
  }
}, 30_000);

it("keeps whitespace in a symlink target when restoring", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    await writeFile(join(workdir, ".gitignore"), ".githooks/\n");
    await mkdir(join(workdir, ".githooks"));
    await gitWork(workdir, ["config", "--local", "core.hooksPath", ".githooks"]);
    const hook: string = join(workdir, ".githooks", "pre-commit");
    await symlink("target ", hook);
    saveAccountCommand(t, "chat-read-link-space", "read", "ln -sfn target .githooks/pre-commit");
    await expect(approve(t, "chat-read-link-space", job)).rejects.toThrow("READ_ONLY_VIOLATION");
    expect(await readlink(hook)).toBe("target ");
  } finally {
    await t.close();
  }
}, 30_000);

it("restores assume-unchanged and skip-worktree index flags", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    await gitWork(workdir, ["add", "hello.txt"]);
    await gitWork(workdir, ["update-index", "--assume-unchanged", "--", "hello.txt"]);
    await gitWork(workdir, ["update-index", "--skip-worktree", "--", "hello.txt"]);
    const before: string = (await gitWork(workdir, ["ls-files", "-v", "--", "hello.txt"])).trim();
    saveAccountCommand(t, "chat-read-index-flags", "read", "git update-index --no-assume-unchanged -- hello.txt; git update-index --no-skip-worktree -- hello.txt");
    await expect(approve(t, "chat-read-index-flags", job)).rejects.toThrow("READ_ONLY_VIOLATION");
    expect((await gitWork(workdir, ["ls-files", "-v", "--", "hello.txt"])).trim()).toBe(before);
  } finally {
    await t.close();
  }
}, 30_000);

it("restores a custom hooks path inside the repository", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    await writeFile(join(workdir, ".gitignore"), ".githooks/\n");
    await gitWork(workdir, ["config", "--local", "core.hooksPath", ".githooks"]);
    saveAccountCommand(t, "chat-read-custom-hooks", "read", "mkdir -p .githooks; printf '#!/bin/sh\\n' > .githooks/pre-commit");
    await expect(approve(t, "chat-read-custom-hooks", job)).rejects.toThrow("READ_ONLY_VIOLATION");
    expect(existsSync(join(workdir, ".githooks", "pre-commit"))).toBe(false);
  } finally {
    await t.close();
  }
}, 30_000);

it("restores a symbolic ref changed by a chat Read", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    const branch: string = (await gitWork(workdir, ["symbolic-ref", "--short", "HEAD"])).trim();
    await gitWork(workdir, ["branch", "other", "HEAD"]);
    await gitWork(workdir, ["symbolic-ref", "refs/remotes/origin/HEAD", `refs/heads/${branch}`]);
    saveAccountCommand(t, "chat-read-symref", "read", "git symbolic-ref refs/remotes/origin/HEAD refs/heads/other");
    await expect(approve(t, "chat-read-symref", job)).rejects.toThrow("READ_ONLY_VIOLATION");
    expect((await gitWork(workdir, ["symbolic-ref", "refs/remotes/origin/HEAD"])).trim()).toBe(`refs/heads/${branch}`);
  } finally {
    await t.close();
  }
}, 30_000);

it("restores staged changes after a chat Read changes the index", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const workdir: string = workdirOf(t.engine.project("demo").ctx.dir, job);
    await gitWork(workdir, ["add", "hello.txt"]);
    const staged: string = (await gitWork(workdir, ["diff", "--cached", "--name-only"])).trim();
    expect(staged).toContain("hello.txt");
    saveAccountCommand(t, "chat-read-index", "read", "git reset -q");
    await expect(approve(t, "chat-read-index", job)).rejects.toThrow("READ_ONLY_VIOLATION");
    expect((await gitWork(workdir, ["diff", "--cached", "--name-only"])).trim()).toBe(staged);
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

it("keeps Git Merge out of chat", async () => {
  const t = await apiProject();
  try {
    const job: string = await waitingJob(t);
    const names = (await listNodeTools(t.engine, "demo")).map(({ name }) => name);
    expect(names).toContain("node_git-push");
    expect(names).not.toContain("node_git-merge");
    await expect(callNodeTool(t.engine, "demo", "git-merge", { jobId: job })).rejects.toThrow("Run Git Merge in a workflow job.");
  } finally {
    await t.close();
  }
}, 30_000);
