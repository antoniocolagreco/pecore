import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginState } from "@pecore/agents";
import { Accounts, apiClient } from "@pecore/schemas";
import type { AccountOptions, LiveMessage, LoginView, NodeAgent } from "@pecore/schemas";
import { setTestConfiguration, testConfiguration } from "../../test/configuration";
import { fakeHarnesses } from "../../test/fake-harness";
import type { FakeHarness } from "../../test/fake-harness";
import { until } from "../../test/forge-project";
import { createProjectWithWorkflows } from "../../test/project";
import { shippedTemplates, tempDir } from "../../test/tmp";
import { handlers } from "../api/handlers";
import { startApi } from "../api/server";
import { Engine } from "../main";
import { AgentServices } from "../accounts/agents";
import { findHarness } from "./autosetup";

type Notice = { kind: string; title: string; body: string };

const claude: FakeHarness = {
  version: "2.1.400",
  email: "dev@example.test",
  defaultModel: "claude-sonnet-9",
  models: { "claude-sonnet-9": ["low", "medium", "high"], "claude-opus-9": ["default", "low", "medium", "high", "max"], "claude-haiku-9": [] },
};

const codex: FakeHarness = {
  version: "0.170.0",
  email: "dev@example.test",
  variants: true,
  defaultModel: "gpt-9",
  models: { "gpt-9": ["low", "medium", "high"], "gpt-9-pro": ["high", "xhigh"], "gpt-9-mini": ["low", "medium"] },
};

const opencode: FakeHarness = {
  version: "2.4.0",
  email: null,
  defaultModel: "opencode/big-pickle",
  cliModels: ["openrouter/qwen/qwen3-max", "opencode/big-pickle", "openrouter/deepseek/deepseek-v4-flash"],
  models: { "opencode/big-pickle": ["low", "high"], "openrouter/qwen/qwen3-max": ["low", "medium", "high"], "openrouter/deepseek/deepseek-v4-flash": ["minimal", "low"] },
};

const pi: FakeHarness = {
  version: "1.5.2",
  email: null,
  defaultModel: "opencode-go/kimi-k3",
  models: { "opencode-go/kimi-k3": ["low", "high", "max"], "opencode-go/glm-5.3": ["low", "high"] },
};

const opencodeConfig = `{
  // chosen in opencode
  "$schema": "https://opencode.ai/config.json",
  "model": "opencode/big-pickle",
}
`;

const saved = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };

beforeEach(() => {
  delete process.env.XDG_CONFIG_HOME;
});

