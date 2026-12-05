import { lstat } from "node:fs/promises";
import { isAbsolute, join, matchesGlob, relative, resolve } from "node:path";
import { errorText } from "../errors";
import { baseEnv, run } from "../runners/process";
import { gitWork, gitWorkResult } from "./git-as";
import { removeFilesAs } from "./fs-as";
import { jobBranch } from "./repo";

async function tempIndex(workdir: string, name: string): Promise<Record<string, string>> {
  const path = (await gitWork(workdir, ["rev-parse", "--path-format=absolute", "--git-path", `pecore-${name}.index`])).trim();
  return { GIT_INDEX_FILE: path };
}

export async function filesHash(workdir: string): Promise<string> {
  const env = await tempIndex(workdir, "state");
  await gitWork(workdir, ["read-tree", "--empty"], { env });
  await gitWork(workdir, ["add", "-A", "--", "."], { env });
  await gitWork(workdir, ["rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", ".pecore"], { env });
  return (await gitWork(workdir, ["write-tree"], { env })).trim();
}

export async function treeFiles(workdir: string, tree: string): Promise<Set<string>> {
  const out = await gitWork(workdir, ["ls-tree", "-r", "-z", "--name-only", tree]);
  return new Set(out.split("\0").filter(Boolean));
}

export async function deleteScratch(workdir: string, patterns: string[], before: string): Promise<string[]> {
  if (patterns.length === 0) return [];
  const known = await treeFiles(workdir, before);
  const out = await gitWork(workdir, ["ls-files", "-z", "--others", "--", ".", ":(exclude).pecore"]);
  const files = out.split("\0").filter((f) => f && !known.has(f) && patterns.some((p) => matchesGlob(f, p)));
  await removeFilesAs(workdir, files);
  return files;
}

export async function restoreState(workdir: string, tree: string): Promise<void> {
  const env = await tempIndex(workdir, "restore");
  await gitWork(workdir, ["read-tree", tree], { env });
  await gitWork(workdir, ["checkout-index", "-a", "-f"], { env });
  await gitWork(workdir, ["clean", "-f", "-d", "-q", "-e", ".pecore", "--", "."], { env });
  await gitWork(workdir, ["reset", "-q"]);
}

export type GitRecord = { branch: string | null; head: string | null };

async function revParse(workdir: string, ref: string): Promise<string | null> {
  const r = await gitWorkResult(workdir, ["rev-parse", "-q", "--verify", ref]);
  return r.code === 0 ? r.stdout.trim() : null;
}

type SnapshotEntry =
  | { path: string; kind: "file"; content: string }
  | { path: string; kind: "link"; target: string };

type PathSnapshot =
  | { kind: "missing" }
  | { kind: "file"; content: string }
  | { kind: "link"; target: string }
  | { kind: "dir"; entries: SnapshotEntry[] };

type RootSnapshot = { root: string; snapshot: PathSnapshot };

export type WorkdirState = {
  tree: string;
  head: string | null;
  branch: string | null;
  status: string;
  gitPath: string;
  gitDir: string;
  gitDirId: string | null;
  git: PathSnapshot;
  roots: string[];
  configPath: string;
  config: PathSnapshot;
  index: string;
  indexFlags: string;
  refs: string;
  hooks: RootSnapshot[];
  info: RootSnapshot[];
};

async function sh(argv: string[], input?: string, cwd = "/"): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return run({ cwd, env: baseEnv(), argv, ...(input !== undefined ? { input } : {}) });
}

async function pathKind(path: string): Promise<"file" | "link" | "dir" | "missing"> {
  if ((await sh(["test", "-L", path])).code === 0) return "link";
  if ((await sh(["test", "-d", path])).code === 0) return "dir";
  if ((await sh(["test", "-f", path])).code === 0) return "file";
  return "missing";
}

async function pathIdentity(path: string): Promise<string | null> {
  const info = await lstat(path).catch(() => null);
  return info ? `${info.dev}:${info.ino}:${info.birthtimeMs}` : null;
}

async function readFileAt(path: string): Promise<string> {
  const result = await sh(["cat", "--", path]);
  if (result.code !== 0) throw new Error(`Could not read ${path}.`);
  return result.stdout;
}

async function readLinkAt(path: string): Promise<string> {
  const result = await sh(["readlink", path]);
  if (result.code !== 0) throw new Error(`Could not read the link ${path}.`);
  return result.stdout.endsWith("\n") ? result.stdout.slice(0, -1) : result.stdout;
}

