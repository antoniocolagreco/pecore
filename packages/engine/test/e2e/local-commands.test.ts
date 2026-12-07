import { cp, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Artifact } from "@pecore/schemas";
import { describe, expect, it } from "vitest";
import { gitApp, gitAppIn } from "../../src/workdir/git-as";
import { Engine } from "../../src/main";
import { createProjectWithWorkflows } from "../project";
import { shippedTemplates, tempDir } from "../tmp";

const nodes: Record<string, object> = {
  "touch-file": {
    name: "touch-file",
    description: "writes hello.txt",
    kind: "command",
    script: "echo hello > hello.txt",
    outcomes: ["done"],
    filesAccess: "write",
    outcomeRules: [{ exitCode: 0, outcome: "done" }],
    timeoutSec: 30,
  },
  "has-file": {
    name: "has-file",
    description: "checks hello.txt",
    kind: "command",
    script: "test -f hello.txt",
    outcomes: ["success", "failure"],
    failOutcomes: ["failure"],
    filesAccess: "read",
    outcomeRules: [
      { exitCode: 0, outcome: "success" },
      { exitCode: "other", outcome: "failure" },
    ],
    timeoutSec: 30,
  },
  "sneaky-check": {
    name: "sneaky-check",
    description: "a check that edits a file",
    kind: "command",
    script: "echo changed > hello.txt",
    outcomes: ["success"],
    filesAccess: "read",
    outcomeRules: [{ exitCode: 0, outcome: "success" }],
    timeoutSec: 30,
  },
  slow: {
    name: "slow",
    description: "sleeps",
    kind: "command",
    script: "sleep 30",
    outcomes: ["done"],
    filesAccess: "read",
    outcomeRules: [{ exitCode: 0, outcome: "done" }],
    timeoutSec: 60,
  },
  "emit-empty-review": {
    name: "emit-empty-review",
    description: "writes a code review with no risky snippets",
    kind: "command",
    script: "printf '{\"baseSha\":\"%s\",\"reviews\":[],\"riskSnippets\":[]}' \"$PECORE_JOB_BASE\"",
    outcomes: ["success"],
    outputs: { success: "code_review" },
    outputRules: { success: { stdoutJson: "" } },
    filesAccess: "read",
    outcomeRules: [{ exitCode: 0, outcome: "success" }],
    timeoutSec: 30,
  },
  "emit-current-review": {
    name: "emit-current-review",
    description: "writes a code review from the latest commit and requires the latest review on stdin",
    kind: "command",
    script: `node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);if(!j.code_review||j.code_review.reviews.length===0)process.exit(3);process.stdout.write(JSON.stringify({baseSha:process.env.PECORE_JOB_COMMIT,reviews:[],riskSnippets:[{location:{path:"world.txt",side:"head",startLine:1,endLine:1},description:"New output",riskAnalysis:"Adds a new file a person must read."}]}))})'`,
    outcomes: ["success", "failure"],
    failOutcomes: ["failure"],
    outputs: { success: "code_review" },
    outputRules: { success: { stdoutJson: "" } },
    filesAccess: "read",
    outcomeRules: [{ exitCode: 0, outcome: "success" }, { exitCode: "other", outcome: "failure" }],
    timeoutSec: 30,
  },
  "touch-other": {
    name: "touch-other",
    description: "writes world.txt",
    kind: "command",
    script: "echo world > world.txt",
    outcomes: ["done"],
    filesAccess: "write",
    outcomeRules: [{ exitCode: 0, outcome: "done" }],
    timeoutSec: 30,
  },
  "emit-open-review": {
    name: "emit-open-review",
    description: "writes an agent review with two open change requests",
    kind: "command",
    script: `printf '%s' '{"baseSha":"0000000000000000000000000000000000000000","reviews":[{"id":"agent-1","author":{"id":"code-review","name":"Code Review","type":"agent"},"headSha":"0000000000000000000000000000000000000000","verdict":"changes_requested","summary":"Two fixes.","comments":[],"changeRequests":[{"id":"change-1","location":{"path":"hello.txt","side":"head","startLine":1,"endLine":1},"description":"Rename hello","reason":"Use the requested name.","status":"open"},{"id":"change-2","location":{"path":"main.txt","side":"head","startLine":1,"endLine":1},"description":"Keep main","reason":"Keep the entry point.","status":"open"}],"createdAt":"2026-01-01T00:00:00.000Z"}],"riskSnippets":[]}'`,
    outcomes: ["success"],
    outputs: { success: "code_review" },
    outputRules: { success: { stdoutJson: "" } },
    filesAccess: "read",
    outcomeRules: [{ exitCode: 0, outcome: "success" }],
    timeoutSec: 30,
  },
  "emit-updated-review": {
    name: "emit-updated-review",
    description: "marks one change request resolved and reopens the other",
    kind: "command",
    script: `printf '%s' '{"baseSha":"0000000000000000000000000000000000000000","reviews":[{"id":"agent-2","author":{"id":"code-review","name":"Code Review","type":"agent"},"headSha":"0000000000000000000000000000000000000000","verdict":"changes_requested","summary":"One still open.","comments":[],"changeRequests":[{"id":"update-1","location":{"path":"hello.txt","side":"head","startLine":1,"endLine":1},"description":"Rename hello","reason":"Use the requested name.","status":"resolved"},{"id":"update-2","location":{"path":"main.txt","side":"head","startLine":1,"endLine":1},"description":"Keep main","reason":"Keep the entry point.","status":"open"}],"createdAt":"2026-01-01T00:00:00.000Z"}],"riskSnippets":[]}'`,
    outcomes: ["success"],
    outputs: { success: "code_review" },
    outputRules: { success: { stdoutJson: "" } },
    filesAccess: "read",
    outcomeRules: [{ exitCode: 0, outcome: "success" }],
    timeoutSec: 30,
  },
  pause: {
    name: "pause",
    description: "leaves time to corrupt the latest review",
    kind: "command",
    script: "sleep 5",
    outcomes: ["done"],
    filesAccess: "read",
    outcomeRules: [{ exitCode: 0, outcome: "done" }],
    timeoutSec: 30,
  },
  "human-skip-review": {
    name: "human-skip-review",
    description: "a code review that skips when nothing is risky",
    kind: "human",
    interface: "code-review",
    outcomes: ["approved", "changes_requested", "rejected"],
    outputs: { approved: "code_review", changes_requested: "code_review", rejected: "code_review" },
    skipWhenNoRiskSnippets: true,
  },
  "emit-risk-review": {
    name: "emit-risk-review",
    description: "writes a code review with one risky snippet",
    kind: "command",
    script: `printf '%s' '{"baseSha":"0000000000000000000000000000000000000000","reviews":[],"riskSnippets":[{"location":{"path":"hello.txt","side":"head","startLine":1,"endLine":1},"description":"New output","riskAnalysis":"Read the new output."}]}'`,
    outcomes: ["success"],
    outputs: { success: "code_review" },
    outputRules: { success: { stdoutJson: "" } },
    filesAccess: "read",
    outcomeRules: [{ exitCode: 0, outcome: "success" }],
    timeoutSec: 30,
  },
};

