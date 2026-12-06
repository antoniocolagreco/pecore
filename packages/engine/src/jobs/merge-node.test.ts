import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Node, Workflow } from "@pecore/schemas";
import { expect, it } from "vitest";
import { forgeProject } from "../../test/forge-project";
import { gitApp } from "../workdir/git-as";

async function until<T>(read: () => T | undefined | false, ms = 20_000): Promise<T> {
  const deadline: number = performance.now() + ms;
  for (;;) {
    const value: T | undefined | false = read();
    if (value) return value;
    if (performance.now() >= deadline) throw new Error("timed out");
    await delay(25);
  }
}

function writeNode(name: string, target: string): Node {
  return Node.parse({
    name, description: "Write the job files after the test changes the target", kind: "command", filesAccess: "write",
    script: `set -e
while [ ! -f "$PECORE_PROJECT_REPODIR/../advance-now" ]; do sleep 0.1; done
mkdir -p .pecore
if [ ! -f .pecore/advanced ]; then
  touch .pecore/advanced
  printf 'job\\n' > hello.txt
else
  printf '${target}\\n' > hello.txt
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
  ctx.db.definition.write({ ...ctx.project, workflows: ["deliver", workflow], ...(updateBranches ? { updateBranches } : {}) });
  expect(await fixture.engine.reloadProject("shop")).toEqual([]);
  return fixture;
}

async function startJob(fixture: Awaited<ReturnType<typeof forgeProject>>, workflow: string, file: string) {
  const { executor, ctx } = fixture.engine.project("shop");
  const job: string = await fixture.engine.createJob("shop", { title: "Merge", request: "x", workflow });
  await until(() => executor.job(job).state === "running");
  fixture.forge.advance("acme/shop", "main", file);
  await writeFile(join(ctx.dir, "advance-now"), "");
  return job;
}

async function targetParents(fixture: Awaited<ReturnType<typeof forgeProject>>): Promise<string[]> {
  const head: string = fixture.forge.remoteHead("acme/shop", "main")!;
  return (await gitApp(fixture.forge.remote("acme/shop"), ["rev-list", "--parents", "-n", "1", head])).trim().split(/\s+/);
}

it.each(["rebase", "merge"] as const)("merges a clean job into the target with a %s update", async (updateBranches) => {
  const fixture = await setup(`merge-${updateBranches}`, writeNode(`write-${updateBranches}`, "resolved"), updateBranches);
  try {
    const { executor, ctx } = fixture.engine.project("shop");
    const job: string = await startJob(fixture, `merge-${updateBranches}`, "fresh.txt");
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

it("restarts from Start with the conflict as feedback", async () => {
  const fixture = await setup("merge-conflict", writeNode("write-conflict", "hello.txt"), "merge");
  try {
    const { executor, ctx } = fixture.engine.project("shop");
    const job: string = await startJob(fixture, "merge-conflict", "hello.txt");
    const restarted = await until(() => ctx.db.events(job).find((event) => event.type === "job.restarted"));
    expect(restarted).toMatchObject({ payload: { reason: "conflict", feedback: expect.stringContaining("conflicts with main") } });
    await until(() => executor.job(job).state === "succeeded");
    expect((await gitApp(fixture.forge.remote("acme/shop"), ["show", "refs/heads/main:hello.txt"])).trim()).toBe("hello.txt");
    expect(await targetParents(fixture)).toHaveLength(3);
    expect(ctx.db.events(job).filter((event) => event.type === "job.restarted")).toHaveLength(1);
  } finally {
    await fixture.engine.shutdown();
  }
}, 30_000);
