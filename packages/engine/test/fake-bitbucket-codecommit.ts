import { execFileSync } from "node:child_process";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./tmp";

export type BitbucketPr = {
  id: number;
  title: string;
  description: string;
  state: "OPEN" | "MERGED" | "DECLINED";
  draft: boolean;
  sourceBranch: string;
  target: string;
  sourceCommit: string;
  participants: { state: "approved" | "changes_requested" }[];
  createdOn: string;
};

export type BitbucketState = {
  offline: boolean;
  remote: string;
  prs: BitbucketPr[];
  statuses: Record<string, { name: string; state: "SUCCESSFUL" | "FAILED" | "INPROGRESS" | "STOPPED"; url?: string; description?: string }[]>;
  mergeability: { status: "PASSED" | "FAILED" | "UNKNOWN"; reason?: "clean" | "conflicts" | "merge_impossible" };
  comments: { id: number; content: { raw: string }; user: { display_name: string }; created_on: string; deleted?: boolean }[];
  calls: string[];
  argvs: string[][];
  fail: string | null;
};

const bitbucketCurl = (stateFile: string) => `#!/usr/bin/env node
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const stateFile = ${JSON.stringify(stateFile)};
const read = () => JSON.parse(fs.readFileSync(stateFile, "utf8"));
const write = (s) => fs.writeFileSync(stateFile, JSON.stringify(s, null, 2));
const args = process.argv.slice(2);
const value = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const method = value("-X") || "GET";
const url = args.at(-1);
const body = value("-d");
const s = read();
const remote = s.remote;
s.calls.push(method + " " + url);
s.argvs.push(args);
write(s);
const fail = (status, message) => { process.stderr.write(message + "\\n"); process.exit(status); };
if (s.offline) fail(22, "curl: (22) The requested URL returned error: 503");
if (s.fail) fail(22, "curl: (22) The requested URL returned error: " + s.fail);
const path = url.replace("https://api.bitbucket.org/2.0", "").split("?")[0];
const head = (branch) => execFileSync("git", ["--git-dir", remote, "rev-parse", "refs/heads/" + branch], { encoding: "utf8" }).trim();
const api = (pr, withParticipants) => ({
  id: pr.id, title: pr.title, summary: { raw: pr.description }, state: pr.state, draft: pr.draft,
  source: { branch: { name: pr.sourceBranch }, commit: { hash: head(pr.sourceBranch) } },
  destination: { branch: { name: pr.target } },
  links: { html: { href: "https://bitbucket.org/acme/shop/pull-requests/" + pr.id } },
  participants: withParticipants ? pr.participants : undefined, created_on: pr.createdOn,
});
const pr = () => s.prs.find((p) => p.id === Number(/pullrequests\\/(\\d+)/.exec(path)?.[1]));
if (path.includes("/mergeability/checks")) {
  process.stdout.write(JSON.stringify({ values: [{ type: "git_mergeability_check", ...s.mergeability, required: true, blocking: s.mergeability.status === "FAILED" }] }) + "\\n");
} else if (path.includes("/comments")) {
  process.stdout.write(JSON.stringify({ values: s.comments }) + "\\n");
} else if (path.includes("/statuses")) {
  process.stdout.write(JSON.stringify({ values: s.statuses["*"] ?? [] }) + "\\n");
} else if (/\\/pullrequests\\/\\d+$/.test(path) && method === "GET") {
  process.stdout.write(JSON.stringify(api(pr(), true)) + "\\n");
} else if (/\\/pullrequests\\/\\d+$/.test(path) && method === "PUT") {
  const p = pr();
  const update = JSON.parse(body);
  if (update.title !== undefined) p.title = update.title;
  if (update.description !== undefined) p.description = update.description;
  if (update.draft !== undefined) p.draft = update.draft;
  if (update.destination) p.target = update.destination.branch.name;
  write(s);
  process.stdout.write(JSON.stringify(api(p, true)) + "\\n");
} else if (/\\/pullrequests\\/?$/.test(path) && method === "GET") {
  process.stdout.write(JSON.stringify({ values: s.prs.map((p) => api(p, false)) }) + "\\n");
} else if (/\\/pullrequests\\/?$/.test(path) && method === "POST") {
  const create = JSON.parse(body);
  const p = {
    id: s.prs.length + 1, title: create.title, description: create.description || "", state: "OPEN",
    draft: create.draft === true, sourceBranch: create.source.branch.name, target: create.destination.branch.name,
    sourceCommit: head(create.source.branch.name), participants: [], createdOn: new Date().toISOString(),
  };
  s.prs.push(p);
  write(s);
  process.stdout.write(JSON.stringify(api(p, true)) + "\\n");
} else {
  fail(22, "curl: (22) The requested URL returned error: 404");
}
`;

