import { randomUUID } from "node:crypto";
import { lstat, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { absoluteProjectFolder, checkSafeProjectFolder, UnsafeProjectFolder } from "./folders";

export { UnsafeProjectFolder };

export async function checkProjectFolder(folder: string | null, home: string, others: readonly string[] = []): Promise<string | null> {
  const target: string | null = absoluteProjectFolder(folder);
  if (target === null) return null;
  const info = await lstat(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (info === null) return null;
  if (info.isSymbolicLink()) throw new UnsafeProjectFolder(`The project folder ${target} is a symbolic link. The folder was not deleted.`);
  if (!info.isDirectory()) throw new UnsafeProjectFolder(`The project folder ${target} is not a folder. Nothing was deleted.`);
  return checkSafeProjectFolder(target, home, others);
}

export type StagedProjectFolder = { original: string; staged: string };

export async function stageProjectFolder(folder: string | null, home: string, others: readonly string[] = []): Promise<StagedProjectFolder | null> {
  const target: string | null = await checkProjectFolder(folder, home, others);
  if (target === null) return null;
  const staged: string = join(dirname(target), `.pecore-delete-${basename(target)}-${randomUUID()}`);
  await rename(target, staged);
  return { original: target, staged };
}

export async function restoreProjectFolder(folder: StagedProjectFolder): Promise<void> {
  await rename(folder.staged, folder.original);
}

export async function removeStagedProjectFolder(folder: StagedProjectFolder | null): Promise<void> {
  if (folder !== null) await rm(folder.staged, { recursive: true, force: true });
}
