import { mkdir, readFile, readdir, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import { Accounts } from "@pecore/schemas";
import { fakeHarnesses } from "../../test/fake-harness";
import { tempDir } from "../../test/tmp";
import { appUser } from "../runners/process";
import { offeredModels } from "@pecore/agents";
import { AgentServices, spawnFor } from "./agents";
import type { LoginInfo } from "./agents";

const saved = process.env.XDG_CONFIG_HOME;
const connectorsDir = fileURLToPath(new URL("../../../app/resources/connectors/", import.meta.url));

afterEach(() => {
  if (saved === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = saved;
});

function services(home: string, protectedMode: () => boolean = () => false): AgentServices {
  return new AgentServices({ connectorsDir, adaptersDir: "/adapters", adapters: {} }, home, () => Accounts.parse({ accounts: [] }), protectedMode);
}

it("offers only the models whose provider the login has connected", () => {
  const models: string[] = ["opencode/beam-free", "opencode-go/deepseek-v4.1-flash", "openai/gpt-6", "openrouter/qwen/qwen3-max"];
  expect(offeredModels(models, ["OpenCode Go", "OpenRouter"])).toEqual(["opencode-go/deepseek-v4.1-flash", "openrouter/qwen/qwen3-max"]);
  expect(offeredModels(models, ["opencode"])).toEqual(["opencode/beam-free"]);
  expect(offeredModels(models, [])).toEqual([]);
});

it("passes the app user's XDG config home to login commands", async () => {
  process.env.XDG_CONFIG_HOME = "/tmp/pecore-xdg-home";
  const proc = await spawnFor()({ argv: ["/bin/sh", "-c", 'printf %s "$XDG_CONFIG_HOME"'], env: {}, cwd: "/" });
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
  const login: LoginInfo = { id: `codex-main:${appUser}`, account: "codex-main", connector: "codex", configDir, defaultDir: false, home, state: { state: "unchecked" } };
  await agents.ensureProbeDir(login);
  expect(await readFile(config, "utf8")).toBe('cli_auth_credentials_store = "file"\nmodel = "o3"\n');
});

it("writes a changed config atomically and skips an unchanged file", async () => {
  const home: string = await tempDir();
  const configDir: string = join(home, "harness", appUser, "codex-main");
  const config: string = join(configDir, "config.toml");
  const agents: AgentServices = services(home);
  await agents.writeLoginFiles([{ path: config, content: 'cli_auth_credentials_store = "file"\n' }]);
  const first = await stat(config);
  await agents.writeLoginFiles([{ path: config, content: 'cli_auth_credentials_store = "file"\n' }]);
  expect((await stat(config)).ino).toBe(first.ino);
  await agents.writeLoginFiles([{ path: config, content: 'cli_auth_credentials_store = "file"\nmodel = "o3"\n' }]);
  const changed = await stat(config);
  expect(changed.ino).not.toBe(first.ino);
  expect(changed.mode & 0o777).toBe(0o600);
  expect(await readFile(config, "utf8")).toBe('cli_auth_credentials_store = "file"\nmodel = "o3"\n');
  expect(await readdir(configDir)).toEqual(["config.toml"]);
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
  const agents = new AgentServices({ connectorsDir: harnesses.connectorsDir, adaptersDir: "/adapters", adapters: {} }, home, () => Accounts.parse({ accounts: [] }), () => false);
  expect(await agents.loadConnectors()).toEqual([]);
  const login: LoginInfo = {
    id: `opencode:${appUser}`,
    account: "opencode",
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
  const agents = new AgentServices({ connectorsDir: harnesses.connectorsDir, adaptersDir: "/adapters", adapters: {} }, home, () => Accounts.parse({ accounts: [] }), () => false);
  expect(await agents.loadConnectors()).toEqual([]);
  const login: LoginInfo = {
    id: `opencode:${appUser}`,
    account: "opencode",
    connector: "opencode",
    configDir: join(home, "harness", appUser, "opencode"),
    defaultDir: true,
    home: join(root, "user"),
    state: { state: "unchecked" },
  };
  await mkdir(login.home, { recursive: true });
  expect(await agents.check(login, { providers: true })).toEqual({ state: "unknown", providers: ["opencode-go", "openrouter"] });
});

it("merges the base environment into the spawned child", async () => {
  const home: string = await tempDir();
  const savedHome: string | undefined = process.env.HOME;
  process.env.HOME = home;
  try {
    const proc = await spawnFor({ PECORE_TEST_ENV: "extra" })({ argv: ["/bin/sh", "-c", 'printf "%s|%s" "$HOME" "$PECORE_TEST_ENV"'], env: {}, cwd: "/" });
    let stdout = "";
    proc.stdout.on("data", (chunk: Buffer | string) => (stdout += chunk));
    proc.stdin.end();
    await proc.exited;
    expect(stdout).toBe(`${home}|extra`);
  } finally {
    if (savedHome === undefined) delete process.env.HOME;
    else process.env.HOME = savedHome;
  }
});

it("refuses a probe directory below a symlink", async () => {
  const home: string = await tempDir();
  const outside: string = await tempDir();
  const configDir: string = join(home, "harness", appUser, "claude-main");
  await mkdir(configDir, { recursive: true, mode: 0o700 });
  await symlink(outside, join(configDir, "probe"));
  const agents = services(home);
  const login: LoginInfo = { id: `claude-main:${appUser}`, account: "claude-main", connector: "claude-code", configDir, defaultDir: false, home, state: { state: "unchecked" } };
  await expect(agents.ensureProbeDir(login)).rejects.toThrow(/symlink/);
  expect(await readdir(outside)).toEqual([]);
});

it("refuses login files below a symlinked directory", async () => {
  const home: string = await tempDir();
  const outside: string = await tempDir();
  await mkdir(join(home, "harness"), { recursive: true, mode: 0o700 });
  await symlink(outside, join(home, "harness", appUser));
  const agents = services(home);
  await expect(agents.writeLoginFiles([{ path: join(home, "harness", appUser, "claude-main", "config.json"), content: "{}" }])).rejects.toThrow(/symlink/);
  expect(await readdir(outside)).toEqual([]);
});

it("keeps command-only login metadata in protected mode without starting an ACP session", async () => {
  const root: string = await tempDir();
  const acpLog: string = join(root, "acp.log");
  const harnesses = await fakeHarnesses(root);
  await harnesses.set("opencode", {
    version: "2.4.0",
    email: null,
    defaultModel: "opencode/big-pickle",
    cliModels: ["opencode/big-pickle"],
    models: { "opencode/big-pickle": [] },
    acpLog,
  });
  const home: string = join(root, "home");
  const agents = new AgentServices({ connectorsDir: harnesses.connectorsDir, adaptersDir: "/adapters", adapters: {} }, home, () => Accounts.parse({ accounts: [] }), () => true);
  expect(await agents.loadConnectors()).toEqual([]);
  const login: LoginInfo = { id: `opencode:${appUser}`, account: "opencode", connector: "opencode", configDir: join(home, "harness", appUser, "opencode"), defaultDir: true, home: join(root, "user"), state: { state: "unchecked" } };
  await mkdir(login.home, { recursive: true });
  expect(await agents.check(login)).toMatchObject({ state: "logged_in", email: "" });
  expect(await agents.options(login)).toMatchObject({ models: ["opencode/big-pickle"] });
  expect(await readFile(acpLog, "utf8").catch(() => "")).toBe("");
});

it("reports an unverified login in protected mode without starting an ACP session", async () => {
  const root: string = await tempDir();
  const acpLog: string = join(root, "acp.log");
  const harnesses = await fakeHarnesses(root);
  await harnesses.set("pi", { version: "1.5.2", email: null, defaultModel: "opencode-go/kimi-k3", models: { "opencode-go/kimi-k3": [] }, acpLog });
  const home: string = join(root, "home");
  const agents = new AgentServices({ connectorsDir: harnesses.connectorsDir, adaptersDir: "/adapters", adapters: {} }, home, () => Accounts.parse({ accounts: [] }), () => true);
  expect(await agents.loadConnectors()).toEqual([]);
  const login: LoginInfo = { id: `pi:${appUser}`, account: "pi", connector: "pi", configDir: join(home, "harness", appUser, "pi"), defaultDir: true, home: join(root, "user"), state: { state: "unchecked" } };
  await mkdir(login.home, { recursive: true });
  await expect(agents.check(login)).resolves.toEqual({ state: "unknown" });
  await expect(agents.options(login)).rejects.toThrow("Protected mode is on");
  expect(await readFile(acpLog, "utf8").catch(() => "")).toBe("");
});

it.each(["$PECORE_HARNESS_WATCH_DIR/.oauth_refresh.lock", "$PECORE_HARNESS_WATCH_HOME/.claude.json.tmp-test"])("waits for a refresh at %s before stopping", async (refreshFile: string) => {
  const home: string = await tempDir();
  const agents = services(home);
  expect(await agents.loadConnectors()).toEqual([]);
  const login: LoginInfo = { id: `claude-code:${appUser}`, account: "claude-code", connector: "claude-code", configDir: join(home, "harness", appUser, "claude-code"), defaultDir: true, home, state: { state: "unchecked" } };
  const script: string = `mkdir -p "$PECORE_HARNESS_WATCH_DIR"
: > "${refreshFile}"
sleep 1
rm -f "${refreshFile}"
sleep 30`;
  const proc = await agents.acpSpawn(login)({ argv: ["/bin/sh", "-c", script], env: { PATH: "/usr/bin:/bin" }, cwd: "/" });
  await new Promise((resolve) => setTimeout(resolve, 100));
  const started: number = Date.now();
  await proc.stop();
  expect(Date.now() - started).toBeGreaterThanOrEqual(1_200);
});
