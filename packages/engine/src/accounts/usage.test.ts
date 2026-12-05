import { expect, it, vi } from "vitest";
import type { Account, UsageAccount, UsageHarness, UsageView, UsageWindow } from "@pecore/schemas";
import { UsageService, usageHarnessesFrom, usageRefreshIntervalMs, usageStaleAfterMs } from "./usage";

function account(id: string, overrides: Partial<UsageAccount> = {}): UsageAccount {
  return {
    id,
    provider: id,
    email: null,
    enabled: true,
    connected: true,
    state: "logged_in",
    providers: [],
    supported: true,
    readAt: null,
    stale: false,
    windows: [],
    errorKind: null,
    ...overrides,
  };
}

function harnessFor(connector: string, ...accounts: UsageAccount[]): UsageHarness[] {
  return [{ connector, title: connector, installed: true, accounts }];
}

function harness(...accounts: UsageAccount[]): UsageHarness[] {
  return harnessFor("claude-code", ...accounts);
}

async function read(service: UsageService, harnesses: UsageHarness[]): Promise<UsageView> {
  await Promise.all(harnesses.map((entry) => service.refreshHarness(entry)));
  return service.view(harnesses);
}

const fiveHour: UsageWindow = {
  kind: "five_hour", usedPercent: 40, resetsAt: null, resetText: "15:40",
};

it("maps installed harnesses, logins and quota support into the usage view", () => {
  const harnesses = usageHarnessesFrom({
    builtIn: ["claude-code", "codex", "opencode", "pi"],
    installed: new Map([
      ["claude-code", { installed: true }],
      ["codex", { installed: true }],
      ["opencode", { installed: false }],
      ["pi", { installed: true }],
    ]),
    accounts: [
      { id: "claude", kind: "model", provider: "Anthropic", connector: "claude-code", login: "subscription", email: null, maxParallel: 1 },
      { id: "codex", kind: "model", provider: "OpenAI", connector: "codex", login: "subscription", email: null, maxParallel: 1, enabled: false },
      { id: "opencode", kind: "model", provider: "OpenCode", connector: "opencode", login: "subscription", email: null, maxParallel: 1 },
      { id: "pi", kind: "model", provider: "Pi", connector: "pi", login: "subscription", email: null, maxParallel: 1 },
      { id: "github", kind: "forge", forge: "github", host: "github.com", tool: "gh", user: "ada", author: { name: "Ada", email: "ada@example.test" } },
    ] satisfies Account[],
    logins: new Map([
      ["claude", { state: "logged_in", providers: ["Anthropic"] }],
      ["codex", { state: "logged_in" }],
      ["opencode", { state: "unknown" }],
    ]),
    connector: (name) => ({
      "claude-code": { title: "Claude Code", quotaCommand: "/usage" },
      codex: { title: "Codex", quotaCommand: "/status" },
      opencode: { title: "OpenCode", quotaCommand: null },
    })[name],
  });
  expect(harnesses.map((harness) => harness.connector)).toEqual(["claude-code", "codex", "pi"]);
  expect(harnesses[0]!.accounts[0]).toEqual({
    id: "claude", provider: "Anthropic", email: null, enabled: true, connected: true,
    state: "logged_in", providers: ["Anthropic"], supported: true, readAt: null, stale: false,
    windows: [], errorKind: null,
  });
  expect(harnesses[1]!.accounts[0]).toMatchObject({
    id: "codex", enabled: false, connected: false, state: "logged_in", supported: true,
  });
  expect(harnesses[2]!.accounts[0]).toMatchObject({
    id: "pi", enabled: true, connected: false, state: null, providers: [], supported: false,
  });
});

it("keeps an installed harness with no accounts", () => {
  expect(usageHarnessesFrom({
    builtIn: ["pi"],
    installed: new Map([["pi", { installed: true }]]),
    accounts: [],
    logins: new Map(),
    connector: () => undefined,
  })).toEqual([{ connector: "pi", title: "pi", installed: true, accounts: [] }]);
});

it("keeps the other accounts when one quota read fails", async () => {
  const service = new UsageService(async (entry) => {
    if (entry.id === "broken") throw new Error("unavailable");
    return [fiveHour];
  });
  const view = await read(service, harness(account("claude"), account("broken")));
  expect(view.harnesses[0]!.accounts[0]).toMatchObject({ id: "claude", errorKind: null, stale: false });
  expect(view.harnesses[0]!.accounts[0]!.windows).toEqual([fiveHour]);
  expect(view.harnesses[0]!.accounts[1]).toMatchObject({ id: "broken", errorKind: "read_failed", windows: [] });
  expect(view.harnesses[0]!.accounts[1]!.stale).toBe(false);
});

it("keeps and marks the last snapshot when a later read fails", async () => {
  let at = 1000;
  let fail = false;
  const service = new UsageService(async () => {
    if (fail) throw new Error("offline");
    return [fiveHour];
  }, () => at);
  await read(service, harness(account("claude")));
  at = 2000;
  fail = true;
  const view = await read(service, harness(account("claude")));
  expect(view.harnesses[0]!.accounts[0]).toMatchObject({
    readAt: 1000, stale: true, errorKind: "read_failed",
  });
  expect(view.harnesses[0]!.accounts[0]!.windows).toEqual([fiveHour]);
});

