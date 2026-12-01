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
    attempt: 1,
    text: "https://auth.openai.com/codex/device",
    url: "https://auth.openai.com/codex/device",
    done: false,
    readsCode: false,
  }));
});

it("ends a typed login code with the connector's key, a line feed by default", async () => {
  const connector = {
    name: "opencode",
    title: "OpenCode",
    kind: "native",
    harness: { program: "opencode", versionArgs: [], versionRange: ">=0" },
    command: [],
    env: {},
    loginCommand: ["opencode", "auth", "login", "{provider}"],
    loginReadsCode: true,
    loginCheck: { kind: "identity" },
    harnessPath: "/usr/bin/opencode",
    nodePath: "/usr/bin/node",
    adaptersDir: "/adapters",
    adapters: {},
    platform: "linux",
  } as unknown as ResolvedConnector;
  const typed = async (codeEnd?: string): Promise<string> => {
    const agents = { resolve: vi.fn().mockResolvedValue(codeEnd ? { ...connector, loginCodeEnd: codeEnd } : connector), ensureProbeDir: vi.fn().mockResolvedValue(undefined), writeLoginFiles: vi.fn().mockResolvedValue(undefined) } as unknown as AgentServices;
    const stdin = new PassThrough();
    let written = "";
    stdin.on("data", (chunk: Buffer) => (written += chunk.toString()));
    const proc: Proc = {
      stdin,
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      pgid: 1,
      user: "local",
      exited: new Promise<never>(() => undefined),
      stop: vi.fn().mockResolvedValue(undefined),
    };
    vi.spyOn(process, "baseEnv").mockResolvedValue({ HOME: "/home/app" });
    vi.spyOn(process, "spawnAs").mockResolvedValue(proc);
    const login: LoginInfo = { id: "opencode:local", account: "opencode", osUser: "local", connector: "opencode", configDir: "/home/app/.pecore/harness/local/opencode", defaultDir: true, home: "/home/app", state: { state: "unchecked" } };
    const runner = new LoginRunner(() => undefined);
    await runner.harness(agents, login, async () => "logged_in", "opencode-go");
    runner.sendCode(login.id, "key");
    await new Promise((resolve) => setImmediate(resolve));
    return written;
  };
  expect(await typed("\r")).toBe("key\r");
  expect(await typed()).toBe("key\n");
});

it("stops the login process", async () => {
  const connector = {
    name: "codex",
    title: "Codex",
    kind: "adapter",
    harness: { program: "codex", versionArgs: [], versionRange: ">=0" },
    command: [],
    env: {},
    loginCommand: ["codex", "login"],
    loginCheck: { kind: "identity" },
    harnessPath: "/usr/bin/codex",
    nodePath: "/usr/bin/node",
    adaptersDir: "/adapters",
    adapters: {},
    platform: "linux",
  } as unknown as ResolvedConnector;
  const agents = { resolve: vi.fn().mockResolvedValue(connector), ensureProbeDir: vi.fn().mockResolvedValue(undefined), writeLoginFiles: vi.fn().mockResolvedValue(undefined) } as unknown as AgentServices;
  const proc: Proc = {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    pgid: 1,
    user: "local",
    exited: new Promise<never>(() => undefined),
    stop: vi.fn().mockResolvedValue(undefined),
  };
  vi.spyOn(process, "baseEnv").mockResolvedValue({ HOME: "/home/app" });
  vi.spyOn(process, "spawnAs").mockResolvedValue(proc);
  const login: LoginInfo = { id: "codex:local", account: "codex", osUser: "local", connector: "codex", configDir: "/home/app/.pecore/harness/local/codex", defaultDir: true, home: "/home/app", state: { state: "unchecked" } };
  const runner = new LoginRunner(() => undefined);
  await runner.harness(agents, login, async () => "logged_in");
  expect(runner.isActive(login.id)).toBe(true);
  await runner.stop(login.id);
  expect(proc.stop).toHaveBeenCalledOnce();
  expect(runner.isActive(login.id)).toBe(false);
  await runner.stop(login.id);
});