async function writeFileAt(path: string, content: string): Promise<void> {
  const result = await sh(["/bin/sh", "-c", 'cat > "$1"', "sh", path], content);
  if (result.code !== 0) throw new Error(`Could not restore ${path}.`);
}

async function removePath(roots: string[], path: string): Promise<void> {
  await assertNoSymlinkParents(roots, path);
  const result = await sh(["rm", "-rf", "--", path]);
  if (result.code !== 0) throw new Error(`Could not remove ${path}.`);
}

async function makeDirectory(path: string): Promise<void> {
  const result = await sh(["mkdir", "-p", "--", path]);
  if (result.code !== 0) throw new Error(`Could not create ${path}.`);
}

async function entriesUnder(root: string): Promise<string[]> {
  const result = await sh(["find", "-P", root, "(", "-type", "f", "-o", "-type", "l", ")", "-print0"]);
  return result.code === 0 ? result.stdout.split("\0").filter(Boolean).sort() : [];
}

async function snapshotEntry(path: string): Promise<SnapshotEntry | undefined> {
  const kind = await pathKind(path);
  if (kind === "link") return { path, kind, target: await readLinkAt(path) };
  if (kind === "file") return { path, kind, content: await readFileAt(path) };
  return undefined;
}

async function snapshotPath(roots: string[], path: string): Promise<PathSnapshot> {
  await assertNoSymlinkParents(roots, path);
  const kind = await pathKind(path);
  if (kind === "missing") return { kind };
  if (kind === "link") return { kind, target: await readLinkAt(path) };
  if (kind === "file") return { kind, content: await readFileAt(path) };
  const entries: SnapshotEntry[] = [];
  for (const entry of await entriesUnder(path)) {
    const snapshot = await snapshotEntry(entry);
    if (snapshot) entries.push(snapshot);
  }
  return { kind, entries };
}

