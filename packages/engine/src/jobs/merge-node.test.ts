import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Node, Workflow } from "@pecore/schemas";
import type { CodeReviewArtifact } from "@pecore/schemas";
import { expect, it } from "vitest";
import { forgeProject, until } from "../../test/forge-project";
import { Engine } from "../main";
import { jobBranch } from "../workdir/repo";
import { gitApp, gitWork } from "../workdir/git-as";
import { workdirOf } from "../workdir/worktrees";
import { jobCommit } from "./stacked";

function writeNode(name: string): Node {
  return Node.parse({
    name, description: "Write the job file after the target changes", kind: "command", filesAccess: "write",
    script: `set -e
while [ ! -f "$PECORE_PROJECT_REPODIR/../advance-now" ]; do sleep 0.1; done
mkdir -p .pecore
if [ ! -f .pecore/advanced ]; then
  touch .pecore/advanced
  printf 'job\\n' > hello.txt
else
  git fetch --no-tags origin main
  git reset --hard origin/main
  printf 'job\\n' > hello.txt
fi`,
    outcomes: ["done"], outcomeRules: [{ exitCode: 0, outcome: "done" }], timeoutSec: 30,
  });
}

function mergeWorkflow(name: string, write: string): Workflow {
  return Workflow.parse({
    name, description: "Write, commit and merge into the target", start: "write",
    nodes: { write: { use: write }, commit: { use: "git-commit" }, merge: { use: "git-merge" } },
    edges: [
      { from: "write", on: "done", to: "commit" },
      { from: "commit", on: "success", to: "merge" },
    ],
    ends: [
      { from: "commit", on: "failure", result: "failed" },
      { from: "merge", on: "success", result: "succeeded" },
      { from: "merge", on: "failure", result: "failed" },
    ],
  });
}

async function setup(workflow: string, node: Node, updateBranches?: "rebase" | "merge") {
  const fixture = await forgeProject();
  const { ctx } = fixture.engine.project("shop");
  fixture.engine.catalog.saveNode(node);
  fixture.engine.catalog.saveWorkflow(mergeWorkflow(workflow, node.name));
  const repositories = ctx.project.repositories.map((repository) => ({ ...repository, ...(updateBranches ? { updateBranches } : {}) }));
  ctx.db.definition.write({ ...ctx.project, repositories, workflows: ["deliver", workflow] });
  expect(await fixture.engine.reloadProject("shop")).toEqual([]);
  return fixture;
}

async function startJob(fixture: Awaited<ReturnType<typeof forgeProject>>, workflow: string, hook?: () => Promise<void>) {
  const { executor, ctx } = fixture.engine.project("shop");
  const job: string = await fixture.engine.createJob("shop", { title: "Merge", request: "x", workflow });
  await until(() => executor.job(job).state === "running");
  await hook?.();
  await writeFile(join(ctx.dir, "repositories", "shop", "advance-now"), "");
  return job;
}

async function targetParents(fixture: Awaited<ReturnType<typeof forgeProject>>): Promise<string[]> {
  const head: string = fixture.forge.remoteHead("acme/shop", "main")!;
  return (await gitApp(fixture.forge.remote("acme/shop"), ["rev-list", "--parents", "-n", "1", head])).trim().split(/\s+/);
}

it.each(["rebase", "merge"] as const)("merges a clean job into the target with a %s update", async (updateBranches) => {
  const fixture = await setup(`merge-${updateBranches}`, writeNode(`write-${updateBranches}`), updateBranches);
  try {
    const { executor, ctx } = fixture.engine.project("shop");
    const job: string = await startJob(fixture, `merge-${updateBranches}`, async () => {
      fixture.forge.advance("acme/shop", "main", "fresh.txt");
    });
    await until(() => executor.job(job).state === "succeeded");
    const remote: string = fixture.forge.remote("acme/shop");
    expect((await gitApp(remote, ["show", "refs/heads/main:hello.txt"])).trim()).toBe("job");
    expect((await gitApp(remote, ["show", "refs/heads/main:fresh.txt"])).trim()).toBe("fresh.txt");
    expect(await targetParents(fixture)).toHaveLength(updateBranches === "merge" ? 3 : 2);
    const delivered = executor.artifacts(job).findLast(({ type, name }) => type === "sha" && name === "delivered-sha.txt");
    expect(ctx.db.requireArtifact(delivered!).toString("utf8")).toBe(fixture.forge.remoteHead("acme/shop", "main"));
    const expectedBase: string = (await gitApp(remote, ["rev-parse", updateBranches === "merge" ? "main^2" : "main^"])).trim();
    expect(executor.job(job).base).toBe(expectedBase);
  } finally {
    await fixture.engine.shutdown();
  }
}, 30_000);

