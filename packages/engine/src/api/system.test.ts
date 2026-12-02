import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { apiClient } from "@pecore/schemas";
import type { LiveMessage } from "@pecore/schemas";
import { apiProject } from "../../test/api-project";
import { setTestConfiguration } from "../../test/configuration";
import { forgeProject, until } from "../../test/forge-project";
import { shippedTemplates, tempDir } from "../../test/tmp";
import { Engine } from "../main";
import { ChatsDb } from "../store/chats-db";
import { handlers } from "./handlers";
import { startApi } from "./server";

describe("system routes", () => {
  it("deletes one notification persistently and refreshes the unread count", async () => {
    const { home, engine, call, close } = await apiProject();
    let retainedId: string;
    try {
      engine.notify({ kind: "test", title: "Remove me", body: "First update" });
      engine.notify({ kind: "test", title: "Keep me", body: "Second update" });
      const notifications = await call("listNotifications");
      const removedId: string = notifications.find(({ title }) => title === "Remove me")!.id;
      retainedId = notifications.find(({ title }) => title === "Keep me")!.id;
      const before: number = (await call("getStatus")).notifications;
      const events: LiveMessage[] = [];
      engine.on("live", (event: LiveMessage) => events.push(event));

      expect(await call("deleteNotification", { params: { id: removedId } })).toEqual({ ok: true });
      expect(await call("deleteNotification", { params: { id: removedId } })).toEqual({ ok: true });
      expect((await call("getStatus")).notifications).toBe(before - 1);
      expect(events.filter((event) => event.type === "notify" && event.kind === "deleted")).toHaveLength(1);
      expect(await call("listNotifications")).toEqual(notifications.filter(({ id }) => id !== removedId));
    } finally {
      await close();
    }
    const db: ChatsDb = new ChatsDb(join(home, "chats.db"));
    try {
      expect(db.notifications().filter(({ kind }) => kind === "test").map(({ id }) => id)).toEqual([retainedId]);
    } finally {
      db.close();
    }
  });

  it("checks prerequisites with the setting each one points to; unknown accounts are 404", async () => {
    const { call, close } = await apiProject();
    expect(await call("checkPrerequisites")).toContainEqual(expect.objectContaining({ tool: "git", ok: true, setting: null }));
    await expect(call("recheckAccount", { params: { id: "nope" } })).rejects.toMatchObject({ status: 404 });
    await expect(call("accountOptions", { params: { id: "nope" }, query: {} })).rejects.toMatchObject({ status: 404 });
    expect(await call("listLogins")).toEqual([]);
    await close();
  });

  it("returns and refreshes the usage view without a harness", async () => {
    const { call, close } = await apiProject();
    try {
      expect(await call("getUsage")).toEqual({ harnesses: [] });
      expect(await call("refreshUsage")).toEqual({ harnesses: [] });
    } finally {
      await close();
    }
  });

  it("starts account discovery from the API", async () => {
    const { engine, call, close } = await apiProject();
    try {
      const discover = vi.spyOn(engine, "discoverAccounts").mockResolvedValue();
      expect(await call("discoverAccounts")).toEqual({ ok: true });
      expect(discover).toHaveBeenCalledOnce();
    } finally {
      await close();
    }
  });

  it("creates the plain Git account a private host uses, without a login", async () => {
    const { call, close } = await apiProject();
    try {
      expect(await call("ensureForgeAccount", { body: { host: "git.example.test" } })).toEqual({ account: "git-git-example-test" });
      expect((await call("getAccounts")).value.accounts).toContainEqual(expect.objectContaining({
        id: "git-git-example-test", kind: "forge", forge: "git", tool: "git", host: "git.example.test",
      }));
      expect(await call("ensureForgeAccount", { body: { host: "git.example.test" } })).toEqual({ account: "git-git-example-test" });
    } finally {
      await close();
    }
  });

  it("recheck of a forge account releases the job waiting with auth; a tool login streams progress", async () => {
    const { forge, engine } = await forgeProject();
    const api = await startApi(engine, { handlers: handlers("t"), validateResponses: true });
    const call = apiClient({ port: api.port, token: api.token });
    const p = engine.project("shop");
    const { id } = await call("createJob", { body: { project: "shop", title: "Add hello", request: "x", ticketId: "7" } });
    await until(() => p.executor.job(id).state !== "queued");
    await forge.set({ tokenValid: false });
    await until(() => p.executor.job(id).waiting_reason === "auth");
    expect(await call("recheckAccount", { params: { id: "gh-test" } })).toEqual({ state: "logged_out" });
    expect(await call("getAccountStates")).toEqual({ "gh-test": "logged_out" });
    expect(p.executor.job(id).waiting_reason).toBe("auth");
    await forge.set({ tokenValid: true });
    expect(await call("recheckAccount", { params: { id: "gh-test" } })).toEqual({ state: "logged_in" });
    expect(await call("getAccountStates")).toEqual({ "gh-test": "logged_in" });
    await until(() => p.executor.job(id).state === "succeeded");

    const messages: LiveMessage[] = [];
    engine.on("live", (m: LiveMessage) => messages.push(m));
    expect(await call("startAccountLogin", { params: { id: "gh-test" } })).toEqual({ loginId: "tool:gh-test" });
    await until(() => messages.some((m) => m.type === "login.progress" && m.loginId === "tool:gh-test" && m.done));
    expect((await forge.state()).calls).toContain("auth login --hostname github.com --web --git-protocol https");
    await api.close();
    await engine.shutdown();
  });

  it("stops a login through the API and emits no completion for it", async () => {
    const root = await tempDir();
    const home = join(root, "home");
    const connectors = join(root, "connectors");
    const savedHome = process.env.HOME;
    await mkdir(connectors, { recursive: true });
    await writeFile(join(connectors, "slow.json"), JSON.stringify({
      name: "slow",
      title: "Slow",
      kind: "native",
      harness: { program: "/bin/sh", versionArgs: ["--version"], versionRange: ">=0" },
      command: ["/bin/sh", "-c", "exit 1"],
      loginCommand: ["/bin/sh", "-c", "printf 'Open https://login.example.test/device\\n'\nexec sleep 60"],
      loginUrlPattern: "https://\\S+",
      loginCheck: { kind: "identity" },
    }));
    await setTestConfiguration(home, "accounts", { accounts: [{ id: "slow", kind: "model", provider: "slow", connector: "slow", login: "subscription" }] });
    process.env.HOME = home;
    const engine = await Engine.start({ home, templates: shippedTemplates, agents: { connectorsDir: connectors, adaptersDir: join(root, "adapters"), adapters: {} }, checkLogins: false });
    const api = await startApi(engine, { handlers: handlers("t"), validateResponses: true });
    const call = apiClient({ port: api.port, token: api.token });
    try {
      const messages: LiveMessage[] = [];
      engine.on("live", (message: LiveMessage) => messages.push(message));
      const { loginId } = await call("startHarnessLogin", { params: { connector: "slow" }, body: {} });
      await until(() => messages.some((message) => message.type === "login.progress" && message.loginId === loginId && message.url));
      const runner = (engine as unknown as { loginRunner: { isActive(id: string): boolean } }).loginRunner;
      expect(runner.isActive(loginId)).toBe(true);
      expect(await call("stopLogin", { params: { id: loginId } })).toEqual({ ok: true });
      expect(runner.isActive(loginId)).toBe(false);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(messages.some((message) => message.type === "login.progress" && message.loginId === loginId && message.done)).toBe(false);
    } finally {
      await api.close();
      await engine.shutdown();
      process.env.HOME = savedHome;
    }
  });
});