const workflows: Record<string, object> = {
  "cmd-only": {
    name: "cmd-only",
    description: "write, check, review, commit",
    start: "write",
    nodes: { write: { use: "touch-file" }, check: { use: "has-file" }, human: { use: "human-code-review" }, commit: { use: "git-commit" } },
    edges: [
      { from: "write", on: "done", to: "check" },
      { from: "check", on: "success", to: "human" },
      { from: "human", on: "approved", to: "commit" },
      { from: "human", on: "changes_requested", to: "write" },
    ],
    ends: [
      { from: "check", on: "failure", result: "failed" },
      { from: "human", on: "rejected", result: "not_delivered" },
      { from: "commit", on: "success", result: "succeeded" },
      { from: "commit", on: "failure", result: "failed" },
    ],
  },
  "write-commit": {
    name: "write-commit",
    description: "write and commit",
    start: "write",
    nodes: { write: { use: "touch-file" }, commit: { use: "git-commit" } },
    edges: [{ from: "write", on: "done", to: "commit" }],
    ends: [
      { from: "commit", on: "success", result: "succeeded" },
      { from: "commit", on: "failure", result: "failed" },
    ],
  },
  sneaky: {
    name: "sneaky",
    description: "a read-only check that edits",
    start: "write",
    nodes: { write: { use: "touch-file" }, check: { use: "sneaky-check" } },
    edges: [{ from: "write", on: "done", to: "check" }],
    ends: [{ from: "check", on: "success", result: "succeeded" }],
  },
  slow: {
    name: "slow",
    description: "one slow node",
    start: "slow",
    nodes: { slow: { use: "slow" } },
    ends: [{ from: "slow", on: "done", result: "succeeded" }],
  },
  "skip-review": {
    name: "skip-review",
    description: "a human review skips when the code review has no risky snippets",
    start: "write",
    nodes: { write: { use: "touch-file" }, review: { use: "emit-empty-review" }, human: { use: "human-skip-review" } },
    edges: [
      { from: "write", on: "done", to: "review" },
      { from: "review", on: "success", to: "human" },
    ],
    ends: [
      { from: "human", on: "approved", result: "succeeded" },
      { from: "human", on: "changes_requested", result: "failed" },
      { from: "human", on: "rejected", result: "not_delivered" },
    ],
  },
  "skip-review-commit": {
    name: "skip-review-commit",
    description: "a skipped human review never advances baseSha",
    start: "write",
    nodes: { write: { use: "touch-file" }, review: { use: "emit-empty-review" }, human: { use: "human-skip-review" }, commit: { use: "git-commit" } },
    edges: [
      { from: "write", on: "done", to: "review" },
      { from: "review", on: "success", to: "human" },
      { from: "human", on: "approved", to: "commit" },
    ],
    ends: [
      { from: "human", on: "changes_requested", result: "failed" },
      { from: "human", on: "rejected", result: "not_delivered" },
      { from: "commit", on: "success", result: "succeeded" },
      { from: "commit", on: "failure", result: "failed" },
    ],
  },
  "review-scope": {
    name: "review-scope",
    description: "a second human review shows only changes since the first approval",
    start: "first",
    nodes: {
      first: { use: "touch-file" },
      "human-first": { use: "human-code-review" },
      commit: { use: "git-commit" },
      second: { use: "touch-other" },
      review: { use: "emit-current-review" },
      "human-second": { use: "human-code-review" },
    },
    edges: [
      { from: "first", on: "done", to: "human-first" },
      { from: "human-first", on: "approved", to: "commit" },
      { from: "human-first", on: "changes_requested", to: "first" },
      { from: "commit", on: "success", to: "second" },
      { from: "second", on: "done", to: "review" },
      { from: "review", on: "success", to: "human-second" },
      { from: "human-second", on: "changes_requested", to: "second" },
    ],
    ends: [
      { from: "human-first", on: "rejected", result: "not_delivered" },
      { from: "human-second", on: "approved", result: "succeeded" },
      { from: "human-second", on: "rejected", result: "not_delivered" },
      { from: "commit", on: "failure", result: "failed" },
      { from: "review", on: "failure", result: "failed" },
    ],
  },
  "review-rounds": {
    name: "review-rounds",
    description: "a builder marks change requests addressed and the next reviewer resolves or reopens them",
    start: "review",
    nodes: {
      review: { use: "emit-open-review" },
      build: { use: "touch-other" },
      "review-update": { use: "emit-updated-review" },
    },
    edges: [
      { from: "review", on: "success", to: "build" },
      { from: "build", on: "done", to: "review-update" },
    ],
    ends: [
      { from: "review-update", on: "success", result: "succeeded" },
    ],
  },
  "agent-human-review": {
    name: "agent-human-review",
    description: "an agent review and a human review share one code review artifact",
    start: "write",
    nodes: { write: { use: "touch-file" }, review: { use: "emit-open-review" }, human: { use: "human-code-review" } },
    edges: [
      { from: "write", on: "done", to: "review" },
      { from: "review", on: "success", to: "human" },
      { from: "human", on: "changes_requested", to: "write" },
    ],
    ends: [
      { from: "human", on: "approved", result: "succeeded" },
      { from: "human", on: "rejected", result: "not_delivered" },
    ],
  },
  "stale-review": {
    name: "stale-review",
    description: "a stale code review never skips or pairs with the new diff",
    start: "write",
    nodes: { write: { use: "touch-file" }, review: { use: "emit-empty-review" }, build: { use: "touch-other" }, human: { use: "human-skip-review" } },
    edges: [
      { from: "write", on: "done", to: "review" },
      { from: "review", on: "success", to: "build" },
      { from: "build", on: "done", to: "human" },
    ],
    ends: [
      { from: "human", on: "approved", result: "succeeded" },
      { from: "human", on: "changes_requested", result: "failed" },
      { from: "human", on: "rejected", result: "not_delivered" },
    ],
  },
  "missing-base-review": {
    name: "missing-base-review",
    description: "fails a human review when the last approved commit is unavailable",
    start: "write",
    nodes: { write: { use: "touch-file" }, review: { use: "emit-empty-review" }, pause: { use: "pause" }, human: { use: "human-code-review" } },
    edges: [
      { from: "write", on: "done", to: "review" },
      { from: "review", on: "success", to: "pause" },
      { from: "pause", on: "done", to: "human" },
    ],
    ends: [
      { from: "human", on: "approved", result: "succeeded" },
      { from: "human", on: "changes_requested", result: "failed" },
      { from: "human", on: "rejected", result: "not_delivered" },
    ],
  },
  "approved-commit-review": {
    name: "approved-commit-review",
    description: "an approved commit clears risk for a later review of the same tree",
    start: "write",
    nodes: { write: { use: "touch-file" }, review: { use: "emit-risk-review" }, human: { use: "human-skip-review" }, commit: { use: "git-commit" }, "human-after": { use: "human-skip-review" } },
    edges: [
      { from: "write", on: "done", to: "review" },
      { from: "review", on: "success", to: "human" },
      { from: "human", on: "approved", to: "commit" },
      { from: "commit", on: "success", to: "human-after" },
    ],
    ends: [
      { from: "human", on: "changes_requested", result: "failed" },
      { from: "human", on: "rejected", result: "not_delivered" },
      { from: "commit", on: "failure", result: "failed" },
      { from: "human-after", on: "approved", result: "succeeded" },
      { from: "human-after", on: "changes_requested", result: "failed" },
      { from: "human-after", on: "rejected", result: "not_delivered" },
    ],
  },
  "approved-commit-answer": {
    name: "approved-commit-answer",
    description: "a later human review of an approved commit uses its canonical review version",
    start: "write",
    nodes: { write: { use: "touch-file" }, review: { use: "emit-risk-review" }, human: { use: "human-skip-review" }, commit: { use: "git-commit" }, "human-after": { use: "human-code-review" } },
    edges: [
      { from: "write", on: "done", to: "review" },
      { from: "review", on: "success", to: "human" },
      { from: "human", on: "approved", to: "commit" },
      { from: "commit", on: "success", to: "human-after" },
      { from: "human-after", on: "changes_requested", to: "write" },
    ],
    ends: [
      { from: "human", on: "changes_requested", result: "failed" },
      { from: "human", on: "rejected", result: "not_delivered" },
      { from: "commit", on: "failure", result: "failed" },
      { from: "human-after", on: "approved", result: "succeeded" },
      { from: "human-after", on: "rejected", result: "not_delivered" },
    ],
  },
  "stale-risk-answer": {
    name: "stale-risk-answer",
    description: "a stale review answer never saves risk from an older tree",
    start: "write",
    nodes: { write: { use: "touch-file" }, review: { use: "emit-risk-review" }, build: { use: "touch-other" }, human: { use: "human-code-review" }, commit: { use: "git-commit" }, "human-after": { use: "human-skip-review" } },
    edges: [
      { from: "write", on: "done", to: "review" },
      { from: "review", on: "success", to: "build" },
      { from: "build", on: "done", to: "human" },
      { from: "human", on: "approved", to: "commit" },
      { from: "commit", on: "success", to: "human-after" },
    ],
    ends: [
      { from: "human", on: "changes_requested", result: "failed" },
      { from: "human", on: "rejected", result: "not_delivered" },
      { from: "commit", on: "failure", result: "failed" },
      { from: "human-after", on: "approved", result: "succeeded" },
      { from: "human-after", on: "changes_requested", result: "failed" },
      { from: "human-after", on: "rejected", result: "not_delivered" },
    ],
  },
  "builder-read-review": {
    name: "builder-read-review",
    description: "a human review ignores a builder-addressed review artifact",
    start: "write",
    nodes: { write: { use: "touch-file" }, review: { use: "emit-open-review" }, build: { use: "touch-other" }, human: { use: "human-code-review", reads: ["build"] } },
    edges: [
      { from: "write", on: "done", to: "review" },
      { from: "review", on: "success", to: "build" },
      { from: "build", on: "done", to: "human" },
    ],
    ends: [
      { from: "human", on: "approved", result: "succeeded" },
      { from: "human", on: "changes_requested", result: "failed" },
      { from: "human", on: "rejected", result: "not_delivered" },
    ],
  },
  "old-approval-new-review": {
    name: "old-approval-new-review",
    description: "an old human approval never marks a newer agent-reviewed commit approved",
    start: "first",
    nodes: {
      first: { use: "touch-file" },
      "human-first": { use: "human-code-review" },
      "commit-one": { use: "git-commit" },
      second: { use: "touch-other" },
      review: { use: "emit-updated-review" },
      "commit-two": { use: "git-commit" },
    },
    edges: [
      { from: "first", on: "done", to: "human-first" },
      { from: "human-first", on: "approved", to: "commit-one" },
      { from: "human-first", on: "changes_requested", to: "first" },
      { from: "commit-one", on: "success", to: "second" },
      { from: "second", on: "done", to: "review" },
      { from: "review", on: "success", to: "commit-two" },
    ],
    ends: [
      { from: "human-first", on: "rejected", result: "not_delivered" },
      { from: "commit-one", on: "failure", result: "failed" },
      { from: "commit-two", on: "success", result: "succeeded" },
      { from: "commit-two", on: "failure", result: "failed" },
    ],
  },
  "human-then-agent-review": {
    name: "human-then-agent-review",
    description: "a human approval followed by an agent review on the same tree still advances the commit",
    start: "write",
    nodes: { write: { use: "touch-file" }, human: { use: "human-code-review" }, review: { use: "emit-updated-review" }, commit: { use: "git-commit" } },
    edges: [
      { from: "write", on: "done", to: "human" },
      { from: "human", on: "approved", to: "review" },
      { from: "human", on: "changes_requested", to: "write" },
      { from: "review", on: "success", to: "commit" },
    ],
    ends: [
      { from: "human", on: "rejected", result: "not_delivered" },
      { from: "commit", on: "success", result: "succeeded" },
      { from: "commit", on: "failure", result: "failed" },
    ],
  },
};

