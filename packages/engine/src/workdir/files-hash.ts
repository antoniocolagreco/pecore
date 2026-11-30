import { isAbsolute, join, matchesGlob, relative, resolve } from "node:path";
import { baseEnv, run } from "../runners/process";
import { gitWork, gitWorkResult } from "./git-as";
import { removeFilesAs } from "./fs-as";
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

async function userRun(user: string, argv: string[], input?: string, cwd = "/"): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return run({ user, cwd, env: await baseEnv(user), argv, ...(input !== undefined ? { input } : {}) });
}

async function pathKind(user: string, path: string): Promise<"file" | "link" | "dir" | "missing"> {
  if ((await userRun(user, ["test", "-L", path])).code === 0) return "link";
  if ((await userRun(user, ["test", "-d", path])).code === 0) return "dir";
  if ((await userRun(user, ["test", "-f", path])).code === 0) return "file";
  return "missing";
}

async function readUserFile(user: string, path: string): Promise<string> {
  const result = await userRun(user, ["cat", "--", path]);
  if (result.code !== 0) throw new Error(`Could not read ${path}.`);
  return result.stdout;
}

async function readUserLink(user: string, path: string): Promise<string> {
  const result = await userRun(user, ["readlink", path]);
  if (result.code !== 0) throw new Error(`Could not read the link ${path}.`);
  return result.stdout.endsWith("\n") ? result.stdout.slice(0, -1) : result.stdout;
}

async function writeUserFile(user: string, path: string, content: string): Promise<void> {
  const result = await userRun(user, ["/bin/sh", "-c", 'cat > "$1"', "sh", path], content);
  if (result.code !== 0) throw new Error(`Could not restore ${path}.`);
}

async function removeUserPath(user: string, roots: string[], path: string): Promise<void> {
  await assertNoSymlinkParents(user, roots, path);
  const result = await userRun(user, ["rm", "-rf", "--", path]);
  if (result.code !== 0) throw new Error(`Could not remove ${path}.`);
}

async function makeUserDirectory(user: string, path: string): Promise<void> {
  const result = await userRun(user, ["mkdir", "-p", "--", path]);
  if (result.code !== 0) throw new Error(`Could not create ${path}.`);
}

async function entriesUnder(user: string, root: string): Promise<string[]> {
  const result = await userRun(user, ["find", "-P", root, "(", "-type", "f", "-o", "-type", "l", ")", "-print0"]);
  return result.code === 0 ? result.stdout.split("\0").filter(Boolean).sort() : [];
}

async function snapshotEntry(user: string, path: string): Promise<SnapshotEntry | undefined> {
  const kind = await pathKind(user, path);
  if (kind === "link") return { path, kind, target: await readUserLink(user, path) };
  if (kind === "file") return { path, kind, content: await readUserFile(user, path) };
  return undefined;
}

