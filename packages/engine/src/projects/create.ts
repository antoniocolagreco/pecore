import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { lstat, mkdir, readdir, realpath, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { Project, accountEnabled } from "@pecore/schemas";
import type { Accounts, ForgeAccount, ProjectInput, ProjectRepository } from "@pecore/schemas";
import { homePaths, projectPaths } from "../home/layout";
import { checkHome } from "../home/home-check";
import type { HomeFinding } from "../home/home-check";
import { forgeEnv } from "../runners/forge-env";
import { appUser } from "../runners/process";
import { ProjectDb } from "../store/project-db";
import { gitApp, gitAppIn } from "../workdir/git-as";
import { cloneRepo, createLocalRepo, deleteBranch, jobBranch } from "../workdir/repo";
import { repositoryDir } from "../workdir/worktrees";
import { projectAccessScript } from "./access";
import { loadForgeDefaults } from "./defaults";
import { checkSafeProjectFolder } from "./folders";

const execFileP = promisify(execFile);

export function setupJobId(repositoryId: string): string {
  return `project-setup-${repositoryId}`;
}

export function isSetupJob(jobId: string): boolean {
  return jobId.startsWith("project-setup-");
}

export type CreationStep = 1 | 3 | 4 | 5 | 6;
export type Creation = { step: CreationStep };
export type CreateOptions = { accounts: Accounts; templates: string };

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

export function forgeAccountOf(repository: ProjectRepository, accounts: Accounts): ForgeAccount | null {
  const remote: ProjectRepository["remote"] = repository.remote;
  if (remote === null) return null;
  const account = accounts.accounts.find((a) => a.id === remote.account);
  if (!account || account.kind !== "forge" || !accountEnabled(account)) throw new ProjectCreateError(1, `forge account ${remote.account} not found`);
  if (repoHost(remote.url) !== account.host) throw new ProjectCreateError(1, `account ${account.id} is for ${account.host}, not for ${remote.url}`);
  return account;
}

async function folderEmpty(folder: string): Promise<boolean> {
  const entries: string[] = await readdir(folder).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  return entries.length === 0;
}

export async function checkRepositoryFolder(input: string | null, repository: ProjectRepository, home: string, others: readonly string[]): Promise<string | null> {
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
  if (repository.remote === null || repository.createRepo !== null) {
    const head: string = await gitAppIn(folder, ["rev-parse", "-q", "--verify", `refs/heads/${repository.baseBranch}^{commit}`], { allowFail: true });
    if (!head.trim()) throw new ProjectCreateError(1, `the folder ${folder} has no branch ${repository.baseBranch}`);
  }
  return folder;
}

async function setupFolder(repo: string, repository: ProjectRepository): Promise<void> {
  const folder: string | null = repository.folder;
  const remote: ProjectRepository["remote"] = repository.remote;
  if (folder === null) return;
  if (await folderEmpty(folder)) {
    await mkdir(folder, { recursive: true });
    await gitAppIn(folder, ["clone", "-q", "--no-hardlinks", "-b", repository.baseBranch, "--", repo, "."]);
    if (remote === null) await gitAppIn(folder, ["remote", "remove", "origin"]);
    else await gitAppIn(folder, ["remote", "set-url", "origin", remote.url]);
  } else if (remote !== null && !(await gitAppIn(folder, ["remote"])).split("\n").includes("origin")) {
    await gitAppIn(folder, ["remote", "add", "origin", remote.url]);
  }
  if (remote === null) {
    await gitApp(repo, ["remote", "remove", "origin"], { allowFail: true });
    await gitApp(repo, ["remote", "add", "origin", folder]);
    await gitApp(repo, ["config", "--replace-all", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"]);
  }
}

export async function beginProject(home: string, input: ProjectInput, opts: CreateOptions, otherFolders: readonly string[] = []): Promise<Project> {
  const parsed = Project.safeParse(input);
  if (!parsed.success) throw new ProjectCreateError(1, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const folders: string[] = [...otherFolders];
  const repositories: ProjectRepository[] = [];
  for (const repository of parsed.data.repositories) {
    const folder: string | null = await checkRepositoryFolder(repository.folder, repository, home, folders);
    if (folder !== null) folders.push(folder);
    const account: ForgeAccount | null = forgeAccountOf(repository, opts.accounts);
    const forge = account ? await loadForgeDefaults(opts.templates, account.forge) : null;
    if (repository.createRepo !== null && !forge?.createRepo) throw new ProjectCreateError(1, "This forge requires an existing repository.");
    repositories.push({ ...repository, folder });
  }
  const project: Project = { ...parsed.data, workflows: parsed.data.workflows ?? [], repositories };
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

export async function prepareRepo(dir: string, repository: ProjectRepository, opts: CreateOptions): Promise<"ready" | "setup"> {
  const repo: string = repositoryDir(dir, repository.id);
  try {
    if (repository.remote === null || repository.createRepo !== null) {
      if (!(await exists(repo))) {
        if (repository.folder !== null && !(await folderEmpty(repository.folder))) await cloneRepo(repo, repository.folder, null, {});
        else await createLocalRepo(repo, repository.baseBranch);
      }
      if (repository.remote !== null) return "setup";
    } else if (!(await exists(repo))) {
      const account: ForgeAccount = forgeAccountOf(repository, opts.accounts)!;
      const defaults = await loadForgeDefaults(opts.templates, account.forge);
      await cloneRepo(repo, repository.remote.url, defaults.credentialHelper, await forgeEnv(account));
    }
    await setupFolder(repo, repository);
  } catch (e) {
    if (e instanceof ProjectCreateError) throw e;
    throw new ProjectCreateError(4, (e as Error).message);
  }
  return "ready";
}

export async function repoCreated(dir: string, repository: ProjectRepository): Promise<void> {
  const repo: string = repositoryDir(dir, repository.id);
  if (repository.remote === null) throw new Error("The repository has no remote.");
  await gitApp(repo, ["remote", "remove", "origin"], { allowFail: true });
  await gitApp(repo, ["remote", "add", "origin", repository.remote.url]);
  await gitApp(repo, ["config", "--replace-all", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"]);
  await deleteBranch(repo, jobBranch(setupJobId(repository.id)));
  await setupFolder(repo, repository);
}

export async function finishProject(dir: string): Promise<HomeFinding[]> {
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
    const repositories: string[] = withProjectDb(projectPaths(dir).db, (db) => db.definition.read()!.repositories.map(({ id }) => id));
    const script: string = projectAccessScript(dir, appUser, repositories);
    await execFileP("/bin/sh", ["-c", script]);
  } catch (e) {
    throw new ProjectCreateError(6, (e as Error).message);
  }
  withProjectDb(projectPaths(dir).db, (project) => project.db.prepare("DELETE FROM project_creation").run());
  return findings;
}

export async function cancelCreation(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
}
