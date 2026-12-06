import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { forgeAccount } from "../../test/fake-forge";
import { forgeHome, forgeProject, until } from "../../test/forge-project";
import { createProjectWithWorkflows } from "../../test/project";
import { Engine } from "../main";

describe("auth versus network on forge nodes (decision 4)", () => {
  it("an unreachable forge with a valid login waits for network", async () => {
    const { forge, engine } = await forgeProject();
    const p = engine.project("shop");
    await forge.set({ offline: true });
    const id = await engine.createJob("shop", { title: "Add hello", request: "x", ticketId: "7" });
    await until(() => p.executor.job(id).waiting_reason === "network");
    const run = p.ctx.db.db.prepare("SELECT node, waiting_reason FROM node_runs WHERE job_id = ? AND state = 'waiting'").get(id);
    expect(run).toEqual({ node: "delivery", waiting_reason: "network" });
    expect((await forge.state()).prs).toEqual([]);
    await p.executor.stop(id);
    await engine.shutdown();
  });

  it("an expired login waits for auth with kind tool, before the command runs", async () => {
    const { forge, engine } = await forgeProject();
    const p = engine.project("shop");
    const id = await engine.createJob("shop", { title: "Add hello", request: "x", ticketId: "7" });
    await until(() => p.executor.job(id).state !== "queued");
    await forge.set({ tokenValid: false });
    await until(() => p.executor.job(id).waiting_reason === "auth");
    expect(p.executor.job(id).state).toBe("waiting");
    const auth = p.ctx.db.events(id).find((e) => e.type === "node_run.state_changed" && e.payload.waitingReason === "auth");
    expect(auth?.type === "node_run.state_changed" && auth.payload.auth).toMatchObject({ account: "gh-test", kind: "tool" });
    expect(p.ctx.db.events(id).some((e) => e.type === "effect.requested")).toBe(false);
    await p.executor.stop(id);
    await engine.shutdown();
  });

  async function queuedJob() {
    const project = await forgeProject();
    const p = project.engine.project("shop");
    const settings = p.ctx.settings;
    p.ctx.settings = { ...settings, minFreeDiskGb: 1e12 };
    const id = await project.engine.createJob("shop", { title: "Add hello", request: "x", ticketId: "7" });
    await until(() => p.executor.job(id).waiting_reason === "disk");
    const release = async () => {
      p.ctx.settings = settings;
      await p.executor.kick();
    };
    return { ...project, p, id, release };
  }

  it("a queued job fetches its base branch again when it starts", async () => {
    const { forge, engine, p, id, release } = await queuedJob();
    const created = p.executor.job(id).base;
    const moved = forge.advance("acme/shop", "main", "later.txt");
    expect(moved).not.toBe(created);
    await release();
    await until(() => p.executor.job(id).state === "succeeded");
    expect(p.executor.job(id).base).toBe(moved);
    await engine.shutdown();
  });

  it("a queued job whose fetch fails stays queued with reason network, on its old base", async () => {
    const { forge, engine, p, id, release } = await queuedJob();
    const created = p.executor.job(id).base;
    await rename(forge.remote("acme/shop"), `${forge.remote("acme/shop")}.away`);
    await release();
    await until(() => p.executor.job(id).waiting_reason === "network");
    expect(p.executor.job(id)).toMatchObject({ state: "queued", base: created });
    expect(p.ctx.db.events(id).some((e) => e.type === "node_run.created")).toBe(false);
    await p.executor.stop(id);
    await engine.shutdown();
  });

  it("a queued job whose login expired stays queued with reason auth", async () => {
    const { forge, engine, p, id, release } = await queuedJob();
    await forge.set({ tokenValid: false });
    await release();
    await until(() => p.executor.job(id).waiting_reason === "auth");
    expect(p.executor.job(id).state).toBe("queued");
    await p.executor.stop(id);
    await engine.shutdown();
  });

  it("a queued job whose project account no longer exists stays queued with reason auth", async () => {
    const { forge, home, templates } = await forgeHome();
    await forge.createRepo("acme/empty");
    const engine = await Engine.start({ home, templates });
    try {
      await createProjectWithWorkflows(engine, { id: "empty", name: "Empty", repositories: [{ id: "repository", remote: { url: "https://github.com/acme/empty.git", account: forgeAccount.id } }] }, ["deliver"]);
      const p = engine.project("empty");
      const settings = p.ctx.settings;
      p.ctx.settings = { ...settings, minFreeDiskGb: 1e12 };
      const id = await engine.createJob("empty", { title: "Add hello", request: "x", workflow: "deliver" });
      await until(() => p.executor.job(id).waiting_reason === "disk");
      p.ctx.forgeAccount = () => undefined;
      p.ctx.settings = settings;
      await p.executor.kick();
      await until(() => p.executor.job(id).waiting_reason === "auth");
      expect(p.executor.job(id).state).toBe("queued");
      await p.executor.stop(id);
    } finally {
      await engine.shutdown();
    }
  });

  it("an unreachable remote lets a workflow with no remote step use the checkout on disk, and refuses a delivery workflow", async () => {
    const { forge, home, templates } = await forgeHome();
    await forge.createRepo("acme/empty");
    await writeFile(join(templates, "workflows", "empty.json"), JSON.stringify({ name: "empty", description: "No steps" }));
    const engine = await Engine.start({ home, templates });
    try {
      await createProjectWithWorkflows(engine, { id: "empty", name: "Empty", repositories: [{ id: "repository", remote: { url: "https://github.com/acme/empty.git", account: forgeAccount.id } }] }, ["empty", "deliver"]);
      const p = engine.project("empty");
      await rename(forge.remote("acme/empty"), `${forge.remote("acme/empty")}.away`);
      await expect(engine.createJob("empty", { title: "Deliver", request: "x", workflow: "deliver" })).rejects.toThrow();
      const id = await engine.createJob("empty", { title: "Work offline", request: "x", workflow: "empty" });
      await until(() => p.executor.job(id).state === "succeeded");
      expect(p.executor.job(id).waiting_reason).toBeNull();
    } finally {
      await engine.shutdown();
    }
  });
});