async function snapshotPath(user: string, roots: string[], path: string): Promise<PathSnapshot> {
  await assertNoSymlinkParents(user, roots, path);
  const kind = await pathKind(user, path);
  if (kind === "missing") return { kind };
  if (kind === "link") return { kind, target: await readUserLink(user, path) };
  if (kind === "file") return { kind, content: await readUserFile(user, path) };
  const entries: SnapshotEntry[] = [];
  for (const entry of await entriesUnder(user, path)) {
    const snapshot = await snapshotEntry(user, entry);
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

async function assertNoSymlinkParents(user: string, roots: string[], path: string): Promise<void> {
  const root: string = containingRoot(roots, path);
  let parent: string = resolve(path, "..");
  while (inside(root, parent)) {
    if (await pathKind(user, parent) === "link") throw new Error(`Refusing to follow the link ${parent}.`);
    if (resolve(parent) === resolve(root)) return;
    parent = resolve(parent, "..");
  }
}

async function snapshotGitEntry(user: string, roots: string[], path: string): Promise<PathSnapshot> {
  await assertNoSymlinkParents(user, roots, path);
  const kind = await pathKind(user, path);
  if (kind === "missing") return { kind };
  if (kind === "link") return { kind, target: await readUserLink(user, path) };
  if (kind === "file") return { kind, content: await readUserFile(user, path) };
  return { kind, entries: [] };
}

async function restoreEntry(user: string, roots: string[], entry: SnapshotEntry): Promise<void> {
  await assertNoSymlinkParents(user, roots, entry.path);
  await removeUserPath(user, roots, entry.path);
  await makeUserDirectory(user, resolve(entry.path, ".."));
  if (entry.kind === "link") {
    const result = await userRun(user, ["ln", "-s", entry.target, entry.path]);
    if (result.code !== 0) throw new Error(`Could not restore the link ${entry.path}.`);
    return;
  }
  await writeUserFile(user, entry.path, entry.content);
}

async function restorePath(user: string, roots: string[], path: string, snapshot: PathSnapshot): Promise<void> {
  await assertNoSymlinkParents(user, roots, path);
  if (snapshot.kind === "missing") {
    await removeUserPath(user, roots, path);
    return;
  }
  if (snapshot.kind === "link") {
    await removeUserPath(user, roots, path);
    await makeUserDirectory(user, resolve(path, ".."));
    const result = await userRun(user, ["ln", "-s", snapshot.target, path]);
    if (result.code !== 0) throw new Error(`Could not restore the link ${path}.`);
    return;
  }
  if (snapshot.kind === "file") {
    await removeUserPath(user, roots, path);
    await makeUserDirectory(user, resolve(path, ".."));
    await writeUserFile(user, path, snapshot.content);
    return;
  }
  const current = await pathKind(user, path);
  if (current === "link" || current === "file") await removeUserPath(user, roots, path);
  await makeUserDirectory(user, path);
  const known = new Set(snapshot.entries.map((entry) => entry.path));
  for (const entry of await entriesUnder(user, path)) if (!known.has(entry)) await removeUserPath(user, roots, entry);
  for (const entry of snapshot.entries) await restoreEntry(user, roots, entry);
}

async function restoreGitEntry(user: string, roots: string[], path: string, snapshot: PathSnapshot): Promise<void> {
  if (snapshot.kind !== "dir") {
    await restorePath(user, roots, path, snapshot);
    return;
  }
  await assertNoSymlinkParents(user, roots, path);
  const current = await pathKind(user, path);
  if (current === "link" || current === "file") await removeUserPath(user, roots, path);
  await makeUserDirectory(user, path);
}

async function rootSnapshots(user: string, roots: string[], paths: string[]): Promise<RootSnapshot[]> {
  const snapshots: RootSnapshot[] = [];
  for (const root of new Set(paths)) snapshots.push({ root, snapshot: await snapshotPath(user, roots, root) });
  return snapshots;
}

async function refsList(user: string, workdir: string): Promise<string> {
  return gitWork(user, workdir, ["for-each-ref", "--format=%(refname) %(objectname) %(symref)"]);
}

function refsMap(value: string): Map<string, { sha: string; symref?: string }> {
  return new Map(value.split("\n").flatMap((line) => {
    const [ref, sha, ...symref] = line.trim().split(" ");
    return ref && sha ? [[ref, { sha, ...(symref.join(" ") ? { symref: symref.join(" ") } : {}) }] as const] : [];
  }));
}

async function restoreRefs(user: string, workdir: string, refs: string): Promise<void> {
  const before = refsMap(refs);
  const current = refsMap(await refsList(user, workdir));
  for (const ref of current.keys()) if (!before.has(ref)) await gitWorkResult(user, workdir, ["update-ref", "-d", ref]);
  for (const [ref, value] of before) {
    if (value.symref) await gitWorkResult(user, workdir, ["symbolic-ref", ref, value.symref]);
    else await gitWorkResult(user, workdir, ["update-ref", ref, value.sha]);
  }
}

async function restoreIndex(user: string, workdir: string, index: string, flags: string): Promise<void> {
  await gitWork(user, workdir, ["read-tree", "--empty"]);
  if (index) await gitWork(user, workdir, ["update-index", "-z", "--index-info"], { input: index });
  for (const line of flags.split("\0").filter(Boolean)) {
    const tag = line[0]!;
    const path = line.slice(2);
    if (/[a-z]/.test(tag)) await gitWorkResult(user, workdir, ["update-index", "--assume-unchanged", "--", path]);
    if (tag.toUpperCase() === "S") await gitWorkResult(user, workdir, ["update-index", "--skip-worktree", "--", path]);
  }
}

async function hooksRoots(user: string, workdir: string, gitDir: string, commonDir: string): Promise<string[]> {
  const roots: string[] = [join(gitDir, "hooks"), join(commonDir, "hooks")];
  const configured = await userRun(user, ["git", "config", "--get", "core.hooksPath"], undefined, workdir);
  const value = configured.code === 0 ? configured.stdout.trim() : "";
  if (value) {
    const candidate = isAbsolute(value) ? resolve(value) : resolve(workdir, value);
    if ([workdir, gitDir, commonDir].some((root) => inside(root, candidate))) roots.push(candidate);
  }
  return roots;
}

export async function workdirState(user: string, workdir: string): Promise<WorkdirState> {
  const gitPath: string = join(workdir, ".git");
  const git: PathSnapshot = await snapshotGitEntry(user, [workdir], gitPath);
  if (git.kind === "link") throw new Error(`Refusing to follow the link ${gitPath}.`);
  const tree: string = await filesHash(user, workdir);
  const head: string | null = await revParse(user, workdir, "HEAD");
  const branch: string = (await gitWorkResult(user, workdir, ["symbolic-ref", "-q", "HEAD"])).stdout.trim();
  const status: string = await gitWork(user, workdir, ["status", "--porcelain=v1", "-z"]);
  const configPath: string = (await gitWork(user, workdir, ["rev-parse", "--path-format=absolute", "--git-path", "config"])).trim();
  const gitDir: string = (await gitWork(user, workdir, ["rev-parse", "--path-format=absolute", "--git-dir"])).trim();
  const commonDir: string = (await gitWork(user, workdir, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
  const roots: string[] = [...new Set([workdir, gitDir, commonDir].map((root) => resolve(root)))];
  const index: string = await gitWork(user, workdir, ["ls-files", "--stage", "-z"]);
  const indexFlags: string = await gitWork(user, workdir, ["ls-files", "-v", "-z"]);
  const infoRoots: string[] = [join(gitDir, "info"), join(commonDir, "info")];
  return {
    tree, head, branch: branch || null, status, gitPath, git, roots, configPath, config: await snapshotPath(user, roots, configPath),
    index, indexFlags, refs: await refsList(user, workdir),
    hooks: await rootSnapshots(user, roots, await hooksRoots(user, workdir, gitDir, commonDir)),
    info: await rootSnapshots(user, roots, infoRoots),
  };
}

export function workdirStateChanged(before: WorkdirState, after: WorkdirState): boolean {
  return before.tree !== after.tree
    || before.head !== after.head
    || before.branch !== after.branch
    || before.status !== after.status
    || before.gitPath !== after.gitPath
    || JSON.stringify(before.git) !== JSON.stringify(after.git)
    || JSON.stringify(before.roots) !== JSON.stringify(after.roots)
    || JSON.stringify(before.config) !== JSON.stringify(after.config)
    || before.index !== after.index
    || before.indexFlags !== after.indexFlags
    || before.refs !== after.refs
    || JSON.stringify(before.hooks) !== JSON.stringify(after.hooks)
    || JSON.stringify(before.info) !== JSON.stringify(after.info);
}

export async function restoreWorkdir(user: string, workdir: string, state: WorkdirState): Promise<void> {
  await restoreGitEntry(user, state.roots, state.gitPath, state.git);
  for (const op of [["rebase", "--abort"], ["merge", "--abort"], ["cherry-pick", "--abort"], ["revert", "--abort"], ["am", "--abort"]]) {
    await gitWorkResult(user, workdir, op);
  }
  await restoreRefs(user, workdir, state.refs);
  if (state.branch) await gitWorkResult(user, workdir, ["symbolic-ref", "HEAD", state.branch]);
  else if (state.head) await gitWorkResult(user, workdir, ["update-ref", "--no-deref", "HEAD", state.head]);
  if (state.head) await gitWorkResult(user, workdir, ["reset", "--hard", state.head]);
  await restorePath(user, state.roots, state.configPath, state.config);
  for (const root of state.hooks) await restorePath(user, state.roots, root.root, root.snapshot);
  for (const root of state.info) await restorePath(user, state.roots, root.root, root.snapshot);
  await restoreState(user, workdir, state.tree);
  await restoreIndex(user, workdir, state.index, state.indexFlags);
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
