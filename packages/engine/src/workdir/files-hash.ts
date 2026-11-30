import { createHash } from "node:crypto";
import { join, matchesGlob } from "node:path";
import { baseEnv, run } from "../runners/process";
import { gitWork, gitWorkResult } from "./git-as";
import { removeFilesAs, writeFileAs } from "./fs-as";
import { jobBranch } from "./repo";

async function tempIndex(user: string, workdir: string, name: string): Promise<Record<string, string>> {
  const path = (await gitWork(user, workdir, ["rev-parse", "--path-format=absolute", "--git-path", `pecore-${name}.index`])).trim();
  return { GIT_INDEX_FILE: path };
}

export async function filesHash(user: string, workdir: string): Promise<string> {
  const env = await tempIndex(user, workdir, "state");
  await gitWork(user, workdir, ["read-tree", "--empty"], { env });
  await gitWork(user, workdir, ["add", "-A", "--", "."], { env });
  await gitWork(user, workdir, ["rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", ".pecore"], { env });
  return (await gitWork(user, workdir, ["write-tree"], { env })).trim();
}

export async function treeFiles(user: string, workdir: string, tree: string): Promise<Set<string>> {
  const out = await gitWork(user, workdir, ["ls-tree", "-r", "-z", "--name-only", tree]);
  return new Set(out.split("\0").filter(Boolean));
}

export async function deleteScratch(user: string, workdir: string, patterns: string[], before: string): Promise<string[]> {
  if (patterns.length === 0) return [];
  const known = await treeFiles(user, workdir, before);
  const out = await gitWork(user, workdir, ["ls-files", "-z", "--others", "--", ".", ":(exclude).pecore"]);
  const files = out.split("\0").filter((f) => f && !known.has(f) && patterns.some((p) => matchesGlob(f, p)));
  await removeFilesAs(user, workdir, files);
  return files;
}

export async function restoreState(user: string, workdir: string, tree: string): Promise<void> {
  const env = await tempIndex(user, workdir, "restore");
  await gitWork(user, workdir, ["read-tree", tree], { env });
  await gitWork(user, workdir, ["checkout-index", "-a", "-f"], { env });
  await gitWork(user, workdir, ["clean", "-f", "-d", "-q", "-e", ".pecore", "--", "."], { env });
  await gitWork(user, workdir, ["reset", "-q"]);
}

export type GitRecord = { branch: string | null; head: string | null };

async function revParse(user: string, workdir: string, ref: string): Promise<string | null> {
  const r = await gitWorkResult(user, workdir, ["rev-parse", "-q", "--verify", ref]);
  return r.code === 0 ? r.stdout.trim() : null;
}

type IgnoredFile = { path: string; blob: string };
type SnapshotFile = { path: string; content: string };

export type WorkdirState = {
  tree: string;
  head: string | null;
  branch: string | null;
  status: string;
  configPath: string;
  configFile: string | null;
  index: string;
  refs: string;
  hooksRoots: string[];
  hooks: SnapshotFile[];
  infoRoots: string[];
  info: SnapshotFile[];
  ignored: IgnoredFile[];
};

async function userRun(user: string, argv: string[], input?: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return run({ user, cwd: "/", env: await baseEnv(user), argv, ...(input !== undefined ? { input } : {}) });
}

async function readUserFile(user: string, path: string): Promise<string | null> {
  const result = await userRun(user, ["cat", "--", path]);
  return result.code === 0 ? result.stdout : null;
}

async function writeUserFile(user: string, path: string, content: string): Promise<void> {
  const result = await userRun(user, ["/bin/sh", "-c", 'mkdir -p -- "$(dirname -- "$1")" && cat > "$1"', "sh", path], content);
  if (result.code !== 0) throw new Error(`Could not restore ${path}.`);
}

async function removeUserFiles(user: string, paths: string[]): Promise<void> {
  if (!paths.length) return;
  const result = await userRun(user, ["rm", "-f", "--", ...paths]);
  if (result.code !== 0) throw new Error("Could not remove restored files.");
}

