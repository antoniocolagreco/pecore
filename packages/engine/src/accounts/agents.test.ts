import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { connectedProviders } from "@pecore/agents";
import { Accounts, Settings } from "@pecore/schemas";
import { fakeHarnesses } from "../../test/fake-harness";
import { tempDir } from "../../test/tmp";
import * as acl from "../osuser/acl";
import { appUser } from "../runners/process";
import * as processModule from "../runners/process";
import * as fsAs from "../workdir/fs-as";
import { offeredModels } from "@pecore/agents";
import { AgentServices, protectedUser, spawnFor } from "./agents";
import type { LoginInfo } from "./agents";

const saved = process.env.XDG_CONFIG_HOME;
const connectorsDir = fileURLToPath(new URL("../../../app/resources/connectors/", import.meta.url));

afterEach(() => {
  vi.restoreAllMocks();
  if (saved === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = saved;
});

function services(home: string): AgentServices {
  return new AgentServices({ connectorsDir, adaptersDir: "/adapters", adapters: {} }, home, () => Settings.parse({}), () => Accounts.parse({ accounts: [] }));
}

it("offers only the models whose provider the login has connected", () => {
  const models: string[] = ["opencode/beam-free", "opencode-go/deepseek-v4.1-flash", "openai/gpt-6", "openrouter/qwen/qwen3-max"];
  expect(offeredModels(models, ["OpenCode Go", "OpenRouter"])).toEqual(["opencode-go/deepseek-v4.1-flash", "openrouter/qwen/qwen3-max"]);
  expect(offeredModels(models, ["opencode"])).toEqual(["opencode/beam-free"]);
  expect(offeredModels(models, [])).toEqual([]);
});

function protectedLogin(home: string): LoginInfo {
  const configDir: string = join(home, "harness", protectedUser, "codex-main");
  return { id: `codex-main:${protectedUser}`, account: "codex-main", osUser: protectedUser, connector: "codex", configDir, defaultDir: false, home: "/home/pecore-agent", state: { state: "unchecked" } };
}

it("passes the app user's XDG config home to login commands", async () => {
  process.env.XDG_CONFIG_HOME = "/tmp/pecore-xdg-home";
  const proc = await spawnFor(appUser)({ argv: ["/bin/sh", "-c", 'printf %s "$XDG_CONFIG_HOME"'], env: {}, cwd: "/" });
  let stdout = "";
  proc.stdout.on("data", (chunk: Buffer | string) => (stdout += chunk));
  proc.stdin.end();
  await proc.exited;
  expect(stdout).toBe("/tmp/pecore-xdg-home");
});

it("leaves the config of a normal managed login untouched", async () => {
  const home: string = await tempDir();
  const configDir: string = join(home, "harness", appUser, "codex-main");
  const config: string = join(configDir, "config.toml");
  await mkdir(join(configDir, "probe"), { recursive: true, mode: 0o700 });
  await writeFile(config, 'cli_auth_credentials_store = "file"\nmodel = "o3"\n');
  const agents: AgentServices = services(home);
  expect(await agents.loadConnectors()).toEqual([]);
  const login: LoginInfo = { id: `codex-main:${appUser}`, account: "codex-main", osUser: appUser, connector: "codex", configDir, defaultDir: false, home, state: { state: "unchecked" } };
  await agents.ensureProbeDir(login);
  expect(await readFile(config, "utf8")).toBe('cli_auth_credentials_store = "file"\nmodel = "o3"\n');
});

it("writes a changed config atomically and skips an unchanged file", async () => {
  const home: string = await tempDir();
  const configDir: string = join(home, "harness", appUser, "codex-main");
  const config: string = join(configDir, "config.toml");
  const agents: AgentServices = services(home);
  const login: LoginInfo = { id: `codex-main:${appUser}`, account: "codex-main", osUser: appUser, connector: "codex", configDir, defaultDir: false, home, state: { state: "unchecked" } };
  await agents.writeLoginFiles(login, [{ path: config, content: 'cli_auth_credentials_store = "file"\n' }]);
  const first = await stat(config);
  await agents.writeLoginFiles(login, [{ path: config, content: 'cli_auth_credentials_store = "file"\n' }]);
  expect((await stat(config)).ino).toBe(first.ino);
  await agents.writeLoginFiles(login, [{ path: config, content: 'cli_auth_credentials_store = "file"\nmodel = "o3"\n' }]);
  const changed = await stat(config);
  expect(changed.ino).not.toBe(first.ino);
  expect(changed.mode & 0o777).toBe(0o600);
  expect(await readFile(config, "utf8")).toBe('cli_auth_credentials_store = "file"\nmodel = "o3"\n');
  expect(await readdir(configDir)).toEqual(["config.toml"]);
});

it("writes the Codex config of an existing protected login as pecore-agent", async () => {
  vi.spyOn(acl, "privateDirectory").mockResolvedValue();
  vi.spyOn(fsAs, "mkdirAs").mockResolvedValue();
  vi.spyOn(fsAs, "readFileAs").mockRejectedValue(new fsAs.FsAsError("config.toml", "missing"));
  const writeFileAs = vi.spyOn(fsAs, "writeFileAs").mockResolvedValue();
  const home = "/home/app/.pecore";
  const agents: AgentServices = services(home);
  expect(await agents.loadConnectors()).toEqual([]);
  const login: LoginInfo = protectedLogin(home);
  await agents.ensureProbeDir(login);
  expect(writeFileAs).toHaveBeenCalledWith(protectedUser, login.configDir, "config.toml", 'cli_auth_credentials_store = "file"\nproject_root_markers = []\n', 0o600);
});

it("skips the protected config write when the file already has the content", async () => {
  vi.spyOn(acl, "privateDirectory").mockResolvedValue();
  vi.spyOn(fsAs, "mkdirAs").mockResolvedValue();
  vi.spyOn(fsAs, "readFileAs").mockResolvedValue('cli_auth_credentials_store = "file"\nproject_root_markers = []\n');
  const writeFileAs = vi.spyOn(fsAs, "writeFileAs").mockResolvedValue();
  const home = "/home/app/.pecore";
  const agents: AgentServices = services(home);
  expect(await agents.loadConnectors()).toEqual([]);
  await agents.ensureProbeDir(protectedLogin(home));
  expect(writeFileAs).not.toHaveBeenCalled();
});

async function opencodeAgents(authList: string, log: string): Promise<{ agents: AgentServices; login: LoginInfo }> {
  const root: string = await tempDir();
  const harnesses = await fakeHarnesses(root);
  await harnesses.set("opencode", {
    version: "2.4.0",
    email: null,
    defaultModel: "opencode/big-pickle",
    cliModels: ["opencode/big-pickle"],
    models: { "opencode/big-pickle": [] },
    authList,
    authListLog: log,
  });
  const home: string = join(root, "home");
  const agents = new AgentServices({ connectorsDir: harnesses.connectorsDir, adaptersDir: "/adapters", adapters: {} }, home, () => Settings.parse({}), () => Accounts.parse({ accounts: [] }));
  expect(await agents.loadConnectors()).toEqual([]);
  const login: LoginInfo = {
    id: `opencode:${appUser}`,
    account: "opencode",
    osUser: appUser,
    connector: "opencode",
    configDir: join(home, "harness", appUser, "opencode"),
    defaultDir: true,
    home: join(root, "user"),
    state: { state: "unchecked" },
  };
  await mkdir(login.home, { recursive: true });
  return { agents, login };
}

it("reads connected providers only when the login check asks for them", async () => {
  const root: string = await tempDir();
  const log: string = join(root, "providers.log");
  const { agents, login } = await opencodeAgents("opencode-go  OpenCode Go                 stored\n", log);
  expect(await agents.check(login)).toMatchObject({ state: "logged_in", email: "" });
  expect(await readFile(log, "utf8").catch(() => "")).toBe("");
  expect(await agents.check(login, { providers: true })).toMatchObject({ state: "logged_in", providers: ["opencode-go"] });
  expect(await readFile(log, "utf8")).toBe("auth\n");
  expect(await agents.check(login)).toMatchObject({ state: "logged_in", providers: ["opencode-go"] });
  expect(await readFile(log, "utf8")).toBe("auth\n");
});

it("keeps connected providers on a login that lists no models", async () => {
  const root: string = await tempDir();
  const harnesses = await fakeHarnesses(root);
  await harnesses.set("opencode", {
    version: "2.4.0",
    email: null,
    defaultModel: "opencode/big-pickle",
    models: { "opencode/big-pickle": [] },
    authList: "opencode-go  OpenCode Go                 stored\nopenrouter  API key                      stored\n",
  });
  const home: string = join(root, "home");
  const agents = new AgentServices({ connectorsDir: harnesses.connectorsDir, adaptersDir: "/adapters", adapters: {} }, home, () => Settings.parse({}), () => Accounts.parse({ accounts: [] }));
  expect(await agents.loadConnectors()).toEqual([]);
  const login: LoginInfo = {
    id: `opencode:${appUser}`,
    account: "opencode",
    osUser: appUser,
    connector: "opencode",
    configDir: join(home, "harness", appUser, "opencode"),
    defaultDir: true,
    home: join(root, "user"),
    state: { state: "unchecked" },
  };
  await mkdir(login.home, { recursive: true });
  expect(await agents.check(login, { providers: true })).toEqual({ state: "unknown", providers: ["opencode-go", "openrouter"] });
});

it("falls back to no providers when the login's environment cannot be read", async () => {
  vi.spyOn(processModule, "baseEnv").mockRejectedValue(new Error("no such user"));
  const root: string = await tempDir();
  const harnesses = await fakeHarnesses(root);
  const agents = new AgentServices({ connectorsDir: harnesses.connectorsDir, adaptersDir: "/adapters", adapters: {} }, join(root, "home"), () => Settings.parse({}), () => Accounts.parse({ accounts: [] }));
  expect(await agents.loadConnectors()).toEqual([]);
  const connector = await agents.resolve("opencode");
  const login: LoginInfo = {
    id: `opencode:${appUser}`,
    account: "opencode",
    osUser: appUser,
    connector: "opencode",
    configDir: join(root, "config"),
    defaultDir: true,
    home: root,
    state: { state: "unchecked" },
  };
  expect(await connectedProviders({ connector, login, spawn: spawnFor(appUser) })).toEqual([]);
});
