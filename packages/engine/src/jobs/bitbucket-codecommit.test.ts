import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ForgeAccount } from "@pecore/schemas";
import { Engine } from "../main";
import { FakeBitbucket, FakeCodeCommit } from "../../test/fake-bitbucket-codecommit";
import { setTestConfiguration } from "../../test/configuration";
import { fakeAgentConfig, modelAccount, until } from "../../test/forge-project";
import { createProjectWithWorkflows } from "../../test/project";
import { shippedTemplates, tempDir } from "../../test/tmp";

const writeSpec = {
  name: "write-spec",
  description: "writes hello.txt and drafts a pull request",
  kind: "command",
  script: 'echo hello > hello.txt && mkdir -p .pecore && printf \'{"title":"Add hello","body":"Add hello.txt"}\' > .pecore/spec.json',
  outcomes: ["done"],
  outputs: { done: "pull_request" },
  filesAccess: "write",
  outcomeRules: [{ exitCode: 0, outcome: "done" }],
  outputRules: { done: { file: ".pecore/spec.json" } },
  timeoutSec: 30,
};

const deliver = {
  name: "deliver",
  description: "Write, commit and deliver a pull request",
  start: "write",
  nodes: { write: { use: "write-spec" }, commit: { use: "git-commit" }, delivery: { use: "delivery", reads: ["write"] } },
  edges: [
    { from: "write", on: "done", to: "commit" },
    { from: "commit", on: "success", to: "delivery" },
    { from: "delivery", on: "needs_rework", to: "write" },
  ],
  ends: [
    { from: "commit", on: "failure", result: "failed" },
    { from: "delivery", on: "success", result: "succeeded" },
  ],
};

const ended = (state: string): boolean => ["succeeded", "failed", "not_delivered"].includes(state);
const originalPath: string | undefined = process.env.PATH;
const originalHome: string | undefined = process.env.HOME;
afterEach(() => {
  process.env.PATH = originalPath;
  process.env.HOME = originalHome;
});

async function project(forge: "bitbucket" | "codecommit"): Promise<{
  engine: Engine;
  home: string;
  templates: string;
  agents: Awaited<ReturnType<typeof fakeAgentConfig>>;
  remote: string;
  bitbucket: FakeBitbucket | null;
  codecommit: FakeCodeCommit | null;
}> {
  const root: string = await tempDir();
  const home: string = join(root, "pecore");
  const templates: string = join(root, "templates");
  await mkdir(home, { recursive: true });
  const bitbucket: FakeBitbucket | null = forge === "bitbucket" ? await FakeBitbucket.start() : null;
  const codecommit: FakeCodeCommit | null = forge === "codecommit" ? await FakeCodeCommit.start() : null;
  const remote: string = await (bitbucket ?? codecommit)!.createRepo(forge === "bitbucket" ? "acme/shop" : "v1/repos/shop");
  await cp(shippedTemplates, templates, { recursive: true });
  await writeFile(join(templates, "nodes", "write-spec.json"), JSON.stringify(writeSpec));
  await writeFile(join(templates, "workflows", "deliver.json"), JSON.stringify(deliver));
  const agents = await fakeAgentConfig(root);
  const account: ForgeAccount = bitbucket !== null
    ? { id: "bb", kind: "forge", forge: "bitbucket", host: "bitbucket.org", tool: "git", user: "ada", author: { name: "Test", email: "test@example.com" } }
    : { id: "aws", kind: "forge", forge: "codecommit", host: "git-codecommit.eu-south-1.amazonaws.com", tool: "aws", user: "ada", awsProfile: "work", author: { name: "Test", email: "test@example.com" } };
  await setTestConfiguration(home, "accounts", { accounts: [account, modelAccount] });
  await setTestConfiguration(home, "agents", {
    agents: [{
      id: "agent-default", kind: "agent", name: "Default Agent", color: "purple",
      model: { account: modelAccount.id, model: "m1", effort: null }, compaction: { auto: 131_072, max: 262_144 },
    }],
  });
  const engine: Engine = await Engine.start({ home, templates, agents, checkLogins: false });
  const url: string = bitbucket !== null ? "https://bitbucket.org/acme/shop.git" : "https://git-codecommit.eu-south-1.amazonaws.com/v1/repos/shop.git";
  await createProjectWithWorkflows(engine, { id: "shop", name: "Shop", repositories: [{ id: "repository", remote: { url, account: account.id } }] }, ["deliver"]);
  return { engine, home, templates, agents, remote, bitbucket, codecommit };
}