async function filesUnder(user: string, root: string): Promise<string[]> {
  const result = await userRun(user, ["find", "-P", root, "-type", "f", "-print0"]);
  return result.code === 0 ? result.stdout.split("\0").filter(Boolean) : [];
}

async function snapshotRoots(user: string, roots: string[]): Promise<SnapshotFile[]> {
  const files: SnapshotFile[] = [];
  for (const root of new Set(roots)) {
    for (const path of await filesUnder(user, root)) {
      const content: string | null = await readUserFile(user, path);
      if (content !== null) files.push({ path, content });
    }
  }
  return files;
}

async function restoreRoots(user: string, roots: string[], files: SnapshotFile[]): Promise<void> {
  const known: Set<string> = new Set(files.map(({ path }) => path));
  const current: string[] = [];
  for (const root of new Set(roots)) current.push(...await filesUnder(user, root));
  await removeUserFiles(user, current.filter((path) => !known.has(path)));
  for (const file of files) await writeUserFile(user, file.path, file.content);
}

async function ignoredFiles(user: string, workdir: string): Promise<IgnoredFile[]> {
  const out: string = await gitWork(user, workdir, ["ls-files", "-z", "--others", "--ignored", "--exclude-standard"]);
  const paths: string[] = out.split("\0").filter(Boolean).sort();
  if (!paths.length) return [];
  const hashes: string[] = (await gitWork(user, workdir, ["hash-object", "-w", "--stdin-paths"], { input: paths.join("\n") + "\n" })).trim().split("\n");
  return paths.map((path, index) => ({ path, blob: hashes[index] ?? "" }));
}

function ignoredHash(files: IgnoredFile[]): string {
  return createHash("sha256").update(JSON.stringify(files.map((file) => [file.path, file.blob]))).digest("hex");
}

async function refsList(user: string, workdir: string): Promise<string> {
  return gitWork(user, workdir, ["for-each-ref", "--format=%(refname) %(objectname)"]);
}

function refsMap(value: string): Map<string, string> {
  return new Map(value.split("\n").flatMap((line) => {
    const [ref, sha] = line.trim().split(" ");
    return ref && sha ? [[ref, sha] as const] : [];
  }));
}

async function restoreRefs(user: string, workdir: string, refs: string): Promise<void> {
  const before: Map<string, string> = refsMap(refs);
  const current: Map<string, string> = refsMap(await refsList(user, workdir));
  for (const ref of current.keys()) if (!before.has(ref)) await gitWorkResult(user, workdir, ["update-ref", "-d", ref]);
  for (const [ref, sha] of before) await gitWorkResult(user, workdir, ["update-ref", ref, sha]);
}

async function restoreIndex(user: string, workdir: string, index: string): Promise<void> {
  await gitWork(user, workdir, ["read-tree", "--empty"]);
  if (index) await gitWork(user, workdir, ["update-index", "-z", "--index-info"], { input: index });
}