it("ignores a stopped attempt's completion after the next attempt starts", async () => {
  const connector = {
    name: "codex",
    title: "Codex",
    kind: "adapter",
    harness: { program: "codex", versionArgs: [], versionRange: ">=0" },
    command: [],
    env: {},
    loginCommand: ["codex", "login"],
    loginCheck: { kind: "identity" },
    harnessPath: "/usr/bin/codex",
    nodePath: "/usr/bin/node",
    adaptersDir: "/adapters",
    adapters: {},
    platform: "linux",
  } as unknown as ResolvedConnector;
  const agents = { resolve: vi.fn().mockResolvedValue(connector), ensureProbeDir: vi.fn().mockResolvedValue(undefined), writeLoginFiles: vi.fn().mockResolvedValue(undefined) } as unknown as AgentServices;
  const exit = (): { promise: Promise<{ code: number | null; signal: string | null }>; resolve(value: { code: number | null; signal: string | null }): void } => {
    let resolve!: (value: { code: number | null; signal: string | null }) => void;
    const promise = new Promise<{ code: number | null; signal: string | null }>((done) => { resolve = done; });
    return { promise, resolve };
  };
  const firstExit = exit();
  const secondExit = exit();
  const firstOut = new PassThrough();
  const secondOut = new PassThrough();
  const first: Proc = { stdin: new PassThrough(), stdout: firstOut, stderr: new PassThrough(), pgid: 1, user: "local", exited: firstExit.promise, stop: vi.fn().mockResolvedValue(undefined) };
  const second: Proc = { stdin: new PassThrough(), stdout: secondOut, stderr: new PassThrough(), pgid: 2, user: "local", exited: secondExit.promise, stop: vi.fn().mockResolvedValue(undefined) };
  vi.spyOn(process, "baseEnv").mockResolvedValue({ HOME: "/home/app" });
  vi.spyOn(process, "spawnAs").mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  const login: LoginInfo = { id: "codex:local", account: "codex", osUser: "local", connector: "codex", configDir: "/home/app/.pecore/harness/local/codex", defaultDir: true, home: "/home/app", state: { state: "unchecked" } };
  const progress: LoginProgress[] = [];
  const finished = vi.fn(async () => "logged_in");
  const runner = new LoginRunner((p) => progress.push(p));
  await runner.harness(agents, login, finished);
  firstOut.write("first\n");
  await vi.waitFor(() => expect(progress.some((p) => p.text === "first")).toBe(true));
  const firstAttempt: number = progress.find((p) => p.text === "first")!.attempt;
  await runner.stop(login.id);
  await runner.harness(agents, login, finished);
  secondOut.write("second\n");
  await vi.waitFor(() => expect(progress.some((p) => p.text === "second")).toBe(true));
  const secondAttempt: number = progress.find((p) => p.text === "second")!.attempt;
  expect(secondAttempt).toBeGreaterThan(firstAttempt);
  firstExit.resolve({ code: 0, signal: null });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(finished).not.toHaveBeenCalled();
  expect(progress.some((p) => p.attempt === firstAttempt && p.done)).toBe(false);
  secondExit.resolve({ code: 0, signal: null });
  await vi.waitFor(() => expect(progress.some((p) => p.attempt === secondAttempt && p.done)).toBe(true));
  expect(finished).toHaveBeenCalledOnce();
});

it("does not complete a login stopped while its account check runs", async () => {
  const connector = {
    name: "codex",
    title: "Codex",
    kind: "adapter",
    harness: { program: "codex", versionArgs: [], versionRange: ">=0" },
    command: [],
    env: {},
    loginCommand: ["codex", "login"],
    loginCheck: { kind: "identity" },
    harnessPath: "/usr/bin/codex",
    nodePath: "/usr/bin/node",
    adaptersDir: "/adapters",
    adapters: {},
    platform: "linux",
  } as unknown as ResolvedConnector;
  const agents = { resolve: vi.fn().mockResolvedValue(connector), ensureProbeDir: vi.fn().mockResolvedValue(undefined), writeLoginFiles: vi.fn().mockResolvedValue(undefined) } as unknown as AgentServices;
  let exit!: (value: { code: number | null; signal: string | null }) => void;
  const exited = new Promise<{ code: number | null; signal: string | null }>((resolve) => { exit = resolve; });
  const proc: Proc = { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), pgid: 1, user: "local", exited, stop: vi.fn().mockResolvedValue(undefined) };
  vi.spyOn(process, "baseEnv").mockResolvedValue({ HOME: "/home/app" });
  vi.spyOn(process, "spawnAs").mockResolvedValue(proc);
  const login: LoginInfo = { id: "codex:local", account: "codex", osUser: "local", connector: "codex", configDir: "/home/app/.pecore/harness/local/codex", defaultDir: true, home: "/home/app", state: { state: "unchecked" } };
  const progress: LoginProgress[] = [];
  let finish!: (state: string) => void;
  const checking = new Promise<string>((resolve) => { finish = resolve; });
  const done = vi.fn(() => checking);
  const runner = new LoginRunner((p) => progress.push(p));
  await runner.harness(agents, login, done);
  exit({ code: 0, signal: null });
  await vi.waitFor(() => expect(done).toHaveBeenCalledOnce());
  await runner.stop(login.id);
  finish("logged_in");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(progress.some((p) => p.done)).toBe(false);
});