it("treats an empty quota output as not updated and preserves the last snapshot", async () => {
  let output: UsageWindow[] = [fiveHour];
  let at = 1000;
  const service = new UsageService(async () => output, () => at);
  await read(service, harness(account("claude")));
  output = [];
  at = 2000;
  const view = await read(service, harness(account("claude")));
  expect(view.harnesses[0]!.accounts[0]).toMatchObject({
    readAt: 1000, stale: true, errorKind: "not_reported", windows: [fiveHour],
  });
});

it("marks a snapshot stale after the reading age passes", async () => {
  let at = 1000;
  const service = new UsageService(async () => [fiveHour], () => at);
  await read(service, harness(account("claude")));
  at += usageStaleAfterMs + 1;
  const view = service.view(harness(account("claude")));
  expect(view.harnesses[0]!.accounts[0]!.stale).toBe(true);
});

it("does not read a harness that is already being read", async () => {
  let release!: (windows: UsageWindow[]) => void;
  const read = vi.fn(() => new Promise<UsageWindow[]>((resolve) => (release = resolve)));
  const service = new UsageService(read);
  const first = service.refreshHarness(harness(account("claude"))[0]!);
  const second = service.refreshHarness(harness(account("claude"))[0]!);
  expect(second).toBeNull();
  release([fiveHour]);
  await first;
  expect(read).toHaveBeenCalledTimes(1);
});

it("updates one harness while another read is still running", async () => {
  let releaseSlow!: (windows: UsageWindow[]) => void;
  const service = new UsageService((entry) => entry.id === "slow"
    ? new Promise<UsageWindow[]>((resolve) => (releaseSlow = resolve))
    : Promise.resolve([fiveHour]));
  const harnesses = [...harnessFor("claude-code", account("slow")), ...harnessFor("codex", account("fast"))];
  const slow = service.refreshHarness(harnesses[0]!);
  const fast = service.refreshHarness(harnesses[1]!);
  await fast;
  const view = service.view(harnesses);
  expect(view.harnesses[1]!.accounts[0]!.windows).toEqual([fiveHour]);
  expect(view.harnesses[0]!.accounts[0]!.readAt).toBeNull();
  releaseSlow([fiveHour]);
  await slow;
  expect(service.view(harnesses).harnesses[0]!.accounts[0]!.windows).toEqual([fiveHour]);
});

it("reads every harness from app start and again at the interval", async () => {
  vi.useFakeTimers();
  try {
    const read = vi.fn(async () => [fiveHour]);
    const changed = vi.fn();
    const service = new UsageService(read);
    service.start(async () => harness(account("claude")), changed, 1000);
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledWith("claude-code");
    await vi.advanceTimersByTimeAsync(1000);
    expect(read).toHaveBeenCalledTimes(2);
    await service.stop();
  } finally {
    vi.useRealTimers();
  }
});

it("keeps one hanging harness from delaying the others in the background", async () => {
  vi.useFakeTimers();
  try {
    let releaseSlow!: (windows: UsageWindow[]) => void;
    const read = vi.fn((entry: UsageAccount) => entry.id === "slow"
      ? new Promise<UsageWindow[]>((resolve) => (releaseSlow = resolve))
      : Promise.resolve([fiveHour]));
    const changed = vi.fn();
    const service = new UsageService(read);
    service.start(async () => [
      ...harnessFor("claude-code", account("slow")),
      ...harnessFor("codex", account("fast")),
    ], changed, usageRefreshIntervalMs);
    await vi.advanceTimersByTimeAsync(0);
    expect(changed).toHaveBeenCalledWith("codex");
    expect(changed).not.toHaveBeenCalledWith("claude-code");
    await vi.advanceTimersByTimeAsync(usageRefreshIntervalMs);
    expect(read.mock.calls.filter(([entry]) => entry.id === "slow")).toHaveLength(1);
    expect(read.mock.calls.filter(([entry]) => entry.id === "fast")).toHaveLength(2);
    releaseSlow([fiveHour]);
    await vi.advanceTimersByTimeAsync(0);
    expect(changed).toHaveBeenCalledWith("claude-code");
    await service.stop();
  } finally {
    vi.useRealTimers();
  }
});

it("waits for an in-flight read when stopped", async () => {
  let release!: (windows: UsageWindow[]) => void;
  const service = new UsageService(() => new Promise<UsageWindow[]>((resolve) => (release = resolve)));
  const run = service.refreshHarness(harness(account("claude"))[0]!);
  let stopped = false;
  const stopping = service.stop().then(() => { stopped = true; });
  await Promise.resolve();
  expect(stopped).toBe(false);
  release([fiveHour]);
  await stopping;
  await run;
  expect(stopped).toBe(true);
});

it("stops waiting for an in-flight read after the shutdown timeout", async () => {
  const service = new UsageService(() => new Promise<UsageWindow[]>(() => undefined));
  void service.refreshHarness(harness(account("claude"))[0]!);
  const started = Date.now();
  await service.stop(20);
  expect(Date.now() - started).toBeLessThan(1000);
});

it("does not read unsupported, disabled or disconnected accounts", async () => {
  const loader = vi.fn(async () => [fiveHour]);
  const service = new UsageService(loader);
  const view = await read(service, harness(
    account("unsupported", { supported: false }),
    account("disabled", { enabled: false }),
    account("disconnected", { connected: false, state: "logged_out" }),
  ));
  expect(loader).not.toHaveBeenCalled();
  expect(view.harnesses[0]!.accounts.every((entry) => entry.windows.length === 0 && entry.errorKind === null)).toBe(true);
});