it.each(["rebase", "merge"] as const)("restarts from Start with the conflict as feedback with a %s update", async (updateBranches) => {
  const fixture = await setup(`merge-conflict-${updateBranches}`, writeNode(`write-conflict-${updateBranches}`), updateBranches);
  try {
    const { executor, ctx } = fixture.engine.project("shop");
    const job: string = await startJob(fixture, `merge-conflict-${updateBranches}`, async () => {
      fixture.forge.advance("acme/shop", "main", "hello.txt");
    });
    const restarted = await until(() => ctx.db.events(job).find((event) => event.type === "job.restarted"));
    expect(restarted).toMatchObject({ payload: { reason: "conflict", feedback: expect.stringContaining("conflicts with main") } });
    await until(() => executor.job(job).state === "succeeded");
    const remote: string = fixture.forge.remote("acme/shop");
    expect((await gitApp(remote, ["show", "refs/heads/main:hello.txt"])).trim()).toBe("job");
    expect(await targetParents(fixture)).toHaveLength(2);
    expect(ctx.db.events(job).filter((event) => event.type === "job.restarted")).toHaveLength(1);
    expect(executor.job(job).base).toBe((await gitApp(remote, ["rev-parse", "main^"])).trim());
  } finally {
    await fixture.engine.shutdown();
  }
}, 30_000);

it("keeps a concurrent target commit when the target moves after the fetch", async () => {
  const fixture = await setup("merge-concurrent", writeNode("write-concurrent"));
  const remote: string = fixture.forge.remote("acme/shop");
  const concurrent: string = join(fixture.forge.dir, "concurrent.txt");
  try {
    const script: string = join(fixture.forge.dir, "after-fetch.sh");
    await writeFile(script, `set -e
blob=$(printf 'concurrent\\n' | git --git-dir='${remote}' hash-object -w --stdin)
tree=$(printf '100644 blob %s\\tfresh.txt\\n' "$blob" | git --git-dir='${remote}' mktree)
parent=$(git --git-dir='${remote}' rev-parse refs/heads/main)
commit=$(git --git-dir='${remote}' commit-tree "$tree" -p "$parent" -m "concurrent change")
git --git-dir='${remote}' update-ref refs/heads/main "$commit"
printf '%s\\n' "$commit" > '${concurrent}'
`);
    const { executor } = fixture.engine.project("shop");
    const job: string = await startJob(fixture, "merge-concurrent", async () => {
      await fixture.forge.set({ afterFetch: `sh ${script}` });
    });
    await until(() => executor.job(job).state === "succeeded");
    const concurrentHead: string = (await readFile(concurrent, "utf8")).trim();
    expect(await gitApp(remote, ["rev-list", "main"])).toContain(concurrentHead);
    expect((await gitApp(remote, ["show", "refs/heads/main:hello.txt"])).trim()).toBe("job");
    expect((await gitApp(remote, ["show", "refs/heads/main:fresh.txt"])).trim()).toBe("concurrent");
    expect(executor.job(job).base).toBe((await gitApp(remote, ["rev-parse", "main^"])).trim());
  } finally {
    await fixture.engine.shutdown();
  }
}, 30_000);