export class FakeBitbucket {
  private constructor(readonly root: string, readonly stateFile: string) {}

  static async start(): Promise<FakeBitbucket> {
    const root: string = await tempDir();
    const bin: string = join(root, "bin");
    const home: string = join(root, "home");
    const stateFile: string = join(root, "state.json");
    for (const dir of [bin, home]) await mkdir(dir, { recursive: true });
    await writeFile(join(bin, "curl"), bitbucketCurl(stateFile), { mode: 0o755 });
    await chmod(join(bin, "curl"), 0o755);
    await writeFile(join(home, ".gitconfig"), `[user]\n\tname = Test\n\temail = test@example.com\n[url "${join(root, "remotes")}/"]\n\tinsteadOf = https://bitbucket.org/\n[credential]\n\thelper = "!f() { echo username=ada; echo password=token; }; f"\n`);
    await mkdir(join(root, "remotes"), { recursive: true });
    process.env.PATH = `${bin}:${process.env.PATH}`;
    process.env.HOME = home;
    const forge = new FakeBitbucket(root, stateFile);
    await forge.write({ offline: false, remote: "", prs: [], statuses: {}, mergeability: { status: "PASSED", reason: "clean" }, comments: [], calls: [], argvs: [], fail: null });
    return forge;
  }

  async createRepo(name: string, branch = "main"): Promise<string> {
    const remote: string = await createRemote(this.root, name, branch);
    await this.set({ remote });
    return remote;
  }

  async state(): Promise<BitbucketState> {
    return JSON.parse(await readFile(this.stateFile, "utf8")) as BitbucketState;
  }

  async write(state: BitbucketState): Promise<void> {
    await writeFile(this.stateFile, JSON.stringify(state, null, 2));
  }

  async set(patch: Partial<BitbucketState>): Promise<void> {
    await this.write({ ...(await this.state()), ...patch });
  }
}

export type CodeCommitPr = {
  id: string;
  title: string;
  description: string;
  status: "OPEN" | "CLOSED";
  merged: boolean;
  source: string;
  target: string;
  sourceCommit: string;
  destinationCommit: string;
};

export type CodeCommitState = {
  remote: string;
  prs: CodeCommitPr[];
  comments: { commentId: string; content: string; authorArn: string; deleted?: boolean; creationDate: string }[];
  conflicts: boolean;
  calls: string[];
  fail: string | null;
  hang: string | null;
};

