import { createHash } from "node:crypto";
import { matchesGlob } from "node:path";
import { gitWork, gitWorkResult } from "./git-as";
import { removeAs, removeFilesAs } from "./fs-as";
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

export type WorkdirState = {
  tree: string;
  head: string | null;
  branch: string | null;
  status: string;
  config: string;
  ignored: string;
  ignoredPaths: string[];
};

async function ignoredPaths(user: string, workdir: string): Promise<string[]> {
  const out = await gitWork(user, workdir, ["status", "--porcelain=v1", "-z", "--ignored=matching"]);
  return out.split("\0").filter((line) => line.startsWith("!! ")).map((line) => line.slice(3)).filter(Boolean);
}

async function ignoredHash(user: string, workdir: string, paths: string[]): Promise<string> {
  const files: string[] = paths.filter((path) => !path.endsWith("/"));
  const hashes: string[] = files.length
    ? (await gitWork(user, workdir, ["hash-object", "--stdin-paths"], { input: files.join("\n") + "\n" })).trim().split("\n")
    : [];
  let index: number = 0;
  const entries = paths.map((path) => [path, path.endsWith("/") ? "" : hashes[index++] ?? ""]);
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex");
}

export async function workdirState(user: string, workdir: string): Promise<WorkdirState> {
  const tree: string = await filesHash(user, workdir);
  const head: string | null = await revParse(user, workdir, "HEAD");
  const branch: string = (await gitWorkResult(user, workdir, ["symbolic-ref", "-q", "HEAD"])).stdout.trim();
  const status: string = await gitWork(user, workdir, ["status", "--porcelain=v1", "-z"]);
  const config: string = await gitWork(user, workdir, ["config", "--local", "--list", "--null"]);
  const paths: string[] = await ignoredPaths(user, workdir);
  return { tree, head, branch: branch || null, status, config, ignored: await ignoredHash(user, workdir, paths), ignoredPaths: paths };
}

export function workdirStateChanged(before: WorkdirState, after: WorkdirState): boolean {
  return before.tree !== after.tree
    || before.head !== after.head
    || before.branch !== after.branch
    || before.status !== after.status
    || before.config !== after.config
    || before.ignored !== after.ignored;
}

export async function commitTreeMatches(user: string, workdir: string, sha: string, tree: string): Promise<boolean> {
  if (!/^[0-9a-f]{40}$/i.test(sha)) return false;
  const result = await gitWorkResult(user, workdir, ["rev-parse", "-q", "--verify", `${sha}^{tree}`]);
  return result.code === 0 && result.stdout.trim() === tree;
}

export async function restoreWorkdir(user: string, workdir: string, state: WorkdirState, after?: WorkdirState): Promise<void> {
  if (state.branch) {
    await gitWorkResult(user, workdir, ["symbolic-ref", "HEAD", state.branch]);
    if (state.head) await gitWorkResult(user, workdir, ["reset", "--hard", state.head]);
  } else if (state.head) {
    await gitWorkResult(user, workdir, ["update-ref", "--no-deref", "HEAD", state.head]);
    await gitWorkResult(user, workdir, ["reset", "--hard", state.head]);
  }
  await restoreState(user, workdir, state.tree);
  if (!after) return;
  const added: string[] = after.ignoredPaths.filter((path) => !state.ignoredPaths.includes(path));
  for (const path of added.filter((entry) => entry.endsWith("/"))) await removeAs(user, workdir, path.slice(0, -1));
  await removeFilesAs(user, workdir, added.filter((entry) => !entry.endsWith("/")));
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