it("keeps the delivered base and diff after a crash following the push", async () => {
  const fixture = await setup("merge-crash", writeNode("write-crash"));
  try {
    const { engine } = fixture;
    const repo: string = join(engine.project("shop").ctx.dir, "repositories", "shop", "repo.git");
    let advanced: string = "";
    await fixture.forge.set({ hang: "git push" });
    const job: string = await startJob(fixture, "merge-crash", async () => {
      advanced = fixture.forge.advance("acme/shop", "main", "fresh.txt");
    });
    await until(() => {
      const head: string | null = fixture.forge.remoteHead("acme/shop", "main");
      return head !== advanced ? head : undefined;
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const { executor: crashed, ctx: crashedCtx } = engine.project("shop");
    const commit = crashed.artifacts(job).findLast(({ type }) => type === "sha")!;
    const jobHead: string = crashedCtx.db.requireArtifact(commit).toString("utf8").trim();
    await engine.shutdown();

    // A crash can leave the job branch at the pre-run commit while the target already has the delivery.
    await gitWork(workdirOf(crashedCtx.dir, job), ["reset", "--hard", jobHead]);

    await fixture.forge.set({ hang: null });
    const again = await Engine.start({ home: fixture.home, templates: fixture.templates, agents: fixture.agents, checkLogins: false });
    try {
      const reopened = again.project("shop");
      expect(reopened.executor.job(job)).toMatchObject({ state: "paused", waiting_reason: "quit" });
      await reopened.executor.play(job);
      await until(() => reopened.executor.job(job).state === "succeeded");
      const head: string = fixture.forge.remoteHead("acme/shop", "main")!;
      expect(reopened.executor.job(job).base).toBe(advanced);
      expect(jobCommit(reopened.ctx.db, reopened.ctx.db.events(job))).toBe(head);
      expect((await gitApp(fixture.forge.remote("acme/shop"), ["show", "refs/heads/main:hello.txt"])).trim()).toBe("job");
      expect((await gitApp(fixture.forge.remote("acme/shop"), ["show", "refs/heads/main:fresh.txt"])).trim()).toBe("fresh.txt");
      expect((await gitApp(repo, ["rev-parse", `refs/heads/${jobBranch(job)}`])).trim()).toBe(head);
      const diff = reopened.executor.artifacts(job).findLast(({ type }) => type === "diff")!;
      const changes: string = reopened.ctx.db.requireArtifact(diff).toString("utf8");
      expect(changes).toContain("hello.txt");
      expect(changes).not.toContain("fresh.txt");
    } finally {
      await again.shutdown();
    }
  } finally {
    await fixture.engine.shutdown().catch(() => undefined);
  }
}, 60_000);

it("fails without restarting when the target cannot be read", async () => {
  const fixture = await setup("merge-missing", writeNode("write-missing"));
  try {
    const { executor, ctx } = fixture.engine.project("shop");
    const job: string = await startJob(fixture, "merge-missing", async () => {
      await gitApp(fixture.forge.remote("acme/shop"), ["update-ref", "-d", "refs/heads/main"]);
    });
    await until(() => executor.job(job).state === "failed");
    expect(ctx.db.events(job).filter((event) => event.type === "job.restarted")).toHaveLength(0);
    const feedback = executor.artifacts(job).findLast(({ type }) => type === "feedback")!;
    expect(ctx.db.requireArtifact(feedback).toString("utf8")).toContain("Cannot read main");
  } finally {
    await fixture.engine.shutdown();
  }
}, 30_000);

it("fails clearly when Git Merge records no target head", async () => {
  const fixture = await setup("merge-broken", writeNode("write-broken"));
  try {
    fixture.engine.catalog.saveNode(Node.parse({ ...fixture.engine.catalog.node("git-merge")!, script: "exit 0" }));
    await fixture.engine.reloadProject("shop");
    const { executor, ctx } = fixture.engine.project("shop");
    const job: string = await startJob(fixture, "merge-broken");
    await until(() => executor.job(job).state === "failed");
    const failed = ctx.db.events(job).findLast((event) => event.type === "job.state_changed" && event.payload.state === "failed");
    expect(failed?.payload).toMatchObject({ reason: "INVALID_OUTPUT", detail: expect.stringContaining("did not record") });
  } finally {
    await fixture.engine.shutdown();
  }
}, 30_000);

it.each([
  ["non-commit", "not a commit", `mkdir -p .pecore
printf '0000000000000000000000000000000000000000\\n' > .pecore/merge-target-head.txt
printf '0000000000000000000000000000000000000000\\n' > .pecore/merge-delivered-head.txt`],
  ["target", "not on main", `mkdir -p .pecore
head=$(git rev-parse HEAD)
printf '%s\\n' "$head" > .pecore/merge-target-head.txt
printf '%s\\n' "$head" > .pecore/merge-delivered-head.txt`],
] as const)("fails clearly when Git Merge records an invalid %s record", async (slug, expected, script) => {
  const fixture = await setup(`merge-bad-${slug}`, writeNode(`write-bad-${slug}`));
  try {
    fixture.engine.catalog.saveNode(Node.parse({ ...fixture.engine.catalog.node("git-merge")!, script }));
    await fixture.engine.reloadProject("shop");
    const { executor, ctx } = fixture.engine.project("shop");
    const job: string = await startJob(fixture, `merge-bad-${slug}`);
    await until(() => executor.job(job).state === "failed");
    const failed = ctx.db.events(job).findLast((event) => event.type === "job.state_changed" && event.payload.state === "failed");
    expect(failed?.payload).toMatchObject({ reason: "INVALID_OUTPUT", detail: expect.stringContaining(expected) });
    expect(ctx.db.events(job).filter((event) => event.type === "job.restarted")).toHaveLength(0);
  } finally {
    await fixture.engine.shutdown();
  }
}, 30_000);

it("leaves code review change requests open when Git Merge runs", async () => {
  const sha = "0".repeat(40);
  const fixture = await forgeProject({
    nodes: {
      "open-review": {
        name: "open-review",
        description: "writes a code review with one open change request",
        kind: "command",
        script: `printf '%s' '{"baseSha":"${sha}","reviews":[{"id":"agent-1","author":{"id":"code-review","name":"Code Review","type":"agent"},"headSha":"${sha}","verdict":"changes_requested","summary":"One fix.","comments":[],"changeRequests":[{"id":"change-1","location":{"path":"hello.txt","side":"head","startLine":1,"endLine":1},"description":"Rename hello","reason":"Use the requested name.","status":"open"}],"createdAt":"2026-01-01T00:00:00.000Z"}],"riskSnippets":[]}'`,
        outcomes: ["success"],
        outputs: { success: "code_review" },
        outputRules: { success: { stdoutJson: "" } },
        filesAccess: "read",
        outcomeRules: [{ exitCode: 0, outcome: "success" }],
        timeoutSec: 30,
      },
    },
  });
  try {
    const { engine } = fixture;
    engine.catalog.saveWorkflow(Workflow.parse({
      name: "merge-reviewed", description: "Review, then merge", start: "write",
      nodes: {
        write: { use: "write-spec" }, commit: { use: "git-commit" },
        review: { use: "open-review" }, merge: { use: "git-merge" },
      },
      edges: [
        { from: "write", on: "done", to: "commit" },
        { from: "commit", on: "success", to: "review" },
        { from: "review", on: "success", to: "merge" },
      ],
      ends: [
        { from: "commit", on: "failure", result: "failed" },
        { from: "merge", on: "success", result: "succeeded" },
        { from: "merge", on: "failure", result: "failed" },
      ],
    }));
    const { ctx } = engine.project("shop");
    ctx.db.definition.write({ ...ctx.project, workflows: ["merge-reviewed"] });
    await engine.reloadProject("shop");
    const { executor } = engine.project("shop");
    const job: string = await engine.createJob("shop", { title: "Review then merge", request: "x" });
    await until(() => executor.job(job).state === "succeeded", 60_000);
    const artifact = executor.artifacts(job).findLast(({ type }) => type === "code_review")!;
    const review = JSON.parse(ctx.db.requireArtifact(artifact).toString("utf8")) as CodeReviewArtifact;
    expect(review.reviews.flatMap(({ changeRequests }) => changeRequests.map(({ status }) => status))).toEqual(["open"]);
  } finally {
    await fixture.engine.shutdown();
  }
}, 60_000);