describe("Bitbucket delivery", () => {
  it("opens a draft pull request, moves it to ready and follows its state", async () => {
    const { engine, bitbucket } = await project("bitbucket");
    try {
      const p = engine.project("shop");
      const id = await engine.createJob("shop", { title: "Add hello", request: "x" });
      await until(() => ended(p.executor.job(id).state), 120_000);
      expect(p.executor.job(id).state).toBe("succeeded");
      const forge = bitbucket!;
      const state = await forge.state();
      expect(state.prs).toMatchObject([{
        title: "Add hello", description: "Add hello.txt", state: "OPEN", draft: false, target: "main",
      }]);
      const latest = p.executor.artifacts(id).filter(({ type }) => type === "pull_request_state").at(-1)!;
      expect(JSON.parse(p.ctx.db.requireArtifact(latest).toString("utf8"))).toMatchObject({
        state: "open", draft: "ready", mergeable: "unknown", review: "unknown",
      });
      expect(state.argvs.flat().some((argument) => argument.includes("token"))).toBe(false);

      await forge.set({ comments: [{ id: 1, content: { raw: "Looks good." }, user: { display_name: "Ada" }, created_on: "2026-12-06T11:00:00Z" }] });
      await p.executor.checkPullRequests();
      expect(p.ctx.db.events(id).some((event) => event.type === "job.restart_requested")).toBe(false);

      await forge.set({
        prs: (await forge.state()).prs.map((pr) => ({ ...pr, participants: [{ state: "changes_requested" }] })),
        comments: [{ id: 2, content: { raw: "Use the schema." }, user: { display_name: "Ada" }, created_on: "2026-12-06T11:00:00Z" }],
      });
      await p.executor.checkPullRequests();
      await until(() => p.ctx.db.events(id).some((event) => event.type === "job.restarted"), 30_000);
      expect(p.ctx.db.events(id).findLast((event) => event.type === "job.restarted")).toMatchObject({
        payload: { reason: "changes_requested", feedback: expect.stringContaining("Ada: Use the schema.") },
      });
      await p.executor.stop(id);
    } finally {
      await engine.shutdown();
    }
  }, 180_000);

  it("turns a failed Bitbucket commit status into needs_rework", async () => {
    const { engine, bitbucket } = await project("bitbucket");
    try {
      const p = engine.project("shop");
      await bitbucket!.set({ statuses: { "*": [{ name: "check", state: "FAILED", url: "https://bitbucket.org/acme/shop/addon/pipelines/1" }] } });
      const id = await engine.createJob("shop", { title: "Add hello", request: "x" });
      await until(() => p.ctx.db.events(id).some((event) => event.type === "node_run.completed" && event.payload.outcome === "needs_rework"), 120_000);
      expect(p.ctx.db.events(id).find((event) => event.type === "node_run.completed" && event.payload.outcome === "needs_rework")).toBeDefined();
      await p.executor.stop(id);
    } finally {
      await engine.shutdown();
    }
  }, 180_000);

  it("waits while Bitbucket CI is pending and moves the pull request to ready when it succeeds", async () => {
    const { engine, bitbucket } = await project("bitbucket");
    try {
      const p = engine.project("shop");
      await bitbucket!.set({ statuses: { "*": [{ name: "check", state: "INPROGRESS" }] } });
      const id = await engine.createJob("shop", { title: "Add hello", request: "x" });
      await until(() => p.executor.job(id).waiting_reason === "node_wait", 60_000);
      expect((await bitbucket!.state()).prs[0]?.draft).toBe(true);
      await bitbucket!.set({ statuses: { "*": [{ name: "check", state: "SUCCESSFUL" }] } });
      await new Promise((resolve) => setTimeout(resolve, 31_000));
      await p.executor.checkNodeWaits();
      await until(() => p.executor.job(id).state === "succeeded", 60_000);
      expect((await bitbucket!.state()).prs[0]?.draft).toBe(false);
    } finally {
      await engine.shutdown();
    }
  }, 120_000);

  it("waits for auth on a Bitbucket 401 and fails on a 403", async () => {
    const unauthorized = await project("bitbucket");
    try {
      const p = unauthorized.engine.project("shop");
      await unauthorized.bitbucket!.set({ fail: "401" });
      const id = await unauthorized.engine.createJob("shop", { title: "Add hello", request: "x" });
      await until(() => p.executor.job(id).waiting_reason === "auth", 60_000);
      expect((await unauthorized.bitbucket!.state()).prs).toHaveLength(0);
      await p.executor.stop(id);
    } finally {
      await unauthorized.engine.shutdown();
    }

    for (const status of ["403", "404"]) {
      const forbidden = await project("bitbucket");
      try {
        const p = forbidden.engine.project("shop");
        await forbidden.bitbucket!.set({ fail: status });
        const id = await forbidden.engine.createJob("shop", { title: "Add hello", request: "x" });
        await until(() => ended(p.executor.job(id).state), 60_000);
        expect(p.executor.job(id).state).toBe("failed");
        expect((await forbidden.bitbucket!.state()).prs).toHaveLength(0);
      } finally {
        await forbidden.engine.shutdown();
      }
    }
  }, 180_000);
});

