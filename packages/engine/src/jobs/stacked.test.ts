import { cp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { setTestConfiguration } from "../../test/configuration";
import { createProjectWithWorkflows } from "../../test/project";
import { shippedTemplates, tempDir } from "../../test/tmp";
import { Engine } from "../main";
import { gitApp } from "../workdir/git-as";
import { branchHead } from "../workdir/repo";
import { jobCommit } from "./stacked";

const nodes = (marker: string): Record<string, object> => ({
  "write-own": {
    name: "write-own",
    description: "writes a file named after the job",
    kind: "command",
    script: 'echo "$PECORE_JOB_TITLE" > "$PECORE_JOB_TITLE.txt"',
    outcomes: ["done"],
    filesAccess: "write",
    outcomeRules: [{ exitCode: 0, outcome: "done" }],
    timeoutSec: 30,
  },
  deliver: {
    name: "deliver",
    description: "pretends to open a pull request",
    kind: "command",
    account: "git-fixture",
    script: `jq -nc --arg url "https://forge.example.com/pr/$PECORE_JOB_ID" '{title:"Work",body:"",url:$url}'`,
    probe: ["/bin/sh", "-c", "exit 0"],
    mergedCheck: ["/bin/sh", "-c", `test -f ${marker} && echo MERGED || true`],
    outcomes: ["opened"],
    outputs: { opened: "pull_request" },
    filesAccess: "none",
    outcomeRules: [{ exitCode: 0, outcome: "opened" }],
    outputRules: { opened: { stdoutJson: "" } },
    timeoutSec: 30,
  },
});

const workflows: Record<string, object> = {
  plain: {
    name: "plain",
    description: "write and commit",
    start: "write",
    nodes: { write: { use: "write-own" }, commit: { use: "git-commit" } },
    edges: [
      { from: "write", on: "done", to: "commit" },
    ],
    ends: [
      { from: "commit", on: "success", result: "succeeded" },
      { from: "commit", on: "failure", result: "failed" },
    ],
  },
  reviewed: {
    name: "reviewed",
    description: "write, human review, commit",
    start: "write",
    nodes: { write: { use: "write-own" }, human: { use: "human-code-review" }, commit: { use: "git-commit" } },
    edges: [
      { from: "write", on: "done", to: "human" },
      { from: "human", on: "approved", to: "commit" },
    ],
    ends: [
      { from: "human", on: "changes_requested", result: "not_delivered" },
      { from: "human", on: "rejected", result: "not_delivered" },
      { from: "commit", on: "success", result: "succeeded" },
      { from: "commit", on: "failure", result: "failed" },
    ],
  },
  delivered: {
    name: "delivered",
    description: "write, commit, deliver",
    start: "write",
    nodes: { write: { use: "write-own" }, commit: { use: "git-commit" }, deliver: { use: "deliver" } },
    edges: [
      { from: "write", on: "done", to: "commit" },
      { from: "commit", on: "success", to: "deliver" },
    ],
    ends: [
      { from: "commit", on: "failure", result: "failed" },
      { from: "deliver", on: "opened", result: "succeeded" },
    ],
  },
  "no-commit": {
    name: "no-commit",
    description: "only writes",
    start: "write",
    nodes: { write: { use: "write-own" } },
    ends: [{ from: "write", on: "done", result: "succeeded" }],
  },
};

async function until<T>(fn: () => T | undefined | false | Promise<T | undefined | false>, ms = 20000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
}

async function setup() {
  const root = await tempDir();
  const marker = join(root, "merged");
  const lib = join(root, "templates");
  await cp(shippedTemplates, lib, { recursive: true });
  for (const [name, n] of Object.entries(nodes(marker))) await writeFile(join(lib, "nodes", `${name}.json`), JSON.stringify(n));
  for (const [name, r] of Object.entries(workflows)) await writeFile(join(lib, "workflows", `${name}.json`), JSON.stringify(r));
  const home: string = join(root, "home");
  await setTestConfiguration(home, "accounts", { accounts: [{ id: "git-fixture", kind: "forge", forge: "git", tool: "git", host: "forge.example.com", user: "", author: { name: "", email: "" } }] });
  const engine = await Engine.start({ home, templates: lib });
  await createProjectWithWorkflows(engine, { id: "demo", name: "Demo", repo: null }, Object.keys(workflows));
  const p = engine.project("demo");
  const repo = join(p.ctx.dir, "repo.git");
  const job = (id: string) => p.executor.job(id);
  const files = async (id: string) => (await gitApp(repo, ["ls-tree", "--name-only", `refs/heads/factory/${id}`])).trim().split("\n").sort();
  const sha = (id: string): string => jobCommit(p.ctx.db, p.ctx.db.events(id))!;
  const openItem = (jobId: string | null, kind = "human-node") =>
    p.ctx.db.db.prepare("SELECT id, subject_hash FROM human_queue WHERE (? IS NULL OR job_id = ?) AND kind = ? AND state = 'open'").get(jobId, jobId, kind) as { id: string; subject_hash: string } | undefined;
  return { root, marker, engine, p, repo, job, files, sha, openItem };
}

describe("stacked jobs (4.6, decision 10)", () => {
  it("records all inline comments and the general note in one human review", async () => {
    const { engine, p, job, openItem } = await setup();
    try {
      const id: string = await engine.createJob("demo", { title: "Review", request: "Add Review.txt", workflow: "reviewed" });
      const item = await until(() => openItem(id));
      const review = { summary: "Revise the file", comments: [
        { location: { path: "Review.txt", side: "head" as const, startLine: 1, endLine: 1 }, body: "Use the requested name." },
        { location: { path: "main.txt", side: "head" as const, startLine: 3, endLine: 3 }, body: "Keep this behaviour." },
      ] };
      await p.executor.answer(item.id, "changes_requested", review.summary, item.subject_hash, review);
      await until(() => job(id).state === "not_delivered");
      const artifacts = p.executor.artifacts(id).filter(({ type }) => type === "code_review");
      expect(artifacts).toHaveLength(1);
      expect(JSON.parse(p.ctx.db.requireArtifact(artifacts[0]!).toString("utf8"))).toMatchObject({
        reviews: [{
          verdict: "changes_requested",
          summary: "Revise the file",
          comments: [
            { location: { path: "Review.txt", side: "head", startLine: 1, endLine: 1 }, body: "Use the requested name." },
            { location: { path: "main.txt", side: "head", startLine: 3, endLine: 3 }, body: "Keep this behaviour." },
          ],
        }],
      });
    } finally {
      await engine.shutdown();
    }
  });

  it("a child waits for its parent, then starts from the parent's commit and targets the parent's branch", async () => {
    const { engine, p, job, files, sha, openItem } = await setup();
    const parent = await engine.createJob("demo", { title: "parent", request: "x", workflow: "reviewed" });
    const child = await engine.createJob("demo", { title: "child", request: "y", workflow: "plain", parentJobId: parent });
    expect(job(child)).toMatchObject({ state: "queued", waiting_reason: "parent_job", parent_job_id: parent, target: `factory/${parent}` });
    await until(() => openItem(parent));
    expect(job(child).state).toBe("queued");
    const item = openItem(parent)!;
    await p.executor.answer(item.id, "approved", null, item.subject_hash);
    await until(() => job(child).state === "succeeded");
    expect(job(child).base).toBe(await sha(parent));
    expect(await files(child)).toEqual(["child.txt", "parent.txt"]);
    await engine.shutdown();
  });

  it("a child of a stopped parent shows parent_failed, and a parent with live children cannot be deleted", async () => {
    const { engine, p, job, openItem } = await setup();
    const parent = await engine.createJob("demo", { title: "parent", request: "x", workflow: "reviewed" });
    const child = await engine.createJob("demo", { title: "child", request: "y", workflow: "plain", parentJobId: parent });
    await until(() => openItem(parent));
    await p.executor.stop(parent);
    expect(job(child)).toMatchObject({ state: "queued", waiting_reason: "parent_failed" });
    await expect(p.executor.remove(parent)).rejects.toThrow("children");
    await p.executor.stop(child);
    await p.executor.remove(parent);
    await engine.shutdown();
  });

  it("refuses a parent whose workflow has no commit node", async () => {
    const { engine } = await setup();
    const parent = await engine.createJob("demo", { title: "parent", request: "x", workflow: "no-commit" });
    await expect(engine.createJob("demo", { title: "child", request: "y", workflow: "plain", parentJobId: parent })).rejects.toThrow("no commit node");
    await engine.shutdown();
  });

  async function moveMain(repo: string): Promise<string> {
    const main = (await branchHead(repo, "main"))!;
    const blob = (await gitApp(repo, ["hash-object", "-w", "--stdin"], { input: "m\n" })).trim();
    const tree = (await gitApp(repo, ["mktree"], { input: `100644 blob ${blob}\tmain.txt\n` })).trim();
    const moved = (await gitApp(repo, ["commit-tree", tree, "-p", main, "-m", "main moved"])).trim();
    await gitApp(repo, ["update-ref", "refs/heads/main", moved]);
    return moved;
  }

  it("a running or finished job keeps its base when the target moves; realign is only for queued jobs", async () => {
    const { engine, p, repo, job, sha, openItem } = await setup();
    const parent = await engine.createJob("demo", { title: "parent", request: "x", workflow: "plain" });
    const child = await engine.createJob("demo", { title: "child", request: "y", workflow: "reviewed", parentJobId: parent });
    const review = await until(() => openItem(child));
    const first = await sha(parent);
    await moveMain(repo);
    await expect(p.executor.requestBaseChange(parent, "realign", "main")).rejects.toThrow("queued");
    expect(job(child)).toMatchObject({ state: "waiting", waiting_reason: "human", base: first });
    expect(openItem(child)).toEqual(review);
    await p.executor.answer(review.id, "approved", null, review.subject_hash);
    await until(() => job(child).state === "succeeded");
    expect(job(child).base).toBe(first);
    await engine.shutdown();
  });

  it("realign moves a queued job to the current target head and still refuses a stopped job", async () => {
    const { engine, p, repo, job } = await setup();
    const parent = await engine.createJob("demo", { title: "parent", request: "x", workflow: "reviewed" });
    const child = await engine.createJob("demo", { title: "child", request: "y", workflow: "plain", parentJobId: parent });
    const main = await moveMain(repo);
    await p.executor.requestBaseChange(child, "realign", "main");
    expect(job(child)).toMatchObject({ state: "queued", target: "main", base: main });
    await p.executor.stop(parent);
    await expect(p.executor.requestBaseChange(parent, "realign", "main")).rejects.toThrow("queued");
    await p.executor.stop(child);
    await engine.shutdown();
  });

  it("merge detection moves the children to the parent's target with base at its head (decision 10)", async () => {
    const { marker, engine, p, repo, job, openItem } = await setup();
    const parent = await engine.createJob("demo", { title: "parent", request: "x", workflow: "delivered" });
    await until(() => job(parent).state === "succeeded");
    const child = await engine.createJob("demo", { title: "child", request: "y", workflow: "reviewed", parentJobId: parent });
    await until(() => openItem(child));
    expect(await p.executor.checkMerge(parent)).toBe(false);
    expect(job(parent)).toMatchObject({ state: "succeeded", merged_at: null });
    expect(p.ctx.db.events(parent).filter((e) => e.type === "effect.requested" && e.payload.node === "delivery-retarget")).toHaveLength(0);
    await writeFile(marker, "");
    await p.executor.checkPullRequests();
    expect(job(parent).merged_at).not.toBeNull();
    expect(job(child)).toMatchObject({ state: "waiting", target: "main" });
    const review = openItem(child)!;
    await p.executor.answer(review.id, "approved", null, review.subject_hash);
    await until(() => job(child).state === "succeeded");
    const main = await branchHead(repo, "main");
    await until(() => job(child).base === main);
    await engine.shutdown();
  });
});
