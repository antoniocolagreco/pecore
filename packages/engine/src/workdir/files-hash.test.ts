import { lstat, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tempDir } from "../../test/tmp";
import { filesHash, deleteScratch, recordGit, restoreState, restoreWorkdir, restoreWorkdirOrDetail, undoInterrupted, workdirState, workdirStateChanged } from "./files-hash";
import { gitWork } from "./git-as";
import { branchHead, createLocalRepo } from "./repo";
import { addWorktree, removeWorktree } from "./worktrees";

async function setup() {
  const project = await tempDir();
  const repo = join(project, "repositories", "repository", "repo.git");
  const base = await createLocalRepo(repo, "main");
  const wd = await addWorktree(project, "repository", "J1", base);
  return { project, repo, base, wd };
}

async function standaloneRepo(): Promise<string> {
  const dir: string = join(await tempDir(), "repo");
  await mkdir(dir);
  await gitWork(dir, ["init", "-q", "-b", "main"]);
  await writeFile(join(dir, "tracked.txt"), "before\n");
  await gitWork(dir, ["add", "-A"]);
  await gitWork(dir, ["commit", "-q", "-m", "Initial commit"]);
  return dir;
}

describe("repo.git", () => {
  it("starts with one empty commit on the base branch and excludes .pecore/", async () => {
    const { repo, base } = await setup();
    expect(await branchHead(repo, "main")).toBe(base);
    expect(await readFile(join(repo, "info", "exclude"), "utf8")).toContain(".pecore/\n");
    expect(await branchHead(repo, "factory/J1")).toBe(base);
  });
});