export async function workdirState(user: string, workdir: string): Promise<WorkdirState> {
  const tree: string = await filesHash(user, workdir);
  const head: string | null = await revParse(user, workdir, "HEAD");
  const branch: string = (await gitWorkResult(user, workdir, ["symbolic-ref", "-q", "HEAD"])).stdout.trim();
  const status: string = await gitWork(user, workdir, ["status", "--porcelain=v1", "-z"]);
  const configPath: string = (await gitWork(user, workdir, ["rev-parse", "--path-format=absolute", "--git-path", "config"])).trim();
  const gitDir: string = (await gitWork(user, workdir, ["rev-parse", "--path-format=absolute", "--git-dir"])).trim();
  const commonDir: string = (await gitWork(user, workdir, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
  const index: string = await gitWork(user, workdir, ["ls-files", "--stage", "-z"]);
  const hooksRoots: string[] = [join(gitDir, "hooks"), join(commonDir, "hooks")];
  const infoRoots: string[] = [join(gitDir, "info"), join(commonDir, "info")];
  const hooks: SnapshotFile[] = await snapshotRoots(user, hooksRoots);
  const info: SnapshotFile[] = await snapshotRoots(user, infoRoots);
  const ignored: IgnoredFile[] = await ignoredFiles(user, workdir);
  return {
    tree, head, branch: branch || null, status, configPath, configFile: await readUserFile(user, configPath),
    index, refs: await refsList(user, workdir), hooksRoots, hooks, infoRoots, info, ignored,
  };
}

export function workdirStateChanged(before: WorkdirState, after: WorkdirState): boolean {
  return before.tree !== after.tree
    || before.head !== after.head
    || before.branch !== after.branch
    || before.status !== after.status
    || before.configFile !== after.configFile
    || before.index !== after.index
    || before.refs !== after.refs
    || JSON.stringify(before.hooks) !== JSON.stringify(after.hooks)
    || JSON.stringify(before.info) !== JSON.stringify(after.info)
    || ignoredHash(before.ignored) !== ignoredHash(after.ignored);
}

export async function restoreWorkdir(user: string, workdir: string, state: WorkdirState, after?: WorkdirState): Promise<void> {
  for (const op of [["rebase", "--abort"], ["merge", "--abort"], ["cherry-pick", "--abort"], ["revert", "--abort"], ["am", "--abort"]]) {
    await gitWorkResult(user, workdir, op);
  }
  await restoreRefs(user, workdir, state.refs);
  if (state.branch) await gitWorkResult(user, workdir, ["symbolic-ref", "HEAD", state.branch]);
  else if (state.head) await gitWorkResult(user, workdir, ["update-ref", "--no-deref", "HEAD", state.head]);
  if (state.head) await gitWorkResult(user, workdir, ["reset", "--hard", state.head]);
  if (state.configFile === null) await removeUserFiles(user, [state.configPath]);
  else await writeUserFile(user, state.configPath, state.configFile);
  await restoreRoots(user, state.hooksRoots, state.hooks);
  await restoreRoots(user, state.infoRoots, state.info);
  await restoreState(user, workdir, state.tree);
  await restoreIndex(user, workdir, state.index);
  const beforeTree: Set<string> = await treeFiles(user, workdir, state.tree);
  const beforeIgnored: Map<string, string> = new Map(state.ignored.map((file) => [file.path, file.blob]));
  if (after) {
    const added: IgnoredFile[] = after.ignored.filter((file) => !beforeIgnored.has(file.path) && !beforeTree.has(file.path));
    await removeFilesAs(user, workdir, added.map((file) => file.path));
  }
  for (const file of state.ignored) {
    const current: IgnoredFile | undefined = after?.ignored.find((entry) => entry.path === file.path);
    if (!current || current.blob !== file.blob) {
      const content: string = await gitWork(user, workdir, ["cat-file", "blob", file.blob]);
      await writeFileAs(user, workdir, file.path, content);
    }
  }
}

export async function recordGit(user: string, workdir: string, jobId: string): Promise<GitRecord> {
  return {
    branch: await revParse(user, workdir, `refs/heads/${jobBranch(jobId)}`),
    head: await revParse(user, workdir, "HEAD"),
  };
}

export async function undoInterrupted(user: string, workdir: string, jobId: string, rec: GitRecord, filesHashBefore: string): Promise<void> {
  for (const op of [["rebase", "--abort"], ["merge", "--abort"], ["cherry-pick", "--abort"], ["revert", "--abort"], ["am", "--abort"]]) {
    await gitWorkResult(user, workdir, op);
  }
  const branch = `refs/heads/${jobBranch(jobId)}`;
  if (rec.branch) await gitWork(user, workdir, ["update-ref", branch, rec.branch]);
  await gitWork(user, workdir, ["symbolic-ref", "HEAD", branch]);
  if (rec.head && rec.head !== rec.branch) await gitWork(user, workdir, ["update-ref", "--no-deref", "HEAD", rec.head]);
  await restoreState(user, workdir, filesHashBefore);
}