const codeCommitAws = (stateFile: string) => `#!/usr/bin/env node
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const stateFile = ${JSON.stringify(stateFile)};
const read = () => JSON.parse(fs.readFileSync(stateFile, "utf8"));
const write = (s) => fs.writeFileSync(stateFile, JSON.stringify(s, null, 2));
const args = process.argv.slice(2);
const value = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const s = read();
const remote = s.remote;
s.calls.push(args.join(" "));
write(s);
const fail = (message) => { process.stderr.write(message + "\\n"); process.exit(255); };
if (s.fail) fail(s.fail);
const command = args.find((arg) => ["list-pull-requests", "get-pull-request", "create-pull-request", "update-pull-request-title", "update-pull-request-description", "get-merge-conflicts", "get-comments-for-pull-request", "credential-helper"].includes(arg));
if (command === "credential-helper") { process.stdout.write("username=ada\\npassword=token\\n"); process.exit(0); }
const head = (branch) => execFileSync("git", ["--git-dir", remote, "rev-parse", "refs/heads/" + branch], { encoding: "utf8" }).trim();
const api = (pr) => ({
  pullRequestId: pr.id, title: pr.title, description: pr.description,
  pullRequestStatus: pr.status, authorArn: "arn:aws:iam::123456789012:user/ada",
  creationDate: "2026-12-06T10:00:00.000000+00:00",
  pullRequestTargets: [{
    repositoryName: "shop", sourceReference: pr.source, destinationReference: pr.target,
    sourceCommit: head(pr.source), destinationCommit: head(pr.target),
    mergeMetadata: { isMerged: pr.merged },
  }],
});
if (command === "list-pull-requests") {
  const status = value("--pull-request-status") || "OPEN";
  process.stdout.write(JSON.stringify(s.prs.filter((pr) => pr.status === status).map((pr) => pr.id)) + "\\n");
} else if (command === "get-pull-request") {
  const pr = s.prs.find((p) => p.id === value("--pull-request-id"));
  if (!pr) fail("PullRequestDoesNotExistException");
  process.stdout.write(JSON.stringify({ pullRequest: api(pr) }) + "\\n");
} else if (command === "create-pull-request") {
  const input = value("--cli-input-json") ? JSON.parse(value("--cli-input-json")) : {};
  const targetSpec = input.targets?.[0] ?? {};
  const pr = {
    id: String(s.prs.length + 1), title: input.title ?? value("--title"), description: input.description ?? value("--description") ?? "",
    status: "OPEN", merged: false, source: targetSpec.sourceReference, target: targetSpec.destinationReference,
    sourceCommit: "", destinationCommit: "",
  };
  s.prs.push(pr);
  write(s);
  if (s.hang === "create-pull-request") Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  process.stdout.write(JSON.stringify({ pullRequest: api(pr) }) + "\\n");
} else if (command === "update-pull-request-title") {
  const pr = s.prs.find((p) => p.id === value("--pull-request-id"));
  if (!pr) fail("PullRequestDoesNotExistException");
  pr.title = value("--title");
  write(s);
  process.stdout.write(JSON.stringify({ pullRequest: api(pr) }) + "\\n");
} else if (command === "update-pull-request-description") {
  const pr = s.prs.find((p) => p.id === value("--pull-request-id"));
  if (!pr) fail("PullRequestDoesNotExistException");
  pr.description = value("--description");
  write(s);
  process.stdout.write(JSON.stringify({ pullRequest: api(pr) }) + "\\n");
} else if (command === "get-merge-conflicts") {
  process.stdout.write(JSON.stringify({ mergeable: !s.conflicts, conflictMetadataList: [] }) + "\\n");
} else if (command === "get-comments-for-pull-request") {
  process.stdout.write(JSON.stringify({ commentsForPullRequestData: [{ pullRequestId: value("--pull-request-id"), comments: s.comments }] }) + "\\n");
} else {
  fail("unknown codecommit command " + args.join(" "));
}
`;

export class FakeCodeCommit {
  private constructor(readonly root: string, readonly stateFile: string) {}

  static async start(): Promise<FakeCodeCommit> {
    const root: string = await tempDir();
    const bin: string = join(root, "bin");
    const home: string = join(root, "home");
    const stateFile: string = join(root, "state.json");
    for (const dir of [bin, home]) await mkdir(dir, { recursive: true });
    await writeFile(join(bin, "aws"), codeCommitAws(stateFile), { mode: 0o755 });
    await chmod(join(bin, "aws"), 0o755);
    await writeFile(join(home, ".gitconfig"), `[user]\n\tname = Test\n\temail = test@example.com\n[url "${join(root, "remotes")}/"]\n\tinsteadOf = https://git-codecommit.eu-south-1.amazonaws.com/\n`);
    await mkdir(join(root, "remotes"), { recursive: true });
    process.env.PATH = `${bin}:${process.env.PATH}`;
    process.env.HOME = home;
    const forge = new FakeCodeCommit(root, stateFile);
    await forge.write({ remote: "", prs: [], comments: [], conflicts: false, calls: [], fail: null, hang: null });
    return forge;
  }

  async createRepo(name: string, branch = "main"): Promise<string> {
    const remote: string = await createRemote(this.root, name, branch);
    await this.set({ remote });
    return remote;
  }

  async state(): Promise<CodeCommitState> {
    return JSON.parse(await readFile(this.stateFile, "utf8")) as CodeCommitState;
  }

  async write(state: CodeCommitState): Promise<void> {
    await writeFile(this.stateFile, JSON.stringify(state, null, 2));
  }

  async set(patch: Partial<CodeCommitState>): Promise<void> {
    await this.write({ ...(await this.state()), ...patch });
  }
}

export async function createRemote(root: string, name: string, branch = "main"): Promise<string> {
  const remote: string = join(root, "remotes", `${name}.git`);
  mkdirSync(join(root, "remotes", name.split("/").slice(0, -1).join("/")), { recursive: true });
  execFileSync("git", ["init", "-q", "--bare", "-b", branch, remote]);
  const tree: string = execFileSync("git", ["--git-dir", remote, "mktree"], { input: "", encoding: "utf8" }).trim();
  const commit: string = execFileSync("git", ["--git-dir", remote, "commit-tree", tree, "-m", "Initial commit"], { encoding: "utf8" }).trim();
  execFileSync("git", ["--git-dir", remote, "update-ref", `refs/heads/${branch}`, commit]);
  return remote;
}