describe("workdir state", () => {
  it("restores an unchanged Git directory and its state", async () => {
    const wd = await standaloneRepo();
    await writeFile(join(wd, "untracked.txt"), "one\n");
    const before = await workdirState(wd);
    await writeFile(join(wd, "tracked.txt"), "after\n");
    await writeFile(join(wd, "untracked.txt"), "two\n");
    await writeFile(join(wd, "new.txt"), "new\n");
    await gitWork(wd, ["checkout", "-q", "-b", "other"]);
    await gitWork(wd, ["update-ref", "refs/tags/extra", "HEAD"]);
    await gitWork(wd, ["config", "--local", "user.name", "Changed"]);

    expect(await restoreWorkdirOrDetail(wd, before)).toBe("");

    expect(await workdirStateChanged(before, await workdirState(wd))).toBe(false);
    expect(await readFile(join(wd, "tracked.txt"), "utf8")).toBe("before\n");
    expect(await readFile(join(wd, "untracked.txt"), "utf8")).toBe("one\n");
    await expect(readFile(join(wd, "new.txt"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    expect((await gitWork(wd, ["symbolic-ref", "--short", "HEAD"])).trim()).toBe("main");
  });

  it("restores through a worktree Git file", async () => {
    const { wd } = await setup();
    const gitFile: string = await readFile(join(wd, ".git"), "utf8");
    await writeFile(join(wd, "tracked.txt"), "before\n");
    await gitWork(wd, ["add", "-A"]);
    await gitWork(wd, ["commit", "-q", "-m", "Before"]);
    const before = await workdirState(wd);
    await writeFile(join(wd, "tracked.txt"), "after\n");
    await writeFile(join(wd, "new.txt"), "new\n");
    await gitWork(wd, ["checkout", "-q", "-b", "other"]);

    await restoreWorkdir(wd, before);

    expect(await readFile(join(wd, ".git"), "utf8")).toBe(gitFile);
    expect(await workdirStateChanged(before, await workdirState(wd))).toBe(false);
    expect(await readFile(join(wd, "tracked.txt"), "utf8")).toBe("before\n");
    expect((await gitWork(wd, ["symbolic-ref", "--short", "HEAD"])).trim()).toBe("factory/J1");
  });

  it("restores a replaced worktree Git file from the captured content", async () => {
    const { wd } = await setup();
    const gitFile: string = await readFile(join(wd, ".git"), "utf8");
    const before = await workdirState(wd);
    await rm(join(wd, ".git"));
    await writeFile(join(wd, ".git"), "gitdir: /elsewhere\n");

    await restoreWorkdir(wd, before);

    expect(await readFile(join(wd, ".git"), "utf8")).toBe(gitFile);
    expect(await workdirStateChanged(before, await workdirState(wd))).toBe(false);
  });

  it("leaves a replacement Git directory untouched", async () => {
    const wd = await standaloneRepo();
    const before = await workdirState(wd);
    await writeFile(join(wd, "tracked.txt"), "after\n");
    await rm(join(wd, ".git"), { recursive: true });
    await mkdir(join(wd, ".git"));
    await writeFile(join(wd, ".git", "keep"), "keep\n");

    const detail: string = await restoreWorkdirOrDetail(wd, before);

    expect(detail).toContain("Restore failed: The Git directory");
    expect(detail).toContain("was replaced; it was left untouched and its changes were not restored.");
    expect(await readdir(join(wd, ".git"))).toEqual(["keep"]);
    expect(await readFile(join(wd, ".git", "keep"), "utf8")).toBe("keep\n");
    expect(await readFile(join(wd, "tracked.txt"), "utf8")).toBe("after\n");
  });

  it("leaves a missing Git directory absent", async () => {
    const wd = await standaloneRepo();
    const before = await workdirState(wd);
    await writeFile(join(wd, "tracked.txt"), "after\n");
    await rm(join(wd, ".git"), { recursive: true });

    await expect(restoreWorkdir(wd, before)).rejects.toThrow("is missing; it was left untouched and its changes were not restored.");

    await expect(lstat(join(wd, ".git"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(join(wd, "tracked.txt"), "utf8")).toBe("after\n");
  });

  it("leaves a replacement worktree Git directory untouched", async () => {
    const { wd } = await setup();
    const gitFile: string = await readFile(join(wd, ".git"), "utf8");
    const before = await workdirState(wd);
    await rm(before.gitDir, { recursive: true });
    await mkdir(before.gitDir);
    await writeFile(join(before.gitDir, "keep"), "keep\n");

    await expect(restoreWorkdir(wd, before)).rejects.toThrow("was replaced; it was left untouched and its changes were not restored.");

    expect(await readdir(before.gitDir)).toEqual(["keep"]);
    expect(await readFile(join(before.gitDir, "keep"), "utf8")).toBe("keep\n");
    expect(await readFile(join(wd, ".git"), "utf8")).toBe(gitFile);
  });
});

describe("content state", () => {
  it("covers tracked and untracked files, not ignored files or .pecore/", async () => {
    const { wd } = await setup();
    const empty = await filesHash(wd);
    expect(empty).toBe("4b825dc642cb6eb9a060e54bf8d69288fbee4904");
    await writeFile(join(wd, ".gitignore"), "node_modules/\n");
    await writeFile(join(wd, "a.txt"), "a");
    const s1 = await filesHash(wd);
    await mkdir(join(wd, "node_modules"));
    await writeFile(join(wd, "node_modules", "x.js"), "x");
    await mkdir(join(wd, ".pecore"));
    await writeFile(join(wd, ".pecore", "output.json"), "{}");
    expect(await filesHash(wd)).toBe(s1);
    await writeFile(join(wd, "a.txt"), "b");
    expect(await filesHash(wd)).not.toBe(s1);
  });

  it("does not touch the worktree index", async () => {
    const { wd } = await setup();
    await writeFile(join(wd, "a.txt"), "a");
    await filesHash(wd);
    expect((await gitWork(wd, ["status", "--porcelain"])).trim()).toBe("?? a.txt");
  });

  it("restores a previous state: changed, added and deleted files", async () => {
    const { wd } = await setup();
    await writeFile(join(wd, "keep.txt"), "1");
    await writeFile(join(wd, "gone.txt"), "1");
    const before = await filesHash(wd);
    await writeFile(join(wd, "keep.txt"), "2");
    await writeFile(join(wd, "new.txt"), "x");
    await gitWork(wd, ["rm", "-q", "--cached", "--ignore-unmatch", "gone.txt"]);
    await writeFile(join(wd, "gone.txt"), "changed");
    await restoreState(wd, before);
    expect(await filesHash(wd)).toBe(before);
    expect((await readdir(wd)).filter((f) => f !== ".git").sort()).toEqual(["gone.txt", "keep.txt"]);
    expect(await readFile(join(wd, "keep.txt"), "utf8")).toBe("1");
  });

  it("deletes only new files that match scratchPaths", async () => {
    const { wd } = await setup();
    await mkdir(join(wd, "coverage"));
    await writeFile(join(wd, "coverage", "old.json"), "");
    const before = await filesHash(wd);
    await writeFile(join(wd, "coverage", "new.json"), "");
    await writeFile(join(wd, "x.tmp"), "");
    await writeFile(join(wd, "src.ts"), "");
    const deleted = await deleteScratch(wd, ["coverage/**", "**/*.tmp"], before);
    expect(deleted.sort()).toEqual(["coverage/new.json", "x.tmp"]);
    expect((await readdir(join(wd, "coverage")))).toEqual(["old.json"]);
  });

  it("undoes a commit made by an interrupted run", async () => {
    const { wd } = await setup();
    await writeFile(join(wd, "a.txt"), "a");
    const rec = await recordGit(wd, "J1");
    const before = await filesHash(wd);
    await gitWork(wd, ["add", "-A"]);
    await gitWork(wd, ["commit", "-q", "-m", "x"]);
    await writeFile(join(wd, "b.txt"), "b");
    await undoInterrupted(wd, "J1", rec, before);
    expect(await recordGit(wd, "J1")).toEqual(rec);
    expect(await filesHash(wd)).toBe(before);
  });

  it("removes a worktree", async () => {
    const { project, wd } = await setup();
    await removeWorktree(project, "repository", wd);
    await expect(readdir(wd)).rejects.toThrow();
  });
});