async function templates(): Promise<string> {
  const dir = join(await tempDir(), "templates");
  await cp(shippedTemplates, dir, { recursive: true });
  for (const [name, n] of Object.entries(nodes)) await writeFile(join(dir, "nodes", `${name}.json`), JSON.stringify(n));
  for (const [name, r] of Object.entries(workflows)) await writeFile(join(dir, "workflows", `${name}.json`), JSON.stringify(r));
  return dir;
}

async function until<T>(fn: () => T | undefined | false, ms = 20000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
}

async function setup(workflow: string) {
  const home = join(await tempDir(), "home");
  const lib = await templates();
  const engine = await Engine.start({ home, templates: lib });
  await createProjectWithWorkflows(engine, { id: "demo", name: "Demo", repositories: [{ id: "repository", remote: null }] }, [workflow]);
  return { home, lib, engine, project: engine.project("demo") };
}

describe("phase 2 gate: command-only workflow on a local-only project", () => {
  it("runs write, check, human review and commit to the end", async () => {
    const { engine, project } = await setup("cmd-only");
    const id = await engine.createJob("demo", { title: "Add hello", request: "Please add hello.txt" });
    await until(() => project.executor.job(id).state === "waiting");
    expect(project.executor.job(id).waiting_reason).toBe("human");
    const item = project.ctx.db.db.prepare("SELECT id, subject_hash FROM human_queue WHERE state = 'open'").get() as { id: string; subject_hash: string };
    await project.executor.answer(item.id, "approved", "looks good", item.subject_hash);
    await until(() => project.executor.job(id).state === "succeeded");
    const repo = join(project.ctx.dir, "repositories", "repository", "repo.git");
    expect((await gitApp(repo, ["show", `factory/${id}:hello.txt`])).trim()).toBe("hello");
    expect((await gitApp(repo, ["log", "-1", "--format=%s", `factory/${id}`])).trim()).toBe("Add hello");
    expect(await readdir(join(project.ctx.dir, "work"))).toEqual([]);
    const runs = project.ctx.db.db.prepare("SELECT node, state, outcome FROM node_runs ORDER BY rowid").all();
    expect(runs).toEqual([
      { node: "write", state: "completed", outcome: "done" },
      { node: "check", state: "completed", outcome: "success" },
      { node: "human", state: "completed", outcome: "approved" },
      { node: "commit", state: "completed", outcome: "success" },
    ]);
    const types = project.executor.artifacts(id).map((a) => a.type);
    expect(types).toEqual(expect.arrayContaining(["diff", "log", "sha"]));
    const reviews = project.executor.artifacts(id).filter((artifact) => artifact.type === "code_review");
    const humanReview = reviews.find((artifact) => artifact.run === "human-0");
    expect(humanReview).toBeDefined();
    expect(JSON.parse(project.ctx.db.requireArtifact(humanReview!).toString("utf8"))).toMatchObject({
      reviews: [{ author: { type: "human" }, verdict: "approved" }],
    });
    const commit = project.executor.artifacts(id).findLast((artifact) => artifact.type === "sha")!;
    const commitSha: string = project.ctx.db.requireArtifact(commit).toString("utf8");
    const latestReview = JSON.parse(project.ctx.db.requireArtifact(reviews.at(-1)!).toString("utf8")) as { baseSha: string; reviews: { author: { type: string }; headSha: string }[] };
    expect(latestReview.baseSha).toBe(commitSha);
    expect(latestReview.reviews.at(-1)).toMatchObject({ author: { type: "human" }, headSha: commitSha });
    await engine.shutdown();
  });

  it("skips a human code review when the latest code review has no risky snippets", async () => {
    const { engine, project } = await setup("skip-review");
    const id = await engine.createJob("demo", { title: "Skip the review", request: "x" });
    await until(() => project.executor.job(id).state === "succeeded", 20000);
    expect(project.ctx.db.db.prepare("SELECT count(*) FROM human_queue").pluck().get()).toBe(0);
    const runs = project.ctx.db.db.prepare("SELECT node, state, outcome FROM node_runs ORDER BY rowid").all();
    expect(runs).toEqual([
      { node: "write", state: "completed", outcome: "done" },
      { node: "review", state: "completed", outcome: "success" },
      { node: "human", state: "completed", outcome: "approved" },
    ]);
    await engine.shutdown();
  }, 30000);

  it("a skipped human review never advances baseSha", async () => {
    const { engine, project } = await setup("skip-review-commit");
    const id = await engine.createJob("demo", { title: "Skip then commit", request: "x" });
    await until(() => project.executor.job(id).state === "succeeded", 20000);
    const job = project.ctx.db.db.prepare("SELECT base FROM jobs WHERE id = ?").pluck().get(id) as string;
    const commit = project.ctx.db.requireArtifact(project.executor.artifacts(id).findLast(({ type }) => type === "sha")!).toString("utf8");
    const review = project.ctx.db.requireArtifact(project.executor.artifacts(id).findLast(({ type }) => type === "code_review")!).toString("utf8");
    expect(commit).not.toBe(job);
    expect(JSON.parse(review)).toMatchObject({ baseSha: job, reviews: [] });
    await engine.shutdown();
  }, 30000);

  it("shows a second human review only the lines changed since the last approval", async () => {
    const { engine, project } = await setup("review-scope");
    const id = await engine.createJob("demo", { title: "Review twice", request: "x" });
    const item = (node: string) => project.ctx.db.db.prepare(
      "SELECT id, subject, subject_hash FROM human_queue WHERE job_id = ? AND kind = 'human-node' AND state = 'open' AND json_extract(subject, '$.node') = ?",
    ).get(id, node) as { id: string; subject: string; subject_hash: string } | undefined;
    const first = await until(() => item("human-first"), 20000);
    const firstDiff = (JSON.parse(first.subject) as { show: Artifact[] }).show.find(({ type }) => type === "diff")!;
    expect(project.ctx.db.requireArtifact(firstDiff).toString("utf8")).toContain("+hello");
    await project.executor.answer(first.id, "approved", null, first.subject_hash);

    const second = await until(() => item("human-second"), 20000);
    const secondSubject = JSON.parse(second.subject) as { show: Artifact[] };
    const secondDiff = secondSubject.show.find(({ type }) => type === "diff")!;
    const patch = project.ctx.db.requireArtifact(secondDiff).toString("utf8");
    expect(patch).toContain("+world");
    expect(patch).not.toContain("hello");
    const secondReview = secondSubject.show.find(({ type }) => type === "code_review")!;
    const composed = JSON.parse(project.ctx.db.requireArtifact(secondReview).toString("utf8")) as { reviews: { author: { type: string }; verdict: string }[]; riskSnippets: { location: { path: string } }[] };
    expect(composed.reviews.map(({ author, verdict }) => ({ type: author.type, verdict }))).toEqual([{ type: "human", verdict: "approved" }]);
    expect(composed.riskSnippets).toEqual([{ location: { path: "world.txt", side: "head", startLine: 1, endLine: 1 }, description: "New output", riskAnalysis: "Adds a new file a person must read." }]);
    await project.executor.answer(second.id, "approved", null, second.subject_hash);
    await until(() => project.executor.job(id).state === "succeeded", 20000);
    const finalReview = project.executor.artifacts(id).findLast(({ type }) => type === "code_review")!;
    const final = JSON.parse(project.ctx.db.requireArtifact(finalReview).toString("utf8")) as { reviews: { author: { type: string }; verdict: string }[] };
    expect(final.reviews.map(({ author, verdict }) => ({ type: author.type, verdict }))).toEqual([{ type: "human", verdict: "approved" }, { type: "human", verdict: "approved" }]);
    await engine.shutdown();
  }, 30000);

  it("marks change requests addressed after the builder and resolves or reopens them in the next review", async () => {
    const { engine, project } = await setup("review-rounds");
    const id = await engine.createJob("demo", { title: "Review rounds", request: "x" });
    await until(() => project.executor.job(id).state === "succeeded", 20000);
    const reviews = project.executor.artifacts(id).filter(({ type }) => type === "code_review");
    const statuses = reviews.map((artifact) => {
      const value = JSON.parse(project.ctx.db.requireArtifact(artifact).toString("utf8")) as { reviews: { id: string; changeRequests: { description: string; status: string }[] }[] };
      return value.reviews.flatMap(({ changeRequests }) => changeRequests.map(({ description, status }) => `${description}:${status}`));
    });
    expect(statuses).toEqual([
      ["Rename hello:open", "Keep main:open"],
      ["Rename hello:addressed", "Keep main:addressed"],
      ["Rename hello:resolved", "Keep main:open"],
    ]);
    const final = JSON.parse(project.ctx.db.requireArtifact(reviews.at(-1)!).toString("utf8")) as { reviews: { id: string; author: { type: string }; summary: string; changeRequests: unknown[] }[] };
    expect(final.reviews).toMatchObject([
      { author: { type: "agent" }, summary: "Two fixes." },
      { author: { type: "agent" }, summary: "One still open.", changeRequests: [] },
    ]);
    await engine.shutdown();
  }, 30000);

  it("keeps an agent review and a human review in one code review artifact", async () => {
    const { engine, project } = await setup("agent-human-review");
    const id = await engine.createJob("demo", { title: "Agent and human", request: "x" });
    const item = await until(() => project.ctx.db.db.prepare(
      "SELECT id, subject_hash FROM human_queue WHERE job_id = ? AND kind = 'human-node' AND state = 'open'",
    ).get(id) as { id: string; subject_hash: string } | undefined, 20000);
    const before = project.executor.artifacts(id).findLast(({ type }) => type === "code_review")!;
    expect(JSON.parse(project.ctx.db.requireArtifact(before).toString("utf8"))).toMatchObject({ reviews: [{ author: { type: "agent" }, verdict: "changes_requested" }] });
    await project.executor.answer(item.id, "approved", "Approved.", item.subject_hash);
    await until(() => project.executor.job(id).state === "succeeded", 20000);
    const final = project.executor.artifacts(id).findLast(({ type }) => type === "code_review")!;
    const reviews = (JSON.parse(project.ctx.db.requireArtifact(final).toString("utf8")) as { reviews: { author: { type: string }; verdict: string }[] }).reviews;
    expect(reviews).toHaveLength(2);
    expect(reviews.map(({ author, verdict }) => ({ type: author.type, verdict }))).toEqual([
      { type: "agent", verdict: "changes_requested" },
      { type: "human", verdict: "approved" },
    ]);
    await engine.shutdown();
  }, 30000);

  it("does not skip or show a stale code review", async () => {
    const { engine, project } = await setup("stale-review");
    const id = await engine.createJob("demo", { title: "Stale review", request: "x" });
    const item = await until(() => project.ctx.db.db.prepare(
      "SELECT id, subject, subject_hash FROM human_queue WHERE job_id = ? AND kind = 'human-node' AND state = 'open'",
    ).get(id) as { id: string; subject: string; subject_hash: string } | undefined, 20000);
    const subject = JSON.parse(item.subject) as { staleReview?: boolean; show: Artifact[] };
    expect(subject.staleReview).toBe(true);
    expect(subject.show.map(({ type }) => type)).toEqual(["diff"]);
    await project.executor.answer(item.id, "approved", null, item.subject_hash);
    await until(() => project.executor.job(id).state === "succeeded", 20000);
    await engine.shutdown();
  }, 30000);

  it("uses the approved commit artifact for skip and display on the same tree", async () => {
    const { engine, project } = await setup("approved-commit-review");
    const id = await engine.createJob("demo", { title: "Approve then review", request: "x" });
    const item = await until(() => project.ctx.db.db.prepare(
      "SELECT id, subject_hash FROM human_queue WHERE job_id = ? AND kind = 'human-node' AND state = 'open'",
    ).get(id) as { id: string; subject_hash: string } | undefined, 20000);
    await project.executor.answer(item.id, "approved", null, item.subject_hash);
    await until(() => project.executor.job(id).state === "succeeded", 20000);
    const final = project.executor.artifacts(id).findLast(({ type }) => type === "code_review")!;
    expect(JSON.parse(project.ctx.db.requireArtifact(final).toString("utf8"))).toMatchObject({ riskSnippets: [] });
    await engine.shutdown();
  }, 30000);

  it("uses the approved commit artifact when a later human answers the same tree", async () => {
    const { engine, project } = await setup("approved-commit-answer");
    const id = await engine.createJob("demo", { title: "Approve then answer", request: "x" });
    const item = (node: string) => project.ctx.db.db.prepare(
      "SELECT id, subject, subject_hash FROM human_queue WHERE job_id = ? AND kind = 'human-node' AND state = 'open' AND json_extract(subject, '$.node') = ?",
    ).get(id, node) as { id: string; subject: string; subject_hash: string } | undefined;
    const first = await until(() => item("human"), 20000);
    await project.executor.answer(first.id, "approved", null, first.subject_hash);
    const second = await until(() => item("human-after"), 20000);
    const subject = JSON.parse(second.subject) as { staleReview?: boolean; show: Artifact[] };
    expect(subject.staleReview).toBeUndefined();
    expect(subject.show.map(({ type }) => type)).toEqual(["diff", "code_review"]);
    const review = JSON.parse(project.ctx.db.requireArtifact(subject.show.find(({ type }) => type === "code_review")!).toString("utf8")) as { baseSha: string; riskSnippets: unknown[]; reviews: { headSha: string }[] };
    const commit = project.ctx.db.requireArtifact(project.executor.artifacts(id).find(({ type }) => type === "sha")!).toString("utf8");
    expect(review).toMatchObject({ baseSha: commit, riskSnippets: [] });
    expect(review.reviews.at(-1)?.headSha).toBe(commit);
    await project.executor.answer(second.id, "approved", null, second.subject_hash);
    await until(() => project.executor.job(id).state === "succeeded", 20000);
    const saved = project.executor.artifacts(id).findLast(({ type, run }) => type === "code_review" && run === "human-after-0")!;
    expect(JSON.parse(project.ctx.db.requireArtifact(saved).toString("utf8"))).toMatchObject({ baseSha: commit, riskSnippets: [] });
    await engine.shutdown();
  }, 30000);

  it("clears stale risk when a human approves from a stale review", async () => {
    const { engine, project } = await setup("stale-risk-answer");
    const id = await engine.createJob("demo", { title: "Stale risk answer", request: "x" });
    const item = await until(() => project.ctx.db.db.prepare(
      "SELECT id, subject, subject_hash FROM human_queue WHERE job_id = ? AND kind = 'human-node' AND state = 'open'",
    ).get(id) as { id: string; subject: string; subject_hash: string } | undefined, 20000);
    expect(JSON.parse(item.subject)).toMatchObject({ staleReview: true, show: [{ type: "diff" }] });
    await project.executor.answer(item.id, "approved", null, item.subject_hash);
    await until(() => project.executor.job(id).state === "succeeded", 20000);
    const humanReview = project.executor.artifacts(id).findLast(({ type, run }) => type === "code_review" && run === "human-0")!;
    expect(JSON.parse(project.ctx.db.requireArtifact(humanReview).toString("utf8"))).toMatchObject({ riskSnippets: [] });
    await engine.shutdown();
  }, 30000);

  it("shows only the canonical review to a human code review", async () => {
    const { engine, project } = await setup("builder-read-review");
    const id = await engine.createJob("demo", { title: "Builder reads review", request: "x" });
    const item = await until(() => project.ctx.db.db.prepare(
      "SELECT id, subject FROM human_queue WHERE job_id = ? AND kind = 'human-node' AND state = 'open'",
    ).get(id) as { id: string; subject: string } | undefined, 20000);
    const subject = JSON.parse(item.subject) as { staleReview?: boolean; show: Artifact[] };
    expect(subject.staleReview).toBe(true);
    expect(subject.show.map(({ type }) => type)).toEqual(["diff"]);
    await engine.shutdown();
  }, 30000);

  it("fails the human review when the last approved commit is unavailable", async () => {
    const { engine, project } = await setup("missing-base-review");
    const id = await engine.createJob("demo", { title: "Missing base", request: "x" });
    const artifact = await until(() => project.executor.artifacts(id).find(({ type }) => type === "code_review"), 20000);
    project.ctx.db.db.prepare("UPDATE artifacts SET content = ? WHERE job_id = ? AND run = ? AND name = ? AND type = ?").run(
      JSON.stringify({ baseSha: "f".repeat(40), reviews: [], riskSnippets: [] }), id, artifact.run, artifact.name, artifact.type,
    );
    await until(() => project.executor.job(id).state === "failed", 20000);
    expect(project.executor.job(id).failure_reason).toBe("HARNESS_ERROR");
    expect(project.ctx.db.db.prepare("SELECT count(*) FROM human_queue").pluck().get()).toBe(0);
    await engine.shutdown();
  }, 30000);

  it("does not advance baseSha for a newer agent-reviewed commit after an old human approval", async () => {
    const { engine, project } = await setup("old-approval-new-review");
    const id = await engine.createJob("demo", { title: "Old approval", request: "x" });
    const item = await until(() => project.ctx.db.db.prepare(
      "SELECT id, subject_hash FROM human_queue WHERE job_id = ? AND kind = 'human-node' AND state = 'open'",
    ).get(id) as { id: string; subject_hash: string } | undefined, 20000);
    await project.executor.answer(item.id, "approved", null, item.subject_hash);
    await until(() => project.executor.job(id).state === "succeeded", 20000);
    const commits = project.executor.artifacts(id).filter(({ type }) => type === "sha").map((artifact) => project.ctx.db.requireArtifact(artifact).toString("utf8"));
    expect(commits).toHaveLength(2);
    const final = project.executor.artifacts(id).findLast(({ type }) => type === "code_review")!;
    const value = JSON.parse(project.ctx.db.requireArtifact(final).toString("utf8")) as { baseSha: string; reviews: { author: { type: string }; verdict: string }[] };
    expect(value.baseSha).toBe(commits[0]);
    expect(value.reviews.at(-1)).toMatchObject({ author: { type: "agent" } });
    await engine.shutdown();
  }, 30000);

  it("advances baseSha when an agent reviews the same tree after human approval", async () => {
    const { engine, project } = await setup("human-then-agent-review");
    const id = await engine.createJob("demo", { title: "Human then agent", request: "x" });
    const item = await until(() => project.ctx.db.db.prepare(
      "SELECT id, subject_hash FROM human_queue WHERE job_id = ? AND kind = 'human-node' AND state = 'open'",
    ).get(id) as { id: string; subject_hash: string } | undefined, 20000);
    await project.executor.answer(item.id, "approved", null, item.subject_hash);
    await until(() => project.executor.job(id).state === "succeeded", 20000);
    const commit = project.ctx.db.requireArtifact(project.executor.artifacts(id).find(({ type }) => type === "sha")!).toString("utf8");
    const canonical = project.executor.artifacts(id).findLast(({ type, run }) => type === "code_review" && run === "commit-0")!;
    const value = JSON.parse(project.ctx.db.requireArtifact(canonical).toString("utf8")) as { baseSha: string; riskSnippets: unknown[]; reviews: { author: { type: string }; headSha: string; verdict: string }[] };
    expect(value).toMatchObject({ baseSha: commit, riskSnippets: [] });
    expect(value.reviews.at(-1)?.author.type).toBe("agent");
    const human = value.reviews.find(({ author }) => author.type === "human")!;
    expect(human).toMatchObject({ verdict: "approved", headSha: commit });
    await engine.shutdown();
  }, 30000);

  it("restores the workdir and fails the job when a read-only node changes files", async () => {
    const { engine, project } = await setup("sneaky");
    const id = await engine.createJob("demo", { title: "Sneaky", request: "x" });
    await until(() => project.executor.job(id).state === "failed");
    expect(project.executor.job(id).failure_reason).toBe("READ_ONLY_VIOLATION");
    const wd = join(project.ctx.dir, "work", id);
    const { readFile } = await import("node:fs/promises");
    expect((await readFile(join(wd, "hello.txt"), "utf8")).trim()).toBe("hello");
    await engine.shutdown();
  });

  it("stops a running job and its process group", async () => {
    const { engine, project } = await setup("slow");
    const id = await engine.createJob("demo", { title: "Slow", request: "x" });
    await until(() => (project.ctx.db.db.prepare("SELECT pgid FROM node_runs WHERE pgid IS NOT NULL").get() as { pgid: number } | undefined)?.pgid);
    await project.executor.stop(id);
    expect(project.executor.job(id).state).toBe("stopped");
    expect(project.ctx.db.db.prepare("SELECT state FROM node_runs").get()).toEqual({ state: "interrupted" });
    await engine.shutdown();
  }, 30000);

  it("pauses running jobs with reason quit after a restart, and play continues them", async () => {
    const { home, lib, engine, project } = await setup("slow");
    const id = await engine.createJob("demo", { title: "Slow", request: "x" });
    await until(() => (project.ctx.db.db.prepare("SELECT pgid FROM node_runs WHERE pgid IS NOT NULL").get() as { pgid: number } | undefined)?.pgid);
    await engine.shutdown();
    const again = await Engine.start({ home, templates: lib });
    const p = again.project("demo");
    expect(p.executor.job(id)).toMatchObject({ state: "paused", waiting_reason: "quit" });
    expect(p.ctx.db.db.prepare("SELECT state FROM node_runs").get()).toEqual({ state: "interrupted" });
    await p.executor.play(id);
    await until(() => (p.ctx.db.db.prepare("SELECT count(*) AS n FROM node_runs").get() as { n: number }).n === 2);
    expect(p.executor.job(id).state).toBe("running");
    await p.executor.stop(id);
    await again.shutdown();
  }, 40000);
});

