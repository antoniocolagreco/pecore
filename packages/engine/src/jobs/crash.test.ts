import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import type { ForgeAccount } from "@pecore/schemas";
import { describe, expect, it } from "vitest";
import { setTestConfiguration } from "../../test/configuration";
import { fakeAgentConfig, forgeHome, forgeProject, modelAccount, until } from "../../test/forge-project";
import { createProjectWithWorkflows } from "../../test/project";
import { Engine } from "../main";
import { jobCommit } from "./stacked";

// A kill during push happens before the pull request exists, and a kill during
// creation leaves it as a draft, so both restarts must run delivery again. The
// repeat check still keeps the number of pull requests at one.
const deliveryNodes = [
  { node: "delivery", hang: "git push", effects: 2 },
  { node: "delivery", hang: "pr create", effects: 2 },
] as const;

describe("crash during delivery (G12, 4.8)", () => {
  it("a job without a crash pushes and opens one pull request", async () => {
    const { forge, engine } = await forgeProject();
    const p = engine.project("shop");
    const id = await engine.createJob("shop", { title: "Add hello", request: "x", ticketId: "7" });
    await until(() => p.executor.job(id).state === "succeeded");
    const s = await forge.state();
    expect(s.prs).toMatchObject([{ head: `factory/${id}`, base: "main", state: "OPEN", title: "Add hello", body: "Add hello.txt" }]);
    const delivery = p.executor.artifacts(id).filter(({ type }) => type === "pull_request").at(-1)!;
    expect(JSON.parse(p.ctx.db.requireArtifact(delivery).toString("utf8"))).toEqual({
      title: "Add hello", body: "Add hello.txt", url: s.prs[0]!.url,
    });
    const sha: string | null = jobCommit(p.ctx.db, p.ctx.db.events(id));
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect(forge.remoteHead("acme/shop", `factory/${id}`)).toBe(sha);
    await engine.shutdown();
  });

  for (const { node, hang, effects } of deliveryNodes) {
    it(`a kill during ${hang}, then a restart and play, opens one pull request`, async () => {
      const { forge, home, templates, agents, engine } = await forgeProject();
      const p = engine.project("shop");
      await forge.set({ hang });
      const id = await engine.createJob("shop", { title: "Add hello", request: "x", ticketId: "7" });
      await until(() => p.ctx.db.events(id).some((e) => e.type === "effect.requested" && e.payload.node === node));
      await new Promise((r) => setTimeout(r, 300));
      await engine.shutdown();

      await forge.set({ hang: null });
      const again = await Engine.start({ home, templates, agents, checkLogins: false });
      const q = again.project("shop");
      expect(q.executor.job(id)).toMatchObject({ state: "paused", waiting_reason: "quit" });
      await q.executor.play(id);
      await until(() => q.executor.job(id).state === "succeeded");
      const s = await forge.state();
      expect(s.prs).toHaveLength(1);
      expect(s.calls.filter((c) => c.startsWith("pr create"))).toHaveLength(1);
      const requested = q.ctx.db.events(id).filter((e) => e.type === "effect.requested" && e.payload.node === node);
      expect(requested).toHaveLength(effects);
      await again.shutdown();
    }, 60_000);
  }
});

it.each([
  { forge: "git", tool: "git", host: "git.example.com", awsProfile: undefined },
  { forge: "codecommit", tool: "aws", host: "git-codecommit.eu-south-1.amazonaws.com", awsProfile: "default" },
] as const)("delivers the branch to $forge without a pull request", async ({ forge, tool, host, awsProfile }) => {
  const { forge: remote, root, home, templates } = await forgeHome();
  const agents = await fakeAgentConfig(root);
  await remote.createRepo("acme/shop");
  await appendFile(join(remote.dir, "home", ".gitconfig"), `[url "${join(remote.dir, "remotes")}/"]\n\tinsteadOf = https://${host}/\n`);
  const account: ForgeAccount = { id: "remote", kind: "forge", forge, tool, host, user: "default", ...(awsProfile && { awsProfile }), author: { name: "Test", email: "test@example.com" } };
  await setTestConfiguration(home, "accounts", { accounts: [account, modelAccount] });
  await setTestConfiguration(home, "agents", { agents: [{
    id: "agent-default", kind: "agent", name: "Default Agent", color: "purple",
    model: { account: modelAccount.id, model: "m1", effort: null }, compaction: { auto: 131_072, max: 262_144 },
  }] });
  const engine: Engine = await Engine.start({ home, templates, agents, checkLogins: false });
  try {
    await createProjectWithWorkflows(engine, { id: "shop", name: "Shop", repositories: [{ id: "repository", remote: { url: `https://${host}/acme/shop.git`, account: account.id } }] }, ["deliver"]);
    const { ctx, executor } = engine.project("shop");
    const id: string = await engine.createJob("shop", { title: "Deliver hello", request: "Add hello.txt" });
    await until(() => executor.job(id).state === "succeeded");
    expect(ctx.db.events(id).flatMap((event) => event.type === "node_run.created" ? [event.payload.node] : [])).toEqual(["write", "commit", "delivery"]);
    const delivery = executor.artifacts(id).filter(({ type }) => type === "pull_request").at(-1)!;
    expect(JSON.parse(ctx.db.requireArtifact(delivery).toString("utf8"))).toEqual({ title: "Add hello", body: "Add hello.txt" });
    expect(remote.remoteHead("acme/shop", `factory/${id}`)).toBe(jobCommit(ctx.db, ctx.db.events(id)));
    expect((await remote.state()).prs).toEqual([]);
  } finally {
    await engine.shutdown();
  }
});
