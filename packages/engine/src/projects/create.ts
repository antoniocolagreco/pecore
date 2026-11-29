import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { mkdir, readdir, realpath, rm, stat, lstat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { Project, accountEnabled } from "@pecore/schemas";
import type { Accounts, ForgeAccount, ProjectInput } from "@pecore/schemas";
import { protectedUser } from "../accounts/agents";
import { legacyForgeOperations } from "../definitions/forge-operations";
import { homePaths, projectPaths } from "../home/layout";
import { checkHome } from "../osuser/home-check";
import type { HomeFinding } from "../osuser/home-check";
import { projectAccessScript } from "../osuser/script";
import { forgeEnv } from "../runners/forge-env";
import { appUser } from "../runners/process";
import { ProjectDb } from "../store/project-db";
import { gitApp, gitAppIn } from "../workdir/git-as";
import { cloneRepo, createLocalRepo, deleteBranch, jobBranch } from "../workdir/repo";
import { loadForgeDefaults } from "./defaults";
import { checkSafeProjectFolder } from "./folders";

const execFileP = promisify(execFile);

export const setupJobId = "project-setup";

export type CreationStep = 1 | 3 | 4 | 5 | 6;
export type Creation = { step: CreationStep };
export type CreateOptions = { accounts: Accounts; protectedMode: boolean; templates: string; admin?: (script: string) => Promise<void> };

export class ProjectCreateError extends Error {
  constructor(
    readonly step: number,
    message: string,
  ) {
    super(`step ${step}: ${message}`);
  }
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

export async function readCreation(dir: string): Promise<Creation | null> {
  const path: string = projectPaths(dir).db;
  if (!(await exists(path))) return null;
  return withProjectDb(path, (project) => project.db.prepare<[], Creation>("SELECT step FROM project_creation WHERE id = 1").get() ?? null);
}

export async function writeCreation(dir: string, step: CreationStep): Promise<void> {
  withProjectDb(projectPaths(dir).db, (project) => project.db.prepare("INSERT OR REPLACE INTO project_creation (id, step) VALUES (1, ?)").run(step));
}

function withProjectDb<T>(path: string, work: (project: ProjectDb) => T): T {
  const project: ProjectDb = new ProjectDb(path);
  try {
    return work(project);
  } finally {
    project.close();
  }
}

export function repoHost(url: string): string | null {
  const scp = /^[^@/]+@([^:/]+):/.exec(url);
  if (scp) return scp[1]!;
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

export function forgeAccountOf(project: Project, accounts: Accounts): ForgeAccount | null {
  if (project.repo === null) return null;
  const account = accounts.accounts.find((a) => a.id === project.repo!.account);
  if (!account || account.kind !== "forge" || !accountEnabled(account)) throw new ProjectCreateError(1, `forge account ${project.repo.account} not found`);
  if (repoHost(project.repo.url) !== account.host) throw new ProjectCreateError(1, `account ${account.id} is for ${account.host}, not for ${project.repo.url}`);
  return account;
}

async function folderEmpty(folder: string): Promise<boolean> {
  const entries: string[] = await readdir(folder).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  return entries.length === 0;
}

async function checkFolder(input: string | null, project: Project, home: string, others: readonly string[]): Promise<string | null> {
  if (input === null) return null;
  const expanded: string = input === "~" || input.startsWith("~/") ? join(homedir(), input.slice(1)) : input;
  if (!isAbsolute(expanded)) throw new ProjectCreateError(1, `the folder ${input} is not an absolute path`);
  const folder: string = resolve(expanded);
  const info = await lstat(folder).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (info?.isSymbolicLink()) throw new ProjectCreateError(1, `the folder ${folder} is a symbolic link`);
  if (info && !info.isDirectory()) throw new ProjectCreateError(1, `${folder} is not a folder`);
  try {
    await checkSafeProjectFolder(folder, home, others);
  } catch (error) {
    throw new ProjectCreateError(1, (error as Error).message);
  }
  const empty: boolean = await folderEmpty(folder).catch(() => {
    throw new ProjectCreateError(1, `${folder} is not a folder`);
  });
  if (empty) return folder;
  const top: string = (await gitAppIn(folder, ["rev-parse", "--show-toplevel"], { allowFail: true })).trim();
  if (top !== (await realpath(folder))) throw new ProjectCreateError(1, `the folder ${folder} is not empty and is not a Git repository`);
  if (project.repo === null || project.createRepo !== null) {
    const head: string = await gitAppIn(folder, ["rev-parse", "-q", "--verify", `refs/heads/${project.baseBranch}^{commit}`], { allowFail: true });
    if (!head.trim()) throw new ProjectCreateError(1, `the folder ${folder} has no branch ${project.baseBranch}`);
  }
  return folder;
}

async function setupFolder(repo: string, project: Project): Promise<void> {
  const folder: string | null = project.folder;
  if (folder === null) return;
  if (await folderEmpty(folder)) {
    await mkdir(folder, { recursive: true });
    await gitAppIn(folder, ["clone", "-q", "--no-hardlinks", "-b", project.baseBranch, "--", repo, "."]);
    if (project.repo === null) await gitAppIn(folder, ["remote", "remove", "origin"]);
    else await gitAppIn(folder, ["remote", "set-url", "origin", project.repo.url]);
  } else if (project.repo !== null && !(await gitAppIn(folder, ["remote"])).split("\n").includes("origin")) {
    await gitAppIn(folder, ["remote", "add", "origin", project.repo.url]);
  }
  if (project.repo === null) {
    await gitApp(repo, ["remote", "remove", "origin"], { allowFail: true });
    await gitApp(repo, ["remote", "add", "origin", folder]);
    await gitApp(repo, ["config", "--replace-all", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"]);
  }
}

export async function beginProject(home: string, input: ProjectInput, opts: CreateOptions, otherFolders: readonly string[] = []): Promise<Project> {
  const parsed = Project.safeParse(input);
  if (!parsed.success) throw new ProjectCreateError(1, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const project: Project = { ...parsed.data, recipes: parsed.data.recipes ?? [], folder: await checkFolder(parsed.data.folder, parsed.data, home, otherFolders) };
  if (project.createRepo !== null && legacyForgeOperations.get(project.createRepo) === "create-repo") project.createRepo = "create-repo";
  const account = forgeAccountOf(project, opts.accounts);
  const dir = join(homePaths(home).projects, project.id);
  try {
    if (mkdirSync(dir, { recursive: true, mode: 0o755 }) === undefined) throw new ProjectCreateError(1, `project ${project.id} already exists`);
  } catch (error) {
    if (error instanceof ProjectCreateError) throw error;
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new ProjectCreateError(1, `project ${project.id} already exists`);
    throw new ProjectCreateError(3, (error as Error).message);
  }
  const p = projectPaths(dir);
  try {
    for (const d of [p.knowledge, p.work]) await mkdir(d, { recursive: true });
    const forge = account ? await loadForgeDefaults(opts.templates, account.forge) : null;
    if (project.createRepo !== null && !forge?.createRepo) {
      throw new ProjectCreateError(1, "This forge requires an existing repository.");
    }
    withProjectDb(p.db, (db) => db.db.transaction(() => {
      db.definition.write(project);
      db.db.prepare("INSERT INTO project_creation (id, step) VALUES (1, 3)").run();
    })());
    return project;
  } catch (e) {
    await rm(dir, { recursive: true, force: true });
    if (e instanceof ProjectCreateError) throw e;
    throw new ProjectCreateError(3, (e as Error).message);
  }
}

export async function prepareRepo(dir: string, project: Project, opts: CreateOptions): Promise<"ready" | "setup"> {
  const repo = projectPaths(dir).repo;
  try {
    if (project.repo === null || project.createRepo !== null) {
      if (!(await exists(repo))) {
        if (project.folder !== null && !(await folderEmpty(project.folder))) await cloneRepo(repo, project.folder, null, {});
        else await createLocalRepo(repo, project.baseBranch);
      }
      if (project.repo !== null) return "setup";
    } else {
      const account = forgeAccountOf(project, opts.accounts)!;
      const defaults = await loadForgeDefaults(opts.templates, account.forge);
      await rm(repo, { recursive: true, force: true });
      await cloneRepo(repo, project.repo.url, defaults.credentialHelper, await forgeEnv(account));
    }
    await setupFolder(repo, project);
  } catch (e) {
    if (e instanceof ProjectCreateError) throw e;
    throw new ProjectCreateError(4, (e as Error).message);
  }
  await writeCreation(dir, 4);
  return "ready";
}

export async function repoCreated(dir: string, project: Project): Promise<void> {
  const repo = projectPaths(dir).repo;
  await gitApp(repo, ["remote", "remove", "origin"], { allowFail: true });
  await gitApp(repo, ["remote", "add", "origin", project.repo!.url]);
  await gitApp(repo, ["config", "--replace-all", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"]);
  await deleteBranch(repo, jobBranch(setupJobId));
  await setupFolder(repo, project);
  await writeCreation(dir, 4);
}

async function hasGroup(group: string): Promise<boolean> {
  const { stdout } = await execFileP("id", ["-Gn"]);
  return stdout.trim().split(/\s+/).includes(group);
}

export async function finishProject(dir: string, opts: CreateOptions): Promise<HomeFinding[]> {
  const creation = (await readCreation(dir))!;
  let findings: HomeFinding[] = [];
  if (creation.step < 5) {
    try {
      findings = await checkHome();
    } catch (e) {
      throw new ProjectCreateError(5, (e as Error).message);
    }
    await writeCreation(dir, 5);
  }
  try {
    const script = projectAccessScript(dir, appUser, opts.protectedMode);
    if (opts.protectedMode && !(await hasGroup(protectedUser))) {
      if (!opts.admin) throw new Error("protected mode needs the admin prompt");
      await opts.admin(script);
    } else await execFileP("/bin/sh", ["-c", script]);
  } catch (e) {
    throw new ProjectCreateError(6, (e as Error).message);
  }
  withProjectDb(projectPaths(dir).db, (project) => project.db.prepare("DELETE FROM project_creation").run());
  return findings;
}

export async function cancelCreation(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
}
