import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import type { ResolvedConnector } from "@pecore/agents";
import * as process from "../runners/process";
import type { Proc } from "../runners/process";
import type { AgentServices, LoginInfo } from "./agents";
import { LoginRunner } from "./login";
import type { LoginProgress } from "./login";

afterEach(() => vi.restoreAllMocks());

it("writes login config files as the OS user inside the login config directory", async () => {
  const home = "/home/pecore-agent";
  const configDir = "/home/app/.pecore/harness/pecore-agent/codex-main";
  const content = 'cli_auth_credentials_store = "file"\n';
  const protectedContent = `${content}project_root_markers = []\n`;
  const connector = {
    name: "codex",
    title: "Codex",
    kind: "adapter",
    harness: { program: "codex", versionArgs: [], versionRange: ">=0" },
    command: [],
    env: {},
    configDirFiles: [{ path: "config.toml", content, protectedContent }],
    loginCommand: ["codex", "login"],
    loginCheck: { kind: "identity" },
    harnessPath: "/usr/bin/codex",
    nodePath: "/usr/bin/node",
    adaptersDir: "/adapters",
    adapters: {},
    platform: "linux",
  } as unknown as ResolvedConnector;
  const ensureProbeDir = vi.fn().mockResolvedValue(undefined);
  const writeLoginFiles = vi.fn().mockResolvedValue(undefined);
  const agents = { resolve: vi.fn().mockResolvedValue(connector), ensureProbeDir, writeLoginFiles } as unknown as AgentServices;
  vi.spyOn(process, "baseEnv").mockResolvedValue({ HOME: home });
  const proc: Proc = {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    pgid: 1,
    user: "pecore-agent",
    exited: new Promise<never>(() => undefined),
    stop: vi.fn().mockResolvedValue(undefined),
  };
  vi.spyOn(process, "spawnAs").mockResolvedValue(proc);
  const login: LoginInfo = { id: "codex-main:pecore-agent", account: "codex-main", osUser: "pecore-agent", connector: "codex", configDir, defaultDir: false, home, state: { state: "unchecked" } };
  await new LoginRunner(() => undefined).harness(agents, login, async () => "logged_in");
  expect(ensureProbeDir).toHaveBeenCalledWith(login);
  expect(writeLoginFiles).toHaveBeenCalledWith(login, [{ path: join(configDir, "config.toml"), content: protectedContent }]);
  expect(ensureProbeDir.mock.invocationCallOrder[0]).toBeLessThan(writeLoginFiles.mock.invocationCallOrder[0]!);
});

it("strips ANSI escapes from login lines and the login URL", async () => {
  const home = "/home/app";
  const connector = {
    name: "codex",
    title: "Codex",
    kind: "adapter",
    harness: { program: "codex", versionArgs: [], versionRange: ">=0" },
    command: [],
    env: {},
    loginCommand: ["codex", "login", "--device-auth"],
    loginUrlPattern: "https://\\S+",
    loginReadsCode: false,
    loginCheck: { kind: "identity" },
    harnessPath: "/usr/bin/codex",
    nodePath: "/usr/bin/node",
    adaptersDir: "/adapters",
    adapters: {},
    platform: "linux",
  } as unknown as ResolvedConnector;
  const agents = { resolve: vi.fn().mockResolvedValue(connector), ensureProbeDir: vi.fn().mockResolvedValue(undefined), writeLoginFiles: vi.fn().mockResolvedValue(undefined) } as unknown as AgentServices;
  const stdout = new PassThrough();
  const proc: Proc = {
    stdin: new PassThrough(),
    stdout,
    stderr: new PassThrough(),
    pgid: 1,
    user: "local",
    exited: new Promise<never>(() => undefined),
    stop: vi.fn().mockResolvedValue(undefined),
  };
  vi.spyOn(process, "baseEnv").mockResolvedValue({ HOME: home });
  vi.spyOn(process, "spawnAs").mockResolvedValue(proc);
  const login: LoginInfo = { id: "codex:local", account: "codex", osUser: "local", connector: "codex", configDir: "/home/app/.pecore/harness/local/codex", defaultDir: true, home, state: { state: "unchecked" } };
  const progress: LoginProgress[] = [];
  await new LoginRunner((p) => progress.push(p)).harness(agents, login, async () => "logged_in");
  stdout.write("\x1b[94mhttps://auth.openai.com/codex/device\x1b[0m\n");
  await vi.waitFor(() => expect(progress).toContainEqual({
    loginId: login.id,
    text: "https://auth.openai.com/codex/device",
    url: "https://auth.openai.com/codex/device",
    done: false,
    readsCode: false,
  }));
});
