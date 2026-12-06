import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hasCommandAccount, Node, Workflow } from "@pecore/schemas";
import { afterEach, expect, it, vi } from "vitest";
import { apiProject } from "../../test/api-project";
import { forgeAccount } from "../../test/fake-forge";
import { tempDir } from "../../test/tmp";
import { jobDefinitions } from "../definitions/snapshot";
import { createJob } from "../jobs/create";
import { outcomeOutputs, runCommandNode } from "./command";
import { credentialHelper } from "./forge-env";
import { repositoryDefinition, repositoryEnv } from "./repository";

afterEach(() => vi.unstubAllEnvs());

it("passes the repository path to the CodeCommit credential helper", () => {
  expect(credentialHelper("!aws codecommit credential-helper $@")).toContain("credential.useHttpPath=true");
});

it("passes credentials only to a Command with an account and runs it in an empty folder", async () => {
  const bin: string = await tempDir();
  await writeFile(join(bin, "gh"), '#!/bin/sh\ntest "$*" = "auth token --user tester --hostname github.com" && printf fixture-token\n', { mode: 0o700 });
  vi.stubEnv("PATH", bin + ":" + process.env.PATH);
  vi.stubEnv("GH_TOKEN", "ambient-token");
  vi.stubEnv("GITLAB_TOKEN", "ambient-token");
  vi.stubEnv("AWS_PROFILE", "ambient-profile");
  const { engine, close } = await apiProject();
  try {
    const { ctx, executor } = engine.project("demo");
    const repository = ctx.project.repositories[0]!;
    expect(await repositoryEnv(ctx, forgeAccount, repository)).toMatchObject({ PECORE_PROJECT_UPDATE_BRANCHES: "rebase" });
    expect(await repositoryEnv(ctx, forgeAccount, { ...repository, updateBranches: "merge" })).toMatchObject({ PECORE_PROJECT_UPDATE_BRANCHES: "merge" });
    const publish: Node = Node.parse({
      name: "publish", kind: "command", timeoutSec: 120, filesAccess: "none", description: "Publish a branch", account: forgeAccount.id,
      script: 'test "$GH_TOKEN" = fixture-token && test "$GH_HOST" = github.com && test -z "$(ls -A)" && test "$PECORE_WORKDIR" = "$PWD" && echo "$GH_TOKEN"',
      outcomes: ["done"], outcomeRules: [{ exitCode: 0, outcome: "done" }],
      outputs: { done: "log" }, outputRules: { done: { stdoutLastLine: "" } },
    });
    const check: Node = Node.parse({
      name: "check", kind: "command", description: "Check the worktree", timeoutSec: 30, filesAccess: "read",
      script: 'test -z "$GH_TOKEN$GITLAB_TOKEN$AWS_PROFILE$PECORE_JIRA_SITE" && test -e .git',
      outcomes: ["passed"], outcomeRules: [{ exitCode: 0, outcome: "passed" }],
    });
    ctx.defs.nodes.set(publish.name, publish);
    ctx.defs.nodes.set(check.name, check);
    const workflow: Workflow = Workflow.parse({
      name: "publish-fixture", description: "Publish and check", start: "publish",
      nodes: { publish: { use: "publish" }, check: { use: "check" } },
      edges: [{ from: "publish", on: "done", to: "check" }], ends: [{ from: "check", on: "passed", result: "succeeded" }],
    });
    ctx.defs.workflows.set(workflow.name, workflow);
    await expect(createJob(ctx, { title: "Publish", request: "Publish this", workflow: workflow.name }))
      .rejects.toThrow(/choose a Git hosting account/i);
    expect(executor.jobs()).toEqual([]);

    ctx.forgeAccount = (id) => id === forgeAccount.id ? forgeAccount : undefined;
    await engine.pauseAll();
    const id: string = await engine.createJob("demo", { title: "Publish", request: "Publish this", workflow: workflow.name });
    expect(jobDefinitions(ctx.db, id)?.nodes.publish?.definition).toHaveProperty("account", forgeAccount.id);
    ctx.forgeAccount = () => undefined;
    await engine.playAll();
    await expect.poll(() => executor.job(id)).toMatchObject({ state: "queued", waiting_reason: "auth" });
    expect(ctx.db.events(id).some(({ type }) => type === "node_run.created")).toBe(false);

    ctx.forgeAccount = (id) => id === forgeAccount.id ? forgeAccount : undefined;
    await executor.tick(id);
    await expect.poll(() => executor.job(id).state).toBe("succeeded");
    const report = executor.artifacts(id).find(({ type, run }) => type === "log" && run.startsWith("publish"));
    expect(ctx.db.requireArtifact(report!).toString("utf8")).toBe("[redacted]");
    if (!hasCommandAccount(publish)) throw new Error("Expected a Command with an account");
    const resolved = await repositoryDefinition(ctx, publish, forgeAccount);
    await expect(runCommandNode({
      node: resolved.definition, outputs: outcomeOutputs(resolved.definition), nodeDir: ctx.defs.nodeDir,
      params: {}, workdir: ctx.dir, inputs: [], remote: true, inlineScript: resolved.definition.script,
      context: { project: { repoDir: join(ctx.dir, "repo.git"), repoUrl: null, baseBranch: "main" }, ticketId: null },
      extraEnv: { GH_TOKEN: "fixture-token", GH_HOST: "github.com" },
    })).resolves.toMatchObject({ outcome: "done", outputs: [{ type: "log", content: "[redacted]" }] });
  } finally {
    await close();
  }
});
