import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { Accounts, Settings } from "@pecore/schemas";
import { tempDir } from "../../test/tmp";
import * as acl from "../osuser/acl";
import { appUser } from "../runners/process";
import * as fsAs from "../workdir/fs-as";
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