function inside(root: string, path: string): boolean {
  const rel = relative(resolve(root), resolve(path));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function containingRoot(roots: string[], path: string): string {
  const candidates: string[] = roots.filter((root) => inside(root, path));
  if (candidates.length === 0) throw new Error(`Refusing to access ${path} outside the repository.`);
  const sorted: string[] = candidates.sort((a, b) => relative(a, path).length - relative(b, path).length);
  return sorted[sorted.length - 1]!;
}

async function assertNoSymlinkParents(roots: string[], path: string): Promise<void> {
  const root: string = containingRoot(roots, path);
  let parent: string = resolve(path, "..");
  while (inside(root, parent)) {
    if (await pathKind(parent) === "link") throw new Error(`Refusing to follow the link ${parent}.`);
    if (resolve(parent) === resolve(root)) return;
    parent = resolve(parent, "..");
  }
}

async function snapshotGitEntry(roots: string[], path: string): Promise<PathSnapshot> {
  await assertNoSymlinkParents(roots, path);
  const kind = await pathKind(path);
  if (kind === "missing") return { kind };
  if (kind === "link") return { kind, target: await readLinkAt(path) };
  if (kind === "file") return { kind, content: await readFileAt(path) };
  return { kind, entries: [] };
}

async function restoreEntry(roots: string[], entry: SnapshotEntry): Promise<void> {
  await assertNoSymlinkParents(roots, entry.path);
  await removePath(roots, entry.path);
  await makeDirectory(resolve(entry.path, ".."));
  if (entry.kind === "link") {
    const result = await sh(["ln", "-s", entry.target, entry.path]);
    if (result.code !== 0) throw new Error(`Could not restore the link ${entry.path}.`);
    return;
  }
  await writeFileAt(entry.path, entry.content);
}

async function restorePath(roots: string[], path: string, snapshot: PathSnapshot): Promise<void> {
  await assertNoSymlinkParents(roots, path);
  if (snapshot.kind === "missing") {
    await removePath(roots, path);
    return;
  }
  if (snapshot.kind === "link") {
    await removePath(roots, path);
    await makeDirectory(resolve(path, ".."));
    const result = await sh(["ln", "-s", snapshot.target, path]);
    if (result.code !== 0) throw new Error(`Could not restore the link ${path}.`);
    return;
  }
  if (snapshot.kind === "file") {
    await removePath(roots, path);
    await makeDirectory(resolve(path, ".."));
    await writeFileAt(path, snapshot.content);
    return;
  }
  const current = await pathKind(path);
  if (current === "link" || current === "file") await removePath(roots, path);
  await makeDirectory(path);
  const known = new Set(snapshot.entries.map((entry) => entry.path));
  for (const entry of await entriesUnder(path)) if (!known.has(entry)) await removePath(roots, entry);
  for (const entry of snapshot.entries) await restoreEntry(roots, entry);
}

async function restoreGitEntry(roots: string[], path: string, snapshot: PathSnapshot): Promise<void> {
  if (snapshot.kind !== "dir") await restorePath(roots, path, snapshot);
}

async function rootSnapshots(roots: string[], paths: string[]): Promise<RootSnapshot[]> {
  const snapshots: RootSnapshot[] = [];
  for (const root of new Set(paths)) snapshots.push({ root, snapshot: await snapshotPath(roots, root) });
  return snapshots;
}

async function refsList(workdir: string): Promise<string> {
  return gitWork(workdir, ["for-each-ref", "--format=%(refname) %(objectname) %(symref)"]);
}

function refsMap(value: string): Map<string, { sha: string; symref?: string }> {
  return new Map(value.split("\n").flatMap((line) => {
    const [ref, sha, ...symref] = line.trim().split(" ");
    return ref && sha ? [[ref, { sha, ...(symref.join(" ") ? { symref: symref.join(" ") } : {}) }] as const] : [];
  }));
}

async function restoreRefs(workdir: string, refs: string): Promise<void> {
  const before = refsMap(refs);
  const current = refsMap(await refsList(workdir));
  for (const ref of current.keys()) if (!before.has(ref)) await gitWorkResult(workdir, ["update-ref", "-d", ref]);
  for (const [ref, value] of before) {
    if (value.symref) await gitWorkResult(workdir, ["symbolic-ref", ref, value.symref]);
    else await gitWorkResult(workdir, ["update-ref", ref, value.sha]);
  }
}

async function restoreIndex(workdir: string, index: string, flags: string): Promise<void> {
  await gitWork(workdir, ["read-tree", "--empty"]);
  if (index) await gitWork(workdir, ["update-index", "-z", "--index-info"], { input: index });
  for (const line of flags.split("\0").filter(Boolean)) {
    const tag = line[0]!;
    const path = line.slice(2);
    if (/[a-z]/.test(tag)) await gitWorkResult(workdir, ["update-index", "--assume-unchanged", "--", path]);
    if (tag.toUpperCase() === "S") await gitWorkResult(workdir, ["update-index", "--skip-worktree", "--", path]);
  }
}

async function hooksRoots(workdir: string, gitDir: string, commonDir: string): Promise<string[]> {
  const roots: string[] = [join(gitDir, "hooks"), join(commonDir, "hooks")];
  const configured = await sh(["git", "config", "--get", "core.hooksPath"], undefined, workdir);
  const value = configured.code === 0 ? configured.stdout.trim() : "";
  if (value) {
    const candidate = isAbsolute(value) ? resolve(value) : resolve(workdir, value);
    if ([workdir, gitDir, commonDir].some((root) => inside(root, candidate))) roots.push(candidate);
  }
  return roots;
}

export async function workdirState(workdir: string): Promise<WorkdirState> {
  const gitPath: string = join(workdir, ".git");
  const git: PathSnapshot = await snapshotGitEntry([workdir], gitPath);
  if (git.kind === "link") throw new Error(`Refusing to follow the link ${gitPath}.`);
  const tree: string = await filesHash(workdir);
  const head: string | null = await revParse(workdir, "HEAD");
  const branch: string = (await gitWorkResult(workdir, ["symbolic-ref", "-q", "HEAD"])).stdout.trim();
  const status: string = await gitWork(workdir, ["status", "--porcelain=v1", "-z"]);
  const configPath: string = (await gitWork(workdir, ["rev-parse", "--path-format=absolute", "--git-path", "config"])).trim();
  const gitDir: string = (await gitWork(workdir, ["rev-parse", "--path-format=absolute", "--git-dir"])).trim();
  const gitDirId: string | null = await pathIdentity(gitDir);
  const commonDir: string = (await gitWork(workdir, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
  const roots: string[] = [...new Set([workdir, gitDir, commonDir].map((root) => resolve(root)))];
  const index: string = await gitWork(workdir, ["ls-files", "--stage", "-z"]);
  const indexFlags: string = await gitWork(workdir, ["ls-files", "-v", "-z"]);
  const infoRoots: string[] = [join(gitDir, "info"), join(commonDir, "info")];
  return {
    tree, head, branch: branch || null, status, gitPath, gitDir, gitDirId, git, roots, configPath, config: await snapshotPath(roots, configPath),
    index, indexFlags, refs: await refsList(workdir),
    hooks: await rootSnapshots(roots, await hooksRoots(workdir, gitDir, commonDir)),
    info: await rootSnapshots(roots, infoRoots),
  };
}

export function workdirStateChanged(before: WorkdirState, after: WorkdirState): boolean {
  return before.tree !== after.tree
    || before.head !== after.head
    || before.branch !== after.branch
    || before.status !== after.status
    || before.gitPath !== after.gitPath
    || before.gitDir !== after.gitDir
    || before.gitDirId !== after.gitDirId
    || JSON.stringify(before.git) !== JSON.stringify(after.git)
    || JSON.stringify(before.roots) !== JSON.stringify(after.roots)
    || JSON.stringify(before.config) !== JSON.stringify(after.config)
    || before.index !== after.index
    || before.indexFlags !== after.indexFlags
    || before.refs !== after.refs
    || JSON.stringify(before.hooks) !== JSON.stringify(after.hooks)
    || JSON.stringify(before.info) !== JSON.stringify(after.info);
}

async function assertGitDirectory(state: WorkdirState): Promise<void> {
  const current: string | null = await pathIdentity(state.gitDir);
  if (current === null) throw new Error(`The Git directory ${state.gitDir} is missing; it was left untouched and its changes were not restored.`);
  if (current !== state.gitDirId) throw new Error(`The Git directory ${state.gitDir} was replaced; it was left untouched and its changes were not restored.`);
}

export async function restoreWorkdirOrDetail(workdir: string, state: WorkdirState): Promise<string> {
  try {
    await restoreWorkdir(workdir, state);
    return "";
  } catch (error) {
    return `Restore failed: ${errorText(error)}`;
  }
}

export async function restoreWorkdir(workdir: string, state: WorkdirState): Promise<void> {
  await assertGitDirectory(state);
  await restoreGitEntry(state.roots, state.gitPath, state.git);
  for (const op of [["rebase", "--abort"], ["merge", "--abort"], ["cherry-pick", "--abort"], ["revert", "--abort"], ["am", "--abort"]]) {
    await gitWorkResult(workdir, op);
  }
  await restoreRefs(workdir, state.refs);
  if (state.branch) await gitWorkResult(workdir, ["symbolic-ref", "HEAD", state.branch]);
  else if (state.head) await gitWorkResult(workdir, ["update-ref", "--no-deref", "HEAD", state.head]);
  if (state.head) await gitWorkResult(workdir, ["reset", "--hard", state.head]);
  await restorePath(state.roots, state.configPath, state.config);
  for (const root of state.hooks) await restorePath(state.roots, root.root, root.snapshot);
  for (const root of state.info) await restorePath(state.roots, root.root, root.snapshot);
  await restoreState(workdir, state.tree);
  await restoreIndex(workdir, state.index, state.indexFlags);
}

export async function recordGit(workdir: string, jobId: string): Promise<GitRecord> {
  return {
    branch: await revParse(workdir, `refs/heads/${jobBranch(jobId)}`),
    head: await revParse(workdir, "HEAD"),
  };
}

export async function undoInterrupted(workdir: string, jobId: string, rec: GitRecord, filesHashBefore: string): Promise<void> {
  for (const op of [["rebase", "--abort"], ["merge", "--abort"], ["cherry-pick", "--abort"], ["revert", "--abort"], ["am", "--abort"]]) {
    await gitWorkResult(workdir, op);
  }
  const branch = `refs/heads/${jobBranch(jobId)}`;
  if (rec.branch) await gitWork(workdir, ["update-ref", branch, rec.branch]);
  await gitWork(workdir, ["symbolic-ref", "HEAD", branch]);
  if (rec.head && rec.head !== rec.branch) await gitWork(workdir, ["update-ref", "--no-deref", "HEAD", rec.head]);
  await restoreState(workdir, filesHashBefore);
}