describe("project folder (decision 75)", () => {
  async function withFolder() {
    const home = join(await tempDir(), "home");
    const folder = join(await tempDir(), "demo");
    const engine = await Engine.start({ home, templates: await templates() });
    await createProjectWithWorkflows(engine, { id: "demo", name: "Demo", repositories: [{ id: "repository", remote: null, folder }] }, ["write-commit"]);
    return { engine, folder, project: engine.project("demo") };
  }

  it("a job starts from the folder's base branch and its branch is copied to the folder", async () => {
    const { engine, folder, project } = await withFolder();
    await writeFile(join(folder, "mine.txt"), "mine\n");
    await gitAppIn(folder, ["add", "mine.txt"]);
    await gitAppIn(folder, ["commit", "-q", "-m", "Mine"]);
    const mine = (await gitAppIn(folder, ["rev-parse", "HEAD"])).trim();
    const id = await engine.createJob("demo", { title: "Add hello", request: "add hello" });
    expect(project.executor.job(id).base).toBe(mine);
    await until(() => project.executor.job(id).state === "succeeded");
    expect((await gitAppIn(folder, ["show", `factory/${id}:hello.txt`])).trim()).toBe("hello");
    expect((await gitAppIn(folder, ["show", `factory/${id}:mine.txt`])).trim()).toBe("mine");
    await engine.shutdown();
  });

  it("a job still runs when the folder is gone, and a notification says its branch was not copied", async () => {
    const { engine, folder, project } = await withFolder();
    await rm(folder, { recursive: true, force: true });
    const id = await engine.createJob("demo", { title: "Add hello", request: "add hello" });
    await until(() => project.executor.job(id).state === "succeeded");
    expect((await gitApp(join(project.ctx.dir, "repositories", "repository", "repo.git"), ["show", `factory/${id}:hello.txt`])).trim()).toBe("hello");
    expect(engine.notifications()).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "folder", title: "Add hello", body: expect.stringContaining(`factory/${id} was not copied to ${folder}`) })]));
    await engine.shutdown();
  });
});