describe("AWS CodeCommit delivery", () => {
  it("fails on an AWS permission error instead of creating a second pull request", async () => {
    const { engine, codecommit } = await project("codecommit");
    try {
      const p = engine.project("shop");
      await codecommit!.set({ fail: "AccessDeniedException" });
      const id = await engine.createJob("shop", { title: "Add hello", request: "x" });
      await until(() => ended(p.executor.job(id).state), 60_000);
      expect(p.executor.job(id).state).toBe("failed");
      expect(await codecommit!.state()).toMatchObject({ prs: [] });
    } finally {
      await engine.shutdown();
    }
  }, 120_000);

  it("recovers after a kill during pull request creation without opening a second one", async () => {
    const first = await project("codecommit");
    let engine: Engine = first.engine;
    try {
      await first.codecommit!.set({ hang: "create-pull-request" });
      const id = await engine.createJob("shop", { title: "Add hello", request: "x" });
      await until(async () => (await first.codecommit!.state()).prs.length === 1, 60_000);
      await new Promise((resolve) => setTimeout(resolve, 500));
      await engine.shutdown();
      await first.codecommit!.set({ hang: null });

      engine = await Engine.start({ home: first.home, templates: first.templates, agents: first.agents, checkLogins: false });
      const q = engine.project("shop");
      expect(q.executor.job(id)).toMatchObject({ state: "paused", waiting_reason: "quit" });
      await q.executor.play(id);
      await until(() => ended(q.executor.job(id).state), 60_000);
      expect(q.executor.job(id).state).toBe("succeeded");
      expect((await first.codecommit!.state()).prs).toHaveLength(1);
    } finally {
      await engine.shutdown().catch(() => undefined);
    }
  }, 120_000);

  it("opens a pull request and follows the states it exposes, starting nothing for the states it does not", async () => {
    const { engine, codecommit } = await project("codecommit");
    try {
      const p = engine.project("shop");
      const id = await engine.createJob("shop", { title: "Add hello", request: "x" });
      await until(() => ended(p.executor.job(id).state), 120_000);
      expect(p.executor.job(id).state).toBe("succeeded");
      const forge = codecommit!;
      expect((await forge.state()).prs).toMatchObject([{
        title: "Add hello", description: "Add hello.txt", status: "OPEN", merged: false, target: "main",
      }]);
      const latest = p.executor.artifacts(id).filter(({ type }) => type === "pull_request_state").at(-1)!;
      expect(JSON.parse(p.ctx.db.requireArtifact(latest).toString("utf8"))).toMatchObject({
        state: "open", draft: "ready", mergeable: "unknown", review: "unknown",
      });

      await forge.set({ comments: [{ commentId: "1", content: "Looks good.", authorArn: "arn:aws:iam::123456789012:user/ada", creationDate: "2026-12-06T11:00:00Z" }] });
      await p.executor.checkPullRequests();
      expect(p.ctx.db.events(id).some((event) => event.type === "job.restart_requested")).toBe(false);
      expect(p.executor.job(id).merged_at).toBeNull();

      await forge.set({ prs: (await forge.state()).prs.map((pr) => ({ ...pr, status: "CLOSED" as const, merged: true })) });
      await p.executor.checkPullRequests();
      await until(() => p.executor.job(id).merged_at !== null, 30_000);
      expect(p.ctx.db.events(id).some((event) => event.type === "job.delivery_merged")).toBe(true);
    } finally {
      await engine.shutdown();
    }
  }, 180_000);
});
