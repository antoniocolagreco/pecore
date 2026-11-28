import { PassThrough } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import type { ResolvedConnector } from "@pecore/agents";
import * as process from "../runners/process";
import type { Proc } from "../runners/process";
import * as fsAs from "../workdir/fs-as";
import type { AgentServices, LoginInfo } from "./agents";
import { LoginRunner } from "./login";

afterEach(() => vi.restoreAllMocks());

it("writes login config files as the OS user inside the login config directory", async () => {
  const home = "/home/pecore-agent";
  const configDir = "/home/app/.pecore/harness/pecore-agent/codex-main";
  const content = 'cli_auth_credentials_store = "file"\n';
  const connector = {
    name: "codex",
    title: "Codex",
    kind: "adapter",
    harness: { program: "codex", versionArgs: [], versionRange: ">=0" },
    command: [],
    env: {},
    configDirFiles: [{ path: "config.toml", content }],
    loginCommand: ["codex", "login"],
    loginCheck: { kind: "identity" },
    harnessPath: "/usr/bin/codex",
    nodePath: "/usr/bin/node",
    adaptersDir: "/adapters",
    adapters: {},
    platform: "linux",
  } as unknown as ResolvedConnector;
  const ensureProbeDir = vi.fn().mockResolvedValue(undefined);
  const agents = { resolve: vi.fn().mockResolvedValue(connector), ensureProbeDir } as unknown as AgentServices;
  vi.spyOn(process, "baseEnv").mockResolvedValue({ HOME: home });
  const writeFileAs = vi.spyOn(fsAs, "writeFileAs").mockResolvedValue();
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
  expect(writeFileAs).toHaveBeenCalledWith("pecore-agent", configDir, "config.toml", content);
  expect(ensureProbeDir.mock.invocationCallOrder[0]).toBeLessThan(writeFileAs.mock.invocationCallOrder[0]!);
});
