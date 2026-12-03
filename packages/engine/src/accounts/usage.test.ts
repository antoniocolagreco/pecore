import { expect, it, vi } from "vitest";
import type { Account, UsageAccount, UsageHarness, UsageWindow } from "@pecore/schemas";
import { UsageService, usageHarnessesFrom, usageStaleAfterMs } from "./usage";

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

function harness(...accounts: UsageAccount[]): UsageHarness[] {
  return [{ connector: "claude-code", title: "Claude Code", installed: true, accounts }];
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
  const view = await service.refresh(harness(account("claude"), account("broken")));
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
  await service.refresh(harness(account("claude")));
  at = 2000;
  fail = true;
  const view = await service.refresh(harness(account("claude")));
  expect(view.harnesses[0]!.accounts[0]).toMatchObject({
    readAt: 1000, stale: true, errorKind: "read_failed",
  });
  expect(view.harnesses[0]!.accounts[0]!.windows).toEqual([fiveHour]);
});

it("treats an empty quota output as not updated and preserves the last snapshot", async () => {
  let read: UsageWindow[] = [fiveHour];
  let at = 1000;
  const service = new UsageService(async () => read, () => at);
  await service.refresh(harness(account("claude")));
  read = [];
  at = 2000;
  const view = await service.refresh(harness(account("claude")));
  expect(view.harnesses[0]!.accounts[0]).toMatchObject({
    readAt: 1000, stale: true, errorKind: "not_reported", windows: [fiveHour],
  });
});

it("marks a snapshot stale after the reading age passes", async () => {
  let at = 1000;
  const service = new UsageService(async () => [fiveHour], () => at);
  await service.refresh(harness(account("claude")));
  at += usageStaleAfterMs + 1;
  const view = service.view(harness(account("claude")));
  expect(view.harnesses[0]!.accounts[0]!.stale).toBe(true);
});

it("deduplicates overlapping refreshes", async () => {
  let release!: (windows: UsageWindow[]) => void;
  const read = vi.fn(() => new Promise<UsageWindow[]>((resolve) => (release = resolve)));
  const service = new UsageService(read);
  const first = service.refresh(harness(account("claude")));
  const second = service.refresh(harness(account("claude")));
  expect(second).toBe(first);
  release([fiveHour]);
  await first;
  expect(read).toHaveBeenCalledTimes(1);
});

it("does not read unsupported, disabled or disconnected accounts", async () => {
  const read = vi.fn(async () => [fiveHour]);
  const service = new UsageService(read);
  const view = await service.refresh(harness(
    account("unsupported", { supported: false }),
    account("disabled", { enabled: false }),
    account("disconnected", { connected: false, state: "logged_out" }),
  ));
  expect(read).not.toHaveBeenCalled();
  expect(view.harnesses[0]!.accounts.every((entry) => entry.windows.length === 0 && entry.errorKind === null)).toBe(true);
});