afterEach(() => {
  process.env.HOME = saved.HOME;
  if (saved.XDG_CONFIG_HOME === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = saved.XDG_CONFIG_HOME;
});

async function setup() {
  const root = await tempDir();
  const home = join(root, "home");
  process.env.HOME = join(root, "user");
  await mkdir(join(process.env.HOME, ".config", "opencode"), { recursive: true });
  await writeFile(join(process.env.HOME, ".config", "opencode", "opencode.jsonc"), opencodeConfig);
  const harnesses = await fakeHarnesses(root);
  const notices: Notice[] = [];
  const start = async (waitForDiscovery: boolean = true, checkLogins: boolean = true) => {
    const engine = await Engine.start({
      home,
      templates: shippedTemplates,
      agents: { connectorsDir: harnesses.connectorsDir, adaptersDir: join(root, "adapters"), adapters: {} },
      notify: (n) => notices.push(n),
      checkLogins,
    });
    if (waitForDiscovery) await engine.setupDone;
    const api = await startApi(engine, { handlers: handlers("0.0.0-test"), validateResponses: true });
    const call = apiClient({ port: api.port, token: api.token });
    return { engine, call, close: async () => { await api.close(); await engine.shutdown(); } };
  };
  const records = () => testConfiguration(home, (configuration) => ({ ...configuration.read(), tracking: configuration.autoSetupProfiles() }));
  return { home, harnesses, notices, start, records };
}

describe("auto-setup", () => {
  it("reads quota from app start without a Usage call and emits usage.changed", async () => {
    const s = await setup();
    await s.harnesses.set("claude-code", {
      ...claude,
      quotaDelayMs: 300,
      quotaText: "**5-hour limit** — **40%**\n\n**Weekly · all models** — **65%** · Resets Dec 9, 8:00 PM",
    });
    const connectorFile = join(s.harnesses.connectorsDir, "claude-code.json");
    const connector = JSON.parse(await readFile(connectorFile, "utf8")) as Record<string, unknown>;
    await writeFile(connectorFile, JSON.stringify({ ...connector, quotaCommand: "/usage" }));
    const app = await s.start(false);
    const messages: LiveMessage[] = [];
    app.engine.on("live", (message: LiveMessage) => messages.push(message));
    try {
      await until(() => messages.some((message) => message.type === "usage.changed" && message.connector === "claude-code"), 15_000);
      const view = await app.call("getUsage");
      const account = view.harnesses.find((harness) => harness.connector === "claude-code")?.accounts[0];
      expect(account).toMatchObject({ connected: true, supported: true, errorKind: null });
      expect(account?.readAt).toBeGreaterThan(0);
      expect(account?.windows).toEqual([
        { kind: "five_hour", usedPercent: 40, resetsAt: null, resetText: null },
        { kind: "weekly", usedPercent: 65, resetsAt: null, resetText: "Dec 9, 8:00 PM" },
      ]);
    } finally {
      await app.close();
    }
  });

  it("returns from refreshUsage before a slow quota read finishes", async () => {
    const s = await setup();
    await s.harnesses.set("claude-code", {
      ...claude,
      quotaDelayMs: 2000,
      quotaText: "**5-hour limit** — **40%**\n\n**Weekly · all models** — **65%**",
    });
    const connectorFile = join(s.harnesses.connectorsDir, "claude-code.json");
    const connector = JSON.parse(await readFile(connectorFile, "utf8")) as Record<string, unknown>;
    await writeFile(connectorFile, JSON.stringify({ ...connector, quotaCommand: "/usage" }));
    const app = await s.start(false);
    try {
      await until(async () => (await app.call("listLogins")).some((login) => login.connector === "claude-code" && login.state === "logged_in"), 15_000);
      const started = Date.now();
      await app.call("refreshUsage");
      expect(Date.now() - started).toBeLessThan(1000);
    } finally {
      await app.close();
    }
  });

  it("makes a model account available before the other harnesses finish checking", async () => {
    const s = await setup();
    await s.harnesses.set("claude-code", claude);
    const gate: string = join(await tempDir(), "release");
    await writeFile(join(s.harnesses.connectorsDir, "..", "bin", "opencode"),
      `#!/bin/sh\nwhile [ ! -f "${gate}" ]; do /bin/sleep 0.05; done\nexit 1\n`, { mode: 0o700 });
    const app = await s.start(false);
    try {
      await until(() => app.engine.global().accounts.accounts.some(({ id }) => id === "claude-code")
        && !app.engine.accountDiscovery().includes("claude-code"), 3000);
      expect(await app.call("getAccountDiscovery")).toContain("opencode");
      expect((await app.call("getAccounts")).value.accounts).toContainEqual(expect.objectContaining({ id: "claude-code" }));
      expect((await app.call("getSettings")).value).toHaveProperty("projectsFolder");
    } finally {
      await writeFile(gate, "");
      await app.close();
    }
  });

  it("checks each harness on its own and shows the row that ends first", async () => {
    const s = await setup();
    await s.harnesses.set("claude-code", claude);
    await s.harnesses.set("codex", codex);
    const originalCheck = AgentServices.prototype.check;
    let releaseCodex: (() => void) | undefined;
    const check = vi.spyOn(AgentServices.prototype, "check").mockImplementation(async function (this: AgentServices, login, options) {
      if (login.connector === "codex" && options?.providers) {
        await new Promise<void>((resolve) => { releaseCodex = resolve; });
        return { state: "logged_in" } as LoginState;
      }
      return originalCheck.call(this, login, options);
    });
    const app = await s.start();
    try {
      await until(async () => (await app.call("listLogins")).find((login) => login.connector === "claude-code")?.status.state === "ready", 10_000);
      const logins: LoginView[] = await app.call("listLogins");
      expect(logins.find((login) => login.connector === "claude-code")?.status).toEqual({ state: "ready" });
      expect(logins.find((login) => login.connector === "codex")).toMatchObject({
        state: "logged_in",
        status: { state: "not_ready", reason: "unchecked" },
      });
      expect(releaseCodex).toBeDefined();
      releaseCodex!();
      await until(async () => (await app.call("listLogins")).find((login) => login.connector === "codex")?.status.state === "ready", 10_000);
    } finally {
      releaseCodex?.();
      check.mockRestore();
      await app.close();
    }
  }, 20_000);

  it("checks a harness while another harness is still being discovered", async () => {
    const s = await setup();
    await s.harnesses.set("claude-code", claude);
    const gate: string = join(await tempDir(), "release");
    await writeFile(join(s.harnesses.connectorsDir, "..", "bin", "opencode"),
      `#!/bin/sh\nwhile [ ! -f "${gate}" ]; do /bin/sleep 0.05; done\nexit 1\n`, { mode: 0o700 });
    const originalCheck = AgentServices.prototype.check;
    let loginChecked: boolean = false;
    let released: boolean = false;
    const events: { loginChecked: boolean; released: boolean }[] = [];
    const check = vi.spyOn(AgentServices.prototype, "check").mockImplementation(async function (this: AgentServices, login, options) {
      const state = await originalCheck.call(this, login, options);
      if (login.connector === "claude-code" && options?.providers) loginChecked = true;
      return state;
    });
    const changed = vi.spyOn(Engine.prototype, "configurationChanged").mockImplementation(function (this: Engine, kind) {
      if (kind === "accounts") events.push({ loginChecked, released });
    });
    const app = await s.start(false);
    try {
      await until(() => events.some((event) => event.loginChecked && !event.released), 10_000);
      expect(app.engine.accountDiscovery()).toContain("opencode");
      expect((await app.call("listLogins")).find((login) => login.connector === "claude-code")?.status).toEqual({ state: "ready" });
    } finally {
      released = true;
      await writeFile(gate, "");
      changed.mockRestore();
      check.mockRestore();
      await app.close();
    }
  }, 20_000);

  it("lists an installed Pi 1.8.0 before its session check ends", async () => {
    const s = await setup();
    await s.harnesses.set("pi", { ...pi, version: "1.8.0" });
    await setTestConfiguration(s.home, "accounts", { accounts: [{ id: "pi", kind: "model", provider: "pi", connector: "pi", login: "subscription" }] });
    const originalCheck = AgentServices.prototype.check;
    let release: (() => void) | undefined;
    const check = vi.spyOn(AgentServices.prototype, "check").mockImplementation(async function (this: AgentServices, login, options) {
      if (login.connector === "pi" && !options?.providers) await new Promise<void>((resolve) => { release = resolve; });
      return originalCheck.call(this, login, options);
    });
    const app = await s.start(false);
    try {
      await until(async () => {
        const harness = (await app.call("getSetup")).harnesses.find((item) => item.connector === "pi");
        return harness?.installed === true && harness.version === "1.8.0";
      }, 5000);
      expect((await app.call("getSetup")).harnesses.find((item) => item.connector === "pi")).toMatchObject({ installed: true, version: "1.8.0" });
      expect(release).toBeDefined();
    } finally {
      release?.();
      check.mockRestore();
      await app.close();
    }
  });

  it("holds a job created during setup until the agent cards have a model", async () => {
    const s = await setup();
    await s.harnesses.set("claude-code", claude);
    const gate: string = join(await tempDir(), "release");
    await writeFile(join(s.harnesses.connectorsDir, "..", "bin", "opencode"),
      `#!/bin/sh\nwhile [ ! -f "${gate}" ]; do /bin/sleep 0.05; done\nexit 1\n`, { mode: 0o700 });
    const app = await s.start(false);
    try {
      await createProjectWithWorkflows(app.engine, { id: "demo", name: "Demo", repositories: [{ id: "repository", remote: null }] }, ["feature-to-local-commit"]);
      const id: string = await app.engine.createJob("demo", { title: "Wait for setup", request: "Wait" });
      const p = app.engine.project("demo");
      const runs = (): number => (p.ctx.db.db.prepare("SELECT count(*) AS n FROM node_runs WHERE job_id = ?").get(id) as { n: number }).n;
      await new Promise((r) => setTimeout(r, 150));
      expect(p.executor.job(id).state).toBe("queued");
      expect(runs()).toBe(0);
      await writeFile(gate, "");
      await app.engine.setupDone;
      await until(() => runs() > 0, 5000);
      expect(p.executor.job(id).failure_reason).not.toBe("AGENT_UNAVAILABLE");
    } finally {
      await writeFile(gate, "");
      await app.close();
    }
  });

  it("sets up every logged-in harness at start with models and efforts read from the harness", async () => {
    const s = await setup();
    await s.harnesses.set("claude-code", claude);
    await s.harnesses.set("codex", codex);
    await s.harnesses.set("opencode", opencode);
    await mkdir(s.home, { recursive: true });
    const app = await s.start();

    const { accounts } = (await s.records()).accounts;
    expect(accounts).toHaveLength(3);
    expect(accounts.every(({ enabled }) => enabled === true)).toBe(true);
    expect(accounts).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" }),
        expect.objectContaining({ id: "codex", kind: "model", provider: "openai", connector: "codex", login: "subscription" }),
        expect.objectContaining({ id: "opencode", kind: "model", provider: "opencode", connector: "opencode", login: "subscription" }),
    ]));
    const profiles = [
      { id: "claude-code-frontier", account: "claude-code", model: "claude-opus-9", effort: "max" },
      { id: "claude-code-strong", account: "claude-code", model: "claude-sonnet-9", effort: "high" },
      { id: "claude-code-standard", account: "claude-code", model: "claude-sonnet-9", effort: "medium" },
      { id: "claude-code-cheap", account: "claude-code", model: "claude-haiku-9", effort: null },
      { id: "codex-frontier", account: "codex", model: "gpt-9-pro", effort: "xhigh" },
      { id: "codex-strong", account: "codex", model: "gpt-9", effort: "high" },
      { id: "codex-standard", account: "codex", model: "gpt-9", effort: "medium" },
      { id: "codex-cheap", account: "codex", model: "gpt-9-mini", effort: "low" },
      { id: "opencode-frontier", account: "opencode", model: "openrouter/qwen/qwen3-max", effort: "high" },
      { id: "opencode-strong", account: "opencode", model: "opencode/big-pickle", effort: "high" },
      { id: "opencode-standard", account: "opencode", model: "opencode/big-pickle", effort: "low" },
      { id: "opencode-cheap", account: "opencode", model: "openrouter/deepseek/deepseek-v4-flash", effort: "minimal" },
    ];
    expect((await s.records()).profiles).toEqual({ profiles });
    expect((await s.records()).tracking).toEqual({ profiles });
    expect((await s.records()).tiers).toEqual({
      tiers: {
        frontier: ["claude-code-frontier", "codex-frontier", "opencode-frontier"],
        strong: ["claude-code-strong", "codex-strong", "opencode-strong"],
        standard: ["claude-code-standard", "codex-standard", "opencode-standard"],
        cheap: ["claude-code-cheap", "codex-cheap", "opencode-cheap"],
      },
    });
    const standard = app.engine.global().profiles.profiles.find(({ id }) => id === "claude-code-standard")!;
    expect(app.engine.chatAgent()?.model).toEqual({ account: standard.account, model: standard.model, effort: standard.effort });
    expect(app.engine.global().profiles.profiles).toHaveLength(12);
    expect(s.notices).toEqual([{ kind: "auto-setup", title: "PE/CORE setup", body: "Set up Claude Code, Codex, and OpenCode: 12 profiles added" }]);
    expect(await app.call("listNotifications")).toContainEqual(expect.objectContaining({ kind: "auto-setup", body: "Set up Claude Code, Codex, and OpenCode: 12 profiles added" }));
    await until(async () => (await app.call("getSetup")).workingAccounts.length === 3, 10_000);
    expect(await app.call("getSetup")).toEqual({
      harnesses: [
        { connector: "claude-code", installed: true, version: "2.1.400", loggedIn: true, loginCheck: "identity" },
        { connector: "codex", installed: true, version: "0.170.0", loggedIn: true, loginCheck: "identity" },
        { connector: "opencode", installed: true, version: "2.4.0", loggedIn: true, loginCheck: "models" },
        { connector: "pi", installed: false, version: null, loggedIn: false, loginCheck: "models" },
      ],
      workingAccounts: ["claude-code", "codex", "opencode"],
      accountStatuses: {
        "claude-code": { state: "ready" },
        codex: { state: "ready" },
        opencode: { state: "ready" },
      },
    });
    await app.close();
  });

  it("shows the connected providers of OpenCode and Pi without reading their credentials", async () => {
    const s = await setup();
    await s.harnesses.set("opencode", { ...opencode, authList: "opencode-go  opencode-go                 stored\nopenrouter   API key                      stored" });
    await s.harnesses.set("pi", pi);
    const secret = "sk-live-very-secret-value";
    await mkdir(join(process.env.HOME!, ".pi", "agent"), { recursive: true });
    await writeFile(join(process.env.HOME!, ".pi", "agent", "auth.json"), JSON.stringify({
      "openai-codex": { type: "oauth", access: secret },
      anthropic: { type: "api_key", key: secret },
    }));
    const app = await s.start();
    try {
      await vi.waitFor(async () => {
        const logins: LoginView[] = await app.call("listLogins");
        expect(logins.find((login) => login.connector === "opencode")).toMatchObject({ state: "logged_in", providers: ["opencode-go", "openrouter"] });
        expect(logins.find((login) => login.connector === "pi")).toMatchObject({ state: "logged_in", providers: ["anthropic", "openai-codex"] });
        expect(JSON.stringify(logins)).not.toContain(secret);
      }, { timeout: 15_000 });
    } finally {
      await app.close();
    }
  }, 20_000);

  it("checks a harness for setup without reading its connected providers", async () => {
    const s = await setup();
    await s.harnesses.set("opencode", opencode);
    const agents = new AgentServices(
      { connectorsDir: s.harnesses.connectorsDir, adaptersDir: join(s.home, "adapters"), adapters: {} },
      s.home,
      () => Accounts.parse({ accounts: [] }),
    );
    expect(await agents.loadConnectors()).toEqual([]);
    const check = vi.spyOn(agents, "check");
    const finding = await findHarness(agents, "opencode");
    expect(finding.harness.loggedIn).toBe(true);
    expect(check).toHaveBeenCalledTimes(1);
    expect(check.mock.calls[0]).toHaveLength(1);
  });

  it("shows connected providers when a model-only login lists no models", async () => {
    const s = await setup();
    await s.harnesses.set("opencode", { ...opencode, cliModels: undefined, authList: "opencode-go  OpenCode Go                 stored\nopenrouter  API key                      stored" });
    await setTestConfiguration(s.home, "accounts", { accounts: [{ id: "opencode", kind: "model", provider: "opencode", connector: "opencode", login: "subscription" }] });
    const app = await s.start(false, false);
    try {
      const login = (await app.engine.loginViews())[0]!;
      expect(await app.call("recheckLogin", { params: { id: login.id } })).toMatchObject({
        state: "unknown",
        providers: ["opencode-go", "openrouter"],
      });
    } finally {
      await app.close();
    }
  });

  it("a second start with the same harnesses changes nothing", async () => {
    const s = await setup();
    await s.harnesses.set("claude-code", claude);
    await s.harnesses.set("codex", codex);
    await s.harnesses.set("opencode", opencode);
    await (await s.start()).close();
    const before = await s.records();

    await (await s.start()).close();
    expect(await s.records()).toEqual(before);
    expect(s.notices).toHaveLength(1);
  });

  it("keeps a disabled account, skips its checks and does not use it for the Assistant or the provider list", async () => {
    const s = await setup();
    await s.harnesses.set("claude-code", claude);
    await (await s.start()).close();
    const accounts = (await s.records()).accounts.accounts.map((account) => ({ ...account, enabled: false }));
    await setTestConfiguration(s.home, "accounts", { accounts });
    const check = vi.spyOn(AgentServices.prototype, "check");
    const app = await s.start();
    try {
      expect((await s.records()).accounts.accounts).toEqual(accounts);
      expect((await app.call("getAccounts")).value.accounts).toEqual(accounts);
      expect((await app.call("getSetup")).workingAccounts).toEqual([]);
      expect((await app.call("getSetup")).harnesses.find(({ connector }) => connector === "claude-code")).toMatchObject({ installed: true, loggedIn: false });
      expect((await app.call("getChatAgentSettings", { query: { role: "assistant" } })).effectiveModel).toBeNull();
      const login = (await app.call("listLogins"))[0]!;
      expect(await app.call("recheckLogin", { params: { id: login.id } })).toMatchObject({ account: "claude-code", state: "unchecked" });
      expect(await app.call("recheckAccount", { params: { id: "claude-code" } })).toEqual({ state: "unknown" });
      expect(check).not.toHaveBeenCalled();

      const file = await app.call("getAccounts");
      await app.call("putAccounts", { body: { value: { accounts: accounts.map((account) => ({ ...account, enabled: true })) }, baseSha256: file.sha256 } });
      await vi.waitFor(async () => expect((await app.call("getSetup")).workingAccounts).toEqual(["claude-code"]), { timeout: 5000 });
    } finally {
      check.mockRestore();
      await app.close();
    }
  });

  it("reports a model login as unchecked while it is checked after being enabled", async () => {
    const s = await setup();
    await s.harnesses.set("claude-code", claude);
    const account = { id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription", enabled: false } as const;
    await setTestConfiguration(s.home, "accounts", { accounts: [account] });
    const app = await s.start(true, false);
    const agents = (app.engine as unknown as { agents: AgentServices }).agents;
    try {
      const login = (await agents.logins())[0]!;
      await agents.check(login);
      expect((await app.call("listLogins"))[0]?.state).toBe("logged_in");

      let release: (() => void) | undefined;
      const check = vi.spyOn(AgentServices.prototype, "check").mockImplementation(() => new Promise<LoginState>((resolve) => {
        release = () => resolve({ state: "logged_in", email: "dev@example.test" });
      }));
      try {
        const file = await app.call("getAccounts");
        await app.call("putAccounts", { body: { value: { accounts: [{ ...account, enabled: true }] }, baseSha256: file.sha256 } });
        await vi.waitFor(() => expect(check).toHaveBeenCalled());
        expect(await app.call("listLogins")).toEqual([expect.objectContaining({ account: "claude-code", state: "unchecked" })]);
        release!();
        agents.loginStates.set(login.id, { state: "logged_in", email: "dev@example.test" });
        await until(async () => (await app.call("listLogins"))[0]?.state === "logged_in");
      } finally {
        check.mockRestore();
      }
    } finally {
      await app.close();
    }
  });

  it("prefers an enabled harness login and refuses a disabled one", async () => {
    const s = await setup();
    await s.harnesses.set("codex", codex);
    await setTestConfiguration(s.home, "accounts", { accounts: [
      { id: "work1", kind: "model", provider: "openai", connector: "codex", login: "subscription", enabled: false },
      { id: "work2", kind: "model", provider: "openai", connector: "codex", login: "subscription", enabled: true },
    ] });
    const app = await s.start();
    try {
      const logins = await app.call("listLogins");
      const disabled = logins.find(({ account }) => account === "work1")!;
      const enabled = logins.find(({ account }) => account === "work2")!;
      await expect(app.call("startHarnessLogin", { params: { connector: "codex" }, body: { loginId: disabled.id } }))
        .rejects.toMatchObject({ status: 409, message: "Enable the account before logging in." });
      expect(await app.call("startHarnessLogin", { params: { connector: "codex" }, body: {} })).toEqual({ loginId: enabled.id });
    } finally {
      await app.close();
    }
  });

  it("refuses to start a tracker login for a disabled account", async () => {
    const s = await setup();
    await setTestConfiguration(s.home, "accounts", { accounts: [
      { id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "ann", site: "team.atlassian.net", enabled: false },
    ] });
    const app = await s.start();
    try {
      await expect(app.call("startTrackerLogin", { params: { server: "atlassian" } }))
        .rejects.toMatchObject({ status: 409, message: "Enable the account before logging in." });
    } finally {
      await app.close();
    }
  });

  it("creates and protects both cards, then preserves edits across restarts", async () => {
    const s = await setup();
    await s.harnesses.set("codex", codex);
    const app = await s.start();
    const catalog = await app.call("getAgents");
    expect(catalog.value.agents).toMatchObject([
      { id: "assistant", name: "Assistant", color: "gray", model: { account: "codex", model: "gpt-9", effort: "medium" } },
      { id: "agent-default", name: "Default Agent", color: "purple", model: { account: "codex", model: "gpt-9", effort: "medium" } },
    ]);
    for (const card of catalog.value.agents) {
      const others: NodeAgent[] = catalog.value.agents.filter(({ id }) => id !== card.id);
      await expect(app.call("putAgents", { body: { value: { agents: others }, baseSha256: catalog.sha256 } })).rejects.toThrow("cannot be renamed or deleted");
      await expect(app.call("putAgents", { body: { value: { agents: [...others, { ...card, name: "Renamed" }] }, baseSha256: catalog.sha256 } })).rejects.toThrow("cannot be renamed or deleted");
    }
    const agents: NodeAgent[] = catalog.value.agents.map((card) => ({ ...card, color: "blue", model: { account: "codex", model: "gpt-9-mini", effort: "low" } }));
    await app.call("putAgents", { body: { value: { agents }, baseSha256: catalog.sha256 } });
    expect(app.engine.chatAgent()?.model).toEqual(agents[0]?.model);
    await app.close();

    const reopened = await s.start();
    expect((await reopened.call("getAgents")).value.agents).toEqual(agents);
    await reopened.close();

    await setTestConfiguration(s.home, "agents", { agents: [] });
    const recovered = await s.start();
    expect((await recovered.call("getAgents")).value.agents).toEqual(catalog.value.agents);
    await recovered.close();
  });

  it("refreshes the profiles it wrote when the harness offer changes; profiles the user changed or removed stay as they are", async () => {
    const s = await setup();
    await s.harnesses.set("claude-code", claude);
    await (await s.start()).close();
    const { profiles, tiers } = await s.records();
    await setTestConfiguration(s.home, "profiles", {
      profiles: profiles.profiles
        .filter((p) => p.id !== "claude-code-cheap")
        .map((p) => (p.id === "claude-code-strong" ? { ...p, model: "claude-opus-9", effort: "low" } : p)),
    });
    await setTestConfiguration(s.home, "tiers", { tiers: { ...tiers.tiers, cheap: [] } });
    await s.harnesses.set("claude-code", {
      ...claude,
      models: { "claude-opus-10": ["low", "high", "max"], "claude-sonnet-9": ["low", "medium", "high", "xhigh"], "claude-opus-9": ["low", "max"], "claude-haiku-9": [] },
    });

    const app = await s.start();
    expect((await s.records()).profiles).toEqual({
      profiles: [
        { id: "claude-code-frontier", account: "claude-code", model: "claude-opus-10", effort: "max" },
        { id: "claude-code-strong", account: "claude-code", model: "claude-opus-9", effort: "low" },
        { id: "claude-code-standard", account: "claude-code", model: "claude-sonnet-9", effort: "medium" },
      ],
    });
    expect((await s.records()).tracking).toEqual({
      profiles: [
        { id: "claude-code-frontier", account: "claude-code", model: "claude-opus-10", effort: "max" },
        { id: "claude-code-strong", account: "claude-code", model: "claude-sonnet-9", effort: "high" },
        { id: "claude-code-standard", account: "claude-code", model: "claude-sonnet-9", effort: "medium" },
        { id: "claude-code-cheap", account: "claude-code", model: "claude-haiku-9", effort: null },
      ],
    });
    expect((((await s.records()).tiers) as { tiers: Record<string, string[]> }).tiers.cheap).toEqual([]);
    expect(s.notices.at(-1)?.body).toBe("Set up Claude Code: 1 profile updated");
    expect(app.engine.global().profiles.profiles.find((p) => p.id === "claude-code-frontier")?.model).toBe("claude-opus-10");
    expect(s.notices.at(-1)?.body).toBe("Set up Claude Code: 1 profile updated");
    await app.close();
  });

  it("writes nothing when no harness is usable, reports why for the banner, and sets up a harness right after logging in from the setup", async () => {
    const s = await setup();
    await s.harnesses.set("claude-code", { ...claude, email: null, loginEmail: "dev@example.test" });
    await s.harnesses.set("codex", { ...codex, version: "0.100.0" });
    await s.harnesses.set("opencode", null);
    const app = await s.start();

    expect(await s.records()).toMatchObject({
      accounts: { accounts: [] },
      profiles: { profiles: [] },
      tiers: { tiers: { frontier: [], strong: [], standard: [], cheap: [] } },
      tracking: { profiles: [] },
    });
    expect(s.notices).toEqual([]);
    expect((await app.call("getAgents")).value.agents).toMatchObject([{ name: "Assistant", color: "gray", model: null }, { name: "Default Agent", color: "purple", model: null }]);
    expect(await app.call("getSetup")).toEqual({
      harnesses: [
        { connector: "claude-code", installed: true, version: "2.1.400", loggedIn: false, loginCheck: "identity" },
        { connector: "codex", installed: true, version: "0.100.0", loggedIn: false, loginCheck: "identity" },
        { connector: "opencode", installed: false, version: null, loggedIn: false, loginCheck: "models" },
        { connector: "pi", installed: false, version: null, loggedIn: false, loginCheck: "models" },
      ],
      workingAccounts: [],
      accountStatuses: {},
    });
    await expect(app.call("startHarnessLogin", { params: { connector: "opencode" }, body: {} })).rejects.toMatchObject({ status: 404 });

    const messages: LiveMessage[] = [];
    app.engine.on("live", (m: LiveMessage) => messages.push(m));
    const { loginId } = await app.call("startHarnessLogin", { params: { connector: "claude-code" }, body: {} });
    expect(loginId).toMatch(/^claude-code:/);
    await until(() => messages.some((m) => m.type === "login.progress" && m.loginId === loginId && m.done));
    expect(messages).toContainEqual(expect.objectContaining({ type: "login.progress", loginId, url: "https://login.example.test/device" }));
    expect((await s.records()).accounts).toEqual({ accounts: [expect.objectContaining({ id: "claude-code", connector: "claude-code" })] });
    expect((((await s.records()).profiles) as { profiles: unknown[] }).profiles).toHaveLength(4);
    expect((await app.call("getAgents")).value.agents).toMatchObject([{ name: "Assistant", model: { account: "claude-code" } }, { name: "Default Agent", model: { account: "claude-code" } }]);
    expect(s.notices).toEqual([{ kind: "auto-setup", title: "PE/CORE setup", body: "Set up Claude Code: 4 profiles added" }]);
    expect(await app.call("getSetup")).toEqual({
      harnesses: [
        { connector: "claude-code", installed: true, version: "2.1.400", loggedIn: true, loginCheck: "identity" },
        { connector: "codex", installed: true, version: "0.100.0", loggedIn: false, loginCheck: "identity" },
        { connector: "opencode", installed: false, version: null, loggedIn: false, loginCheck: "models" },
        { connector: "pi", installed: false, version: null, loggedIn: false, loginCheck: "models" },
      ],
      workingAccounts: ["claude-code"],
      accountStatuses: { "claude-code": { state: "ready" } },
    });
    await app.close();
  });

  it("starts the login named by loginId when a harness has more than one account", async () => {
    const s = await setup();
    await s.harnesses.set("codex", codex);
    await setTestConfiguration(s.home, "accounts", { accounts: [
      { id: "work1", kind: "model", provider: "openai", connector: "codex", login: "subscription" },
      { id: "work2", kind: "model", provider: "openai", connector: "codex", login: "subscription" },
    ] });
    const app = await s.start();
    try {
      const selected = (await app.engine.loginViews()).find((login) => login.account === "work2")!;
      expect(await app.call("loginProviders", { params: { connector: "codex" }, query: { loginId: selected.id } })).toEqual([]);
      await expect(app.call("loginProviders", { params: { connector: "codex" }, query: { loginId: "missing" } })).rejects.toMatchObject({ status: 404 });
      const { loginId } = await app.call("startHarnessLogin", { params: { connector: "codex" }, body: { loginId: selected.id } });
      expect(loginId).toBe(selected.id);
      await expect(app.call("startHarnessLogin", { params: { connector: "codex" }, body: { loginId: "missing" } })).rejects.toMatchObject({ status: 404 });
    } finally {
      await app.close();
    }
  });

  it("reads providers from the login selected by loginId", async () => {
    const s = await setup();
    await s.harnesses.set("pi", pi);
    await setTestConfiguration(s.home, "accounts", { accounts: [
      { id: "work1", kind: "model", provider: "pi", connector: "pi", login: "subscription" },
      { id: "work2", kind: "model", provider: "pi", connector: "pi", login: "subscription" },
    ] });
    const app = await s.start();
    try {
      const selected = (await app.engine.loginViews()).find((login) => login.account === "work2")!;
      expect(await app.call("loginProviders", { params: { connector: "pi" }, query: { loginId: selected.id } })).toEqual(["openai-codex", "anthropic", "selected-login"]);
      expect(await app.call("loginProviders", { params: { connector: "pi" }, query: {} })).toEqual(["openai-codex", "anthropic"]);
    } finally {
      await app.close();
    }
  });

  it("lists the providers a harness logs in to and logs in to the chosen one", async () => {
    const s = await setup();
    await s.harnesses.set("claude-code", { ...claude, email: null });
    await s.harnesses.set("pi", pi);
    const app = await s.start();
    try {
      expect(await app.call("loginProviders", { params: { connector: "pi" }, query: {} })).toEqual(["openai-codex", "anthropic"]);
      expect(await app.call("loginProviders", { params: { connector: "claude-code" }, query: {} })).toEqual([]);
      await expect(app.call("startHarnessLogin", { params: { connector: "pi" }, body: {} })).rejects.toMatchObject({ status: 409 });
      await expect(app.call("startHarnessLogin", { params: { connector: "pi" }, body: { provider: "x; touch y" } })).rejects.toMatchObject({ status: 400 });

      const messages: LiveMessage[] = [];
      app.engine.on("live", (m: LiveMessage) => messages.push(m));
      const { loginId } = await app.call("startHarnessLogin", { params: { connector: "pi" }, body: { provider: "anthropic" } });
      await until(() => messages.some((m) => m.type === "login.progress" && m.loginId === loginId && m.done));
      expect(messages).toContainEqual(expect.objectContaining({ type: "login.progress", loginId, url: "https://login.example.test/device?provider=anthropic&env=anthropic" }));
      expect(messages).toContainEqual(expect.objectContaining({ loginId, done: true, text: "login ended (exit 0); state: logged_in" }));

      messages.length = 0;
      const key = await app.call("startHarnessLogin", { params: { connector: "pi" }, body: { provider: "opencode-go" } });
      await until(() => messages.some((m) => m.type === "login.progress" && m.loginId === key.loginId && m.text === "Enter OpenCode API key: "));
      await app.call("loginCode", { params: { id: key.loginId }, body: { code: "sk-test" } });
      await until(() => messages.some((m) => m.type === "login.progress" && m.loginId === key.loginId && m.done));
      expect(messages).toContainEqual(expect.objectContaining({ loginId: key.loginId, text: "Saved API key of 7 characters" }));
    } finally {
      await app.close();
    }
  });

  it("uses the account and Assistant model the user already has; with no ranked model every tier uses the harness default", async () => {
    const s = await setup();
    await s.harnesses.set("codex", { ...codex, variants: false, models: { "gpt-9": ["low", "medium", "high"], "gpt-9-codex": ["medium"] } });
    await mkdir(s.home, { recursive: true });
    await setTestConfiguration(s.home, "accounts", { accounts: [{ id: "work", kind: "model", provider: "openai", connector: "codex", login: "subscription" }] });
    await setTestConfiguration(s.home, "profiles", { profiles: [{ id: "mine", account: "work", model: "gpt-9" }] });
    await setTestConfiguration(s.home, "agents", { agents: [{ id: "assistant", kind: "agent", name: "Assistant", color: "gray", model: { account: "work", model: "gpt-9", effort: null }, compaction: { auto: 131_072, max: 262_144 } }] });
    const app = await s.start();

    expect((await s.records()).accounts).toEqual({ accounts: [{ id: "work", kind: "model", provider: "openai", connector: "codex", login: "subscription", email: null, maxParallel: 2, enabled: true }] });
    expect((await s.records()).profiles).toEqual({
      profiles: [
        { id: "mine", account: "work", model: "gpt-9", effort: null },
        { id: "codex-frontier", account: "work", model: "gpt-9", effort: "high" },
        { id: "codex-strong", account: "work", model: "gpt-9", effort: "high" },
        { id: "codex-standard", account: "work", model: "gpt-9", effort: "medium" },
        { id: "codex-cheap", account: "work", model: "gpt-9", effort: "low" },
      ],
    });
    expect(app.engine.chatAgent()?.model).toEqual({ account: "work", model: "gpt-9", effort: null });
    expect(s.notices.at(-1)?.body).toBe("Set up Codex: 4 profiles added");
    await app.close();
  });

  it("does not set up an OpenCode account whose models are only free models and has no connected provider", async () => {
    const s = await setup();
    await s.harnesses.set("opencode", { ...opencode, cliModels: ["opencode/beam-free"], models: { "opencode/beam-free": [] }, authList: "" });
    const app = await s.start();
    try {
      expect((await s.records()).accounts.accounts).toEqual([]);
      expect((await app.call("getSetup")).harnesses.find(({ connector }) => connector === "opencode")).toMatchObject({ installed: true, loggedIn: false });
      expect((await app.call("getSetup")).workingAccounts).toEqual([]);
      expect((await app.call("getAgents")).value.agents).toMatchObject([{ name: "Assistant", model: null }, { name: "Default Agent", model: null }]);
    } finally {
      await app.close();
    }
  });

  it("does not set up an OpenCode account when the provider list cannot be read", async () => {
    const s = await setup();
    await s.harnesses.set("opencode", { ...opencode, authListExit: 1 });
    const app = await s.start();
    try {
      expect((await s.records()).accounts.accounts).toEqual([]);
      expect((await app.call("getSetup")).harnesses.find(({ connector }) => connector === "opencode")).toMatchObject({ installed: true, loggedIn: false });
      expect((await app.call("getSetup")).workingAccounts).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("shows OpenCode as logged in when it lists models, since it reports no account, and keeps the verified status when a recheck fails", async () => {
    const s = await setup();
    await s.harnesses.set("opencode", opencode);
    const first = await s.start();
    await vi.waitFor(async () => expect((await first.call("listLogins")).find((item) => item.connector === "opencode")).toMatchObject({ account: "opencode", state: "logged_in", email: null }), { timeout: 15_000 });
    await first.close();
    const app = await s.start();
    const login = async () => (await app.call("listLogins")).find((item) => item.connector === "opencode");
    await vi.waitFor(async () => expect(await login()).toMatchObject({ state: "logged_in", email: null }), { timeout: 15_000 });
    expect(await app.call("recheckLogin", { params: { id: (await login())!.id } })).toMatchObject({ state: "logged_in", email: null, plan: null });
    expect(await app.call("accountOptions", { params: { id: "opencode" }, query: {} })).toEqual({
      models: ["openrouter/qwen/qwen3-max", "opencode/big-pickle", "openrouter/deepseek/deepseek-v4-flash"],
      efforts: ["low", "high"],
    });
    await s.harnesses.set("opencode", { ...opencode, cliModels: undefined });
    expect(await app.call("recheckLogin", { params: { id: (await login())!.id } })).toMatchObject({
      state: "unknown",
      status: { state: "ready" },
      email: null,
    });
    expect((await app.call("accountOptions", { params: { id: "opencode" }, query: {} }))?.models).toHaveLength(3);
    await app.close();
  });

  it("returns the names the harness gives its model options", async () => {
    const s = await setup();
    await s.harnesses.set("claude-code", {
      ...claude,
      defaultModel: "opus",
      models: { opus: ["low", "medium"], sonnet: ["low"] },
      modelNames: { opus: "Opus 5.5" },
    });
    const app = await s.start();
    expect(await app.call("accountOptions", { params: { id: "claude-code" }, query: {} })).toEqual({
      models: ["opus", "sonnet"],
      efforts: ["low", "medium"],
      names: { opus: "Opus 5.5" },
    });
    expect(await app.call("accountOptions", { params: { id: "claude-code" }, query: { model: "sonnet" } })).toEqual({
      models: ["opus", "sonnet"],
      efforts: ["low"],
      names: { opus: "Opus 5.5" },
    });
    await app.close();
  });

  it("reports a model-only login as unchecked until its connector check reads the models", async () => {
    const s = await setup();
    await s.harnesses.set("pi", pi);
    await setTestConfiguration(s.home, "accounts", { accounts: [{ id: "pi", kind: "model", provider: "pi", connector: "pi", login: "subscription" }] });
    const app = await s.start(false, false);
    try {
      const agents = (app.engine as unknown as { agents: AgentServices }).agents;
      const login = (await agents.logins())[0]!;
      expect(await app.engine.loginViews()).toEqual([expect.objectContaining({ id: login.id, state: "unchecked" })]);
      await agents.check(login);
      expect(await app.engine.loginViews()).toEqual([expect.objectContaining({ id: login.id, state: "logged_in" })]);
      expect(await app.engine.recheckLogin(login.id)).toMatchObject({ state: "logged_in", email: null });
    } finally {
      await app.close();
    }
  });

  it("shows pi as logged in when its ACP session lists models, and takes its models and efforts from the session", async () => {
    const s = await setup();
    await s.harnesses.set("pi", pi);
    const app = await s.start();
    const login = async () => (await app.call("listLogins")).find((item) => item.connector === "pi");
    await vi.waitFor(async () => expect(await login()).toMatchObject({ state: "logged_in", email: null }), { timeout: 15_000 });
    expect(await app.call("recheckLogin", { params: { id: (await login())!.id } })).toMatchObject({ state: "logged_in", email: null, plan: null });
    expect(await app.call("accountOptions", { params: { id: "pi" }, query: {} })).toEqual({
      models: ["opencode-go/kimi-k3", "opencode-go/glm-5.3"],
      efforts: ["low", "high", "max"],
    });
    expect(await app.call("accountOptions", { params: { id: "pi" }, query: { model: "opencode-go/glm-5.3" } })).toEqual({
      models: ["opencode-go/kimi-k3", "opencode-go/glm-5.3"],
      efforts: ["low", "high"],
    });
    expect((await s.records()).profiles).toEqual({ profiles: [
      { id: "pi-frontier", account: "pi", model: "opencode-go/kimi-k3", effort: "max" },
      { id: "pi-strong", account: "pi", model: "opencode-go/kimi-k3", effort: "max" },
      { id: "pi-standard", account: "pi", model: "opencode-go/kimi-k3", effort: "high" },
      { id: "pi-cheap", account: "pi", model: "opencode-go/kimi-k3", effort: "low" },
    ] });
    await app.close();
  });

  it("lists only the models of the connected providers", async () => {
    const s = await setup();
    await s.harnesses.set("opencode", { ...opencode, authList: "opencode-go  OpenCode Go                 stored\nopenrouter  API key                      stored\n" });
    const app = await s.start();
    expect(await app.call("accountOptions", { params: { id: "opencode" }, query: {} })).toMatchObject({
      models: ["openrouter/qwen/qwen3-max", "openrouter/deepseek/deepseek-v4-flash"],
    });
    await app.close();
  });

  it("matches provider IDs when the display name differs and keeps a filtered default model", async () => {
    const s = await setup();
    await s.harnesses.set("opencode", {
      ...opencode,
      authListJson: [{ id: "openrouter", name: "OpenRouter API", connections: [{ type: "key" }] }],
    });
    const app = await s.start();
    try {
      expect(await app.call("accountOptions", { params: { id: "opencode" }, query: {} })).toEqual({
        models: ["openrouter/qwen/qwen3-max", "openrouter/deepseek/deepseek-v4-flash"],
        efforts: ["low", "high"],
      });
      expect((await s.records()).profiles.profiles.filter(({ account }) => account === "opencode")).toEqual([
        { id: "opencode-frontier", account: "opencode", model: "openrouter/qwen/qwen3-max", effort: "high" },
        { id: "opencode-strong", account: "opencode", model: "openrouter/qwen/qwen3-max", effort: "high" },
        { id: "opencode-standard", account: "opencode", model: "openrouter/qwen/qwen3-max", effort: "medium" },
        { id: "opencode-cheap", account: "opencode", model: "openrouter/deepseek/deepseek-v4-flash", effort: "minimal" },
      ]);
    } finally {
      await app.close();
    }
  });

  it("reads an account's models once and again only when asked to refresh", async () => {
    const s = await setup();
    await s.harnesses.set("opencode", opencode);
    await setTestConfiguration(s.home, "accounts", { accounts: [{ id: "opencode", kind: "model", provider: "opencode", connector: "opencode", login: "subscription" }] });
    const app = await s.start(true, false);
    const first = { models: ["openrouter/qwen/qwen3-max", "opencode/big-pickle", "openrouter/deepseek/deepseek-v4-flash"], efforts: ["low", "high"] };
    expect(await app.call("accountOptions", { params: { id: "opencode" }, query: {} })).toEqual(first);
    await s.harnesses.set("opencode", { ...opencode, cliModels: ["opencode/big-pickle"] });
    expect(await app.call("accountOptions", { params: { id: "opencode" }, query: {} })).toEqual(first);
    const refreshed = { models: ["opencode/big-pickle"], efforts: ["low", "high"] };
    expect(await app.call("refreshAccountOptions", { params: { id: "opencode" } })).toEqual(refreshed);
    expect(await app.call("accountOptions", { params: { id: "opencode" }, query: {} })).toEqual(refreshed);
    await app.close();
  });

  it("keeps a verified empty model list apart from a failed read", async () => {
    const s = await setup();
    await s.harnesses.set("opencode", { ...opencode, cliModels: [], models: { "opencode/big-pickle": [] } });
    await setTestConfiguration(s.home, "accounts", { accounts: [{ id: "opencode", kind: "model", provider: "opencode", connector: "opencode", login: "subscription" }] });
    const app = await s.start(false, false);
    try {
      expect(await app.engine.accountOptions("opencode")).toEqual({ models: [], efforts: [] });
      expect(await app.engine.chatAccountOptions("opencode")).toEqual({ options: { models: [], efforts: [] }, complete: true });
      await s.harnesses.set("opencode", { ...opencode, cliModels: undefined, models: { "opencode/big-pickle": [] } });
      expect(await app.engine.accountOptions("opencode", null, true)).toEqual({ models: [], efforts: [] });
      expect(await app.engine.cachedAccountOptions("opencode")).toEqual({ models: [], efforts: [] });
    } finally {
      await app.close();
    }
  });

  it("keeps the last verified model list when a refresh fails", async () => {
    const s = await setup();
    await s.harnesses.set("opencode", opencode);
    await setTestConfiguration(s.home, "accounts", { accounts: [{ id: "opencode", kind: "model", provider: "opencode", connector: "opencode", login: "subscription" }] });
    const app = await s.start(false, false);
    try {
      const first = { models: ["openrouter/qwen/qwen3-max", "opencode/big-pickle", "openrouter/deepseek/deepseek-v4-flash"], efforts: ["low", "high"] };
      expect(await app.engine.accountOptions("opencode")).toEqual(first);
      await s.harnesses.set("opencode", { ...opencode, cliModels: undefined });
      expect(await app.engine.accountOptions("opencode", null, true)).toEqual(first);
      expect(await app.engine.cachedAccountOptions("opencode")).toEqual(first);
      expect(await app.engine.chatAccountOptions("opencode")).toEqual({ options: first, complete: true });
    } finally {
      await app.close();
    }
  });

  it("keeps a newer verified model list when an older read finishes later", async () => {
    const s = await setup();
    await s.harnesses.set("opencode", opencode);
    await setTestConfiguration(s.home, "accounts", { accounts: [{ id: "opencode", kind: "model", provider: "opencode", connector: "opencode", login: "subscription" }] });
    const app = await s.start(false, false);
    try {
      const engine = app.engine as unknown as { readAccountOptions(id: string): Promise<AccountOptions | null> };
      let resolveOld!: (value: AccountOptions | null) => void;
      let resolveNew!: (value: AccountOptions | null) => void;
      let calls: number = 0;
      const spy = vi.spyOn(engine, "readAccountOptions").mockImplementation(() => {
        calls++;
        return new Promise<AccountOptions | null>((resolve) => {
          if (calls === 1) resolveOld = resolve;
          else resolveNew = resolve;
        });
      });
      try {
        const older = app.engine.accountOptions("opencode");
        await vi.waitFor(() => expect(calls).toBe(1));
        const newer = app.engine.accountOptions("opencode", null, true);
        await vi.waitFor(() => expect(calls).toBe(2));
        resolveNew({ models: [], efforts: [] });
        expect(await newer).toEqual({ models: [], efforts: [] });
        resolveOld({ models: ["openrouter/old-model"], efforts: [] });
        expect(await older).toEqual({ models: [], efforts: [] });
        expect(await app.engine.cachedAccountOptions("opencode")).toEqual({ models: [], efforts: [] });
        expect((await app.engine.loginViews())[0]!.status).toEqual({ state: "no_models" });
      } finally {
        spy.mockRestore();
      }
    } finally {
      await app.close();
    }
  }, 20_000);

  it("forgets cached model lists when an account is disabled", async () => {
    const s = await setup();
    await s.harnesses.set("opencode", opencode);
    await setTestConfiguration(s.home, "accounts", { accounts: [{ id: "opencode", kind: "model", provider: "opencode", connector: "opencode", login: "subscription" }] });
    const app = await s.start(false, false);
    try {
      expect(await app.engine.accountOptions("opencode")).not.toBeNull();
      const accounts = (await s.records()).accounts;
      await setTestConfiguration(s.home, "accounts", { accounts: accounts.accounts.map((account) => account.id === "opencode" ? { ...account, enabled: false } : account) });
      await app.engine.reloadGlobal();
      expect(await app.engine.cachedAccountOptions("opencode")).toBeNull();
      expect(await app.engine.chatAccountOptions("opencode")).toEqual({ options: null, complete: false });
      expect(await app.engine.accountOptions("opencode")).toBeNull();
    } finally {
      await app.close();
    }
  }, 20_000);

  it("does not rerun the model command to read a chosen model's efforts", async () => {
    const s = await setup();
    const log = join(await tempDir(), "models.log");
    await s.harnesses.set("opencode", { ...opencode, modelsLog: log });
    await setTestConfiguration(s.home, "accounts", { accounts: [{ id: "opencode", kind: "model", provider: "opencode", connector: "opencode", login: "subscription" }] });
    const app = await s.start(false, false);
    const calls = async (): Promise<number> => (await readFile(log, "utf8").catch(() => "")).split("\n").filter(Boolean).length;
    await app.call("refreshAccountOptions", { params: { id: "opencode" } });
    const before: number = await calls();
    expect(before).toBeGreaterThan(0);
    expect(await app.call("accountOptions", { params: { id: "opencode" }, query: { model: "openrouter/qwen/qwen3-max" } })).toEqual({
      models: ["openrouter/qwen/qwen3-max", "opencode/big-pickle", "openrouter/deepseek/deepseek-v4-flash"],
      efforts: ["low", "medium", "high"],
    });
    expect(await calls()).toBe(before);
    await app.close();
  });

  it("emits an accounts update when a model read recovers from a failure", async () => {
    const s = await setup();
    await s.harnesses.set("opencode", { ...opencode, authListExit: 1 });
    await setTestConfiguration(s.home, "accounts", { accounts: [{ id: "opencode", kind: "model", provider: "opencode", connector: "opencode", login: "subscription" }] });
    const app = await s.start(false, false);
    try {
      const agents = (app.engine as unknown as { agents: AgentServices }).agents;
      const login = (await agents.logins())[0]!;
      agents.loginStates.set(login.id, { state: "logged_in", email: "dev@example.test" });
      const messages: LiveMessage[] = [];
      app.engine.on("live", (m: LiveMessage) => messages.push(m));
      expect(await app.engine.accountOptions("opencode")).toBeNull();
      expect((await app.engine.loginViews())[0]!.status).toEqual({ state: "not_ready", reason: "error" });

      await s.harnesses.set("opencode", opencode);
      messages.length = 0;
      expect(await app.engine.accountOptions("opencode")).not.toBeNull();
      expect(messages).toContainEqual({ type: "configuration.changed", kind: "accounts" });
      expect((await app.engine.loginViews())[0]!.status).toEqual({ state: "ready" });
    } finally {
      await app.close();
    }
  });

  it("reports Ready only after a verified model read and keeps the identity", async () => {
    const s = await setup();
    await s.harnesses.set("claude-code", claude);
    const app = await s.start();
    try {
      await until(async () => (await app.call("listLogins")).find((item) => item.connector === "claude-code")?.status.state === "ready", 10_000);
      expect((await app.call("listLogins")).find((item) => item.connector === "claude-code")).toMatchObject({
        state: "logged_in",
        status: { state: "ready" },
        email: "dev@example.test",
      });
      expect((await app.call("getSetup")).workingAccounts).toEqual(["claude-code"]);
    } finally {
      await app.close();
    }
  });

  it("reports No models for a verified empty provider-filtered list", async () => {
    const s = await setup();
    await s.harnesses.set("opencode", { ...opencode, cliModels: [], models: { "opencode/big-pickle": [] } });
    await setTestConfiguration(s.home, "accounts", { accounts: [{ id: "opencode", kind: "model", provider: "opencode", connector: "opencode", login: "subscription" }] });
    const app = await s.start();
    try {
      await until(async () => (await app.call("listLogins")).find((item) => item.connector === "opencode")?.status.state === "no_models", 10_000);
      expect((await app.call("listLogins")).find((item) => item.connector === "opencode")).toMatchObject({
        state: "logged_in",
        status: { state: "no_models" },
      });
      expect((await app.call("getSetup")).workingAccounts).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("updates the status when a recheck finds usable models", async () => {
    const s = await setup();
    await s.harnesses.set("opencode", { ...opencode, cliModels: [], models: { "opencode/big-pickle": [] } });
    await setTestConfiguration(s.home, "accounts", { accounts: [{ id: "opencode", kind: "model", provider: "opencode", connector: "opencode", login: "subscription" }] });
    const app = await s.start();
    try {
      const login = async () => (await app.call("listLogins")).find((item) => item.connector === "opencode")!;
      await until(async () => (await login()).status.state === "no_models", 10_000);
      expect(await login()).toMatchObject({ status: { state: "no_models" } });
      await s.harnesses.set("opencode", { ...opencode, cliModels: ["opencode/big-pickle"], models: { "opencode/big-pickle": [] } });
      expect(await app.call("recheckLogin", { params: { id: (await login())!.id } })).toMatchObject({
        state: "logged_in",
        status: { state: "ready" },
      });
      expect(await app.call("accountOptions", { params: { id: "opencode" }, query: {} })).toEqual({ models: ["opencode/big-pickle"], efforts: [] });
    } finally {
      await app.close();
    }
  });

  it("reports Not ready with an error when the provider read fails", async () => {
    const s = await setup();
    await s.harnesses.set("opencode", { ...opencode, authListExit: 1 });
    await setTestConfiguration(s.home, "accounts", { accounts: [{ id: "opencode", kind: "model", provider: "opencode", connector: "opencode", login: "subscription" }] });
    const app = await s.start();
    try {
      await until(async () => {
        const status = (await app.call("listLogins")).find((item) => item.connector === "opencode")?.status;
        return status?.state === "not_ready" && status.reason === "error";
      }, 10_000);
      expect((await app.call("listLogins")).find((item) => item.connector === "opencode")).toMatchObject({
        state: "logged_in",
        status: { state: "not_ready", reason: "error" },
      });
      expect((await app.call("getSetup")).workingAccounts).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("reports Not ready with a login when the harness is logged out", async () => {
    const s = await setup();
    await s.harnesses.set("claude-code", { ...claude, email: null });
    await setTestConfiguration(s.home, "accounts", { accounts: [{ id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" }] });
    const app = await s.start();
    try {
      await until(async () => (await app.call("listLogins")).find((item) => item.connector === "claude-code")?.state === "logged_out", 10_000);
      expect((await app.call("listLogins")).find((item) => item.connector === "claude-code")).toMatchObject({
        state: "logged_out",
        status: { state: "not_ready", reason: "logged_out" },
      });
    } finally {
      await app.close();
    }
  });

  it("reports Not checked before the first read and unknown or error from a failed check", async () => {
    const s = await setup();
    await s.harnesses.set("claude-code", claude);
    await setTestConfiguration(s.home, "accounts", { accounts: [{ id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" }] });
    const app = await s.start(false, false);
    try {
      const agents = (app.engine as unknown as { agents: AgentServices }).agents;
      const login = (await agents.logins())[0]!;
      expect((await app.engine.loginViews())[0]).toMatchObject({ state: "unchecked", status: { state: "not_ready", reason: "unchecked" } });
      agents.loginStates.set(login.id, { state: "unknown" });
      expect((await app.engine.loginViews())[0]!.status).toEqual({ state: "not_ready", reason: "unknown" });
      agents.loginStates.set(login.id, { state: "unknown", failure: "error" });
      expect((await app.engine.loginViews())[0]!.status).toEqual({ state: "not_ready", reason: "error" });
    } finally {
      await app.close();
    }
  });

  it("keeps the last verified status when a later login check fails", async () => {
    const s = await setup();
    await s.harnesses.set("opencode", opencode);
    await setTestConfiguration(s.home, "accounts", { accounts: [{ id: "opencode", kind: "model", provider: "opencode", connector: "opencode", login: "subscription" }] });
    const app = await s.start(false, false);
    try {
      expect(await app.engine.accountOptions("opencode")).not.toBeNull();
      const agents = (app.engine as unknown as { agents: AgentServices }).agents;
      const login = (await agents.logins())[0]!;
      agents.loginStates.set(login.id, { state: "unknown", failure: "error" });
      expect((await app.engine.loginViews())[0]!.status).toEqual({ state: "ready" });
    } finally {
      await app.close();
    }
  });

  it("offers the efforts of the chosen model, none for a model without efforts, read once until refresh", async () => {
    const s = await setup();
    const models = { "opencode/big-pickle": ["low", "high"], "openrouter/qwen/qwen3-max": ["low", "medium", "high"], "opencode/hy4-flash-free": [] };
    await s.harnesses.set("opencode", { ...opencode, cliModels: Object.keys(models), models });
    const app = await s.start();
    const options = (model: string) => app.call("accountOptions", { params: { id: "opencode" }, query: { model } });
    const listed: string[] = ["opencode/big-pickle", "openrouter/qwen/qwen3-max", "opencode/hy4-flash-free"];
    expect(await options("openrouter/qwen/qwen3-max")).toEqual({ models: listed, efforts: ["low", "medium", "high"] });
    expect(await options("opencode/hy4-flash-free")).toEqual({ models: listed, efforts: [] });
    expect(await options("opencode/big-pickle")).toEqual({ models: listed, efforts: ["low", "high"] });
    await s.harnesses.set("opencode", { ...opencode, cliModels: Object.keys(models), models: { ...models, "openrouter/qwen/qwen3-max": ["high"] } });
    expect(await options("openrouter/qwen/qwen3-max")).toEqual({ models: listed, efforts: ["low", "medium", "high"] });
    await app.call("refreshAccountOptions", { params: { id: "opencode" } });
    expect(await options("openrouter/qwen/qwen3-max")).toEqual({ models: listed, efforts: ["high"] });
    await app.close();
  });

});
