import type { NodeAgent, Project } from "@pecore/schemas";
import { ProjectDb } from "../store/project-db";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { forgeHome } from "../../test/forge-project";
import { setTestConfiguration } from "../../test/configuration";
import { Engine } from "../main";
import { globalFileHandlers } from "../api/routes/settings";

describe("Project Manager names and colours per project", () => {
  it("saves a separate card per Project Manager and falls back to Default when a card is deleted", async () => {
    const { home, templates } = await forgeHome();
    await setTestConfiguration(home, "accounts", { accounts: [
      { id: "codex", kind: "model", provider: "openai", connector: "codex", login: "subscription" },
    ] });
    let engine: Engine = await Engine.start({ home, templates });
    try {
      const handlers = globalFileHandlers(engine);
      const catalog = await handlers.getAgents();
      const reviewer: NodeAgent = { id: "reviewer", kind: "agent", name: "Reviewer", color: "gray",
        model: { account: "codex", model: "review-model", effort: "high" }, compaction: { auto: 65_536, max: 131_072 } };
      const writer: NodeAgent = { id: "write-code", kind: "agent", name: "Write Code", color: "blue",
        model: { account: "codex", model: "build-model", effort: "low" }, compaction: { auto: 262_144, max: 524_288 } };
      const value = { agents: [...catalog.value.agents, reviewer, writer] };
      await handlers.putAgents({ params: undefined, query: undefined, body: { value, baseSha256: catalog.sha256 } });
      await engine.createProject({ id: "one", name: "One", repositories: [{ id: "repository", remote: null }] });
      await engine.createProject({ id: "two", name: "Two", repositories: [{ id: "repository", remote: null }] });
      expect(engine.chatAgent("one")).toMatchObject({ name: "Chris", cardId: "agent-default" });
      expect(engine.chatAgent("two")).toMatchObject({ name: "Amber", cardId: "agent-default" });
      const assign = async (project: string, cardId: string): Promise<void> => {
        const file = await handlers.getChatAgentSettings({ query: { role: "pm", project }, params: undefined, body: undefined });
        if (file.value.kind !== "pm") throw new Error("Missing Project Manager.");
        const { id, name, color } = file.value;
        await handlers.putChatAgentSettings({ query: { project }, params: undefined, body: {
          value: { id, kind: "pm", name, color, cardId }, baseSha256: file.sha256,
        } });
      };
      await expect(assign("one", "assistant")).rejects.toThrow("Choose an agent card");
      await expect(assign("one", "missing")).rejects.toThrow("Choose an agent card");
      await assign("one", reviewer.id);
      await assign("two", writer.id);
      await engine.shutdown();
      engine = await Engine.start({ home, templates });
      expect(engine.chatAgent("one")).toMatchObject({ name: "Chris", color: "red", cardId: reviewer.id, model: reviewer.model, compaction: reviewer.compaction });
      expect(engine.chatAgent("two")).toMatchObject({ name: "Amber", cardId: writer.id, model: writer.model, compaction: writer.compaction });
      const reopened = globalFileHandlers(engine);
      const saved = await reopened.getAgents();
      await reopened.putAgents({ params: undefined, query: undefined, body: {
        value: { agents: saved.value.agents.filter(({ id }) => id !== reviewer.id) }, baseSha256: saved.sha256,
      } });
      expect(engine.chatAgent("one")).toMatchObject({ name: "Chris", cardId: "agent-default" });
      expect(engine.chatAgent("two")).toMatchObject({ name: "Amber", cardId: writer.id });
    } finally {
      await engine.shutdown();
    }
  });

  it("saves a Project Manager rename in the project definition and keeps it after a restart", async () => {
    const { home, templates } = await forgeHome();
    const manager = { name: "Viola", color: "violet" as const };
    let agentId: string;
    let engine: Engine = await Engine.start({ home, templates });
    try {
      await engine.createProject({ id: "demo", name: "Demo", repositories: [{ id: "repository", remote: null }] });
      const handlers = globalFileHandlers(engine);
      const file = await handlers.getChatAgentSettings({ query: { role: "pm", project: "demo" }, params: undefined, body: undefined });
      if (file.value.kind !== "pm") throw new Error("Missing Project Manager.");
      agentId = file.value.id;
      await handlers.putChatAgentSettings({ query: { project: "demo" }, params: undefined, body: {
        value: { id: agentId, kind: "pm", ...manager }, baseSha256: file.sha256,
      } });
      expect(engine.project("demo").ctx.db.definition.read()?.pm).toEqual({ ...manager, agentId });
      await engine.shutdown();
      engine = await Engine.start({ home, templates });
      expect(engine.project("demo").ctx.db.definition.read()?.pm).toEqual({ ...manager, agentId });
    } finally {
      await engine.shutdown();
    }
  });

  it("assigns free Project Managers at start to projects that have none or share one, in project order", async () => {
    const { home, templates } = await forgeHome();
    const first = await Engine.start({ home, templates });
    await first.createProject({ id: "alpha", name: "Alpha", repositories: [{ id: "repository", remote: null }] });
    await first.createProject({ id: "beta", name: "Beta", repositories: [{ id: "repository", remote: null }] });
    await first.createProject({ id: "gamma", name: "Gamma", repositories: [{ id: "repository", remote: null }] });
    await first.shutdown();
    const strip = (id: string, pm: Project["pm"]): void => {
      const db: ProjectDb = new ProjectDb(join(home, "projects", id, "pecore.db"));
      try {
        db.definition.write({ ...db.definition.read()!, pm });
      } finally {
        db.close();
      }
    };
    strip("alpha", null);
    strip("beta", { name: "Viola", color: "violet", agentId: "pm-beta" });
    strip("gamma", { name: "Viola", color: "violet", agentId: "pm-gamma" });

    const engine = await Engine.start({ home, templates });
    try {
      expect(engine.project("alpha").ctx.project.pm).toMatchObject({ name: "Chris", color: "red", agentId: expect.stringMatching(/^pm-/) });
      expect(engine.project("beta").ctx.project.pm).toEqual({ name: "Viola", color: "violet", agentId: "pm-beta" });
      expect(engine.project("gamma").ctx.project.pm).toMatchObject({ name: "Amber", color: "orange", agentId: expect.stringMatching(/^pm-/) });
      expect(engine.project("gamma").ctx.db.definition.read()).toMatchObject({ pm: { name: "Amber" } });
    } finally {
      await engine.shutdown();
    }
  });

  it("gives a clashing Project Manager a free identity and a new agent ID", async () => {
    const { home, templates } = await forgeHome();
    const first = await Engine.start({ home, templates });
    await first.createProject({ id: "one", name: "One", repositories: [{ id: "repository", remote: null }] });
    await first.createProject({ id: "two", name: "Two", repositories: [{ id: "repository", remote: null }] });
    const handlers = globalFileHandlers(first);
    const file = await handlers.getChatAgentSettings({ query: { role: "pm", project: "two" }, params: undefined, body: undefined });
    if (file.value.kind !== "pm") throw new Error("Missing Project Manager.");
    const { id, cardId } = file.value;
    await handlers.putChatAgentSettings({ query: { project: "two" }, params: undefined, body: {
      value: { id, kind: "pm", name: "Viola", color: "violet", cardId }, baseSha256: file.sha256,
    } });
    await first.shutdown();
    const one: ProjectDb = new ProjectDb(join(home, "projects", "one", "pecore.db"));
    const two: ProjectDb = new ProjectDb(join(home, "projects", "two", "pecore.db"));
    const before = two.definition.read()!;
    const projectAgentId: string = before.pm!.agentId!;
    try {
      one.definition.write({ ...one.definition.read()!, pm: { name: "Viola", color: "violet", agentId: "pm-one" } });
      two.definition.write({ ...before, pm: { ...before.pm!, name: "Viola", color: "violet" } });
    } finally {
      one.close();
      two.close();
    }
    const engine = await Engine.start({ home, templates });
    try {
      const pm = engine.project("two").ctx.project.pm;
      expect(pm).toMatchObject({ name: "Chris", color: "red" });
      expect(pm?.agentId).not.toBe(projectAgentId);
      expect(engine.chatAgent("two")).toMatchObject({ name: "Chris", color: "red" });
    } finally {
      await engine.shutdown();
    }
  });
});
