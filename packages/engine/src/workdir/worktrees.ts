import { join } from "node:path";
import { DefinitionName } from "@pecore/schemas";
import { gitWork, gitWorkResult } from "./git-as";
import { jobBranch } from "./repo";

export function workdirOf(projectDir: string, jobId: string): string {
  return join(projectDir, "work", jobId);
}

export function repositoryDir(projectDir: string, repositoryId: string): string {
  if (!DefinitionName.safeParse(repositoryId).success) throw new Error(`Invalid repository ID ${repositoryId}`);
  return join(projectDir, "repositories", repositoryId, "repo.git");
}

export async function addWorktree(projectDir: string, repositoryId: string, jobId: string, base: string): Promise<string> {
  const dir = workdirOf(projectDir, jobId);
  await gitWork(projectDir, [`--git-dir=${repositoryDir(projectDir, repositoryId)}`, "worktree", "add", "-q", "-b", jobBranch(jobId), dir, base]);
  return dir;
}

export async function recreateWorktree(projectDir: string, repositoryId: string, jobId: string): Promise<string> {
  const dir = workdirOf(projectDir, jobId);
  const gitDir: string = `--git-dir=${repositoryDir(projectDir, repositoryId)}`;
  await gitWork(projectDir, [gitDir, "worktree", "prune"]);
  await gitWork(projectDir, [gitDir, "worktree", "add", "-q", dir, jobBranch(jobId)]);
  return dir;
}

export async function removeWorktree(projectDir: string, repositoryId: string, dir: string): Promise<void> {
  const gitDir: string = `--git-dir=${repositoryDir(projectDir, repositoryId)}`;
  await gitWorkResult(projectDir, [gitDir, "worktree", "remove", "--force", "--force", dir]);
  await gitWorkResult(projectDir, [gitDir, "worktree", "prune"]);
}
