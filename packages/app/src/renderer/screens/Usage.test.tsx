import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { UsageAccount, UsageView } from "@pecore/schemas";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { Usage } from "./Usage";

const api = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => true, onLive: () => () => undefined }));

beforeEach(() => { api.call.mockReset(); });
afterEach(cleanup);

function calls(route: string): number {
  return api.call.mock.calls.filter(([name]) => name === route).length;
}

function account(overrides: Partial<UsageAccount> = {}): UsageAccount {
  return {
    id: "claude-code",
    provider: "Anthropic",
    email: "ada@example.test",
    enabled: true,
    connected: true,
    state: "logged_in",
    providers: [],
    supported: true,
    readAt: 1_700_000_000_000,
    stale: false,
    windows: [
      { kind: "five_hour", usedPercent: 38, resetsAt: null, resetText: "15:40" },
      { kind: "weekly", usedPercent: 61, resetsAt: null, resetText: "2 Dec, 08:00" },
    ],
    errorKind: null,
    ...overrides,
  };
}

function usage(accounts: UsageAccount[] = [account()], extra: UsageView["harnesses"] = []): UsageView {
  return { harnesses: [{ connector: "claude-code", title: "Claude Code", installed: true, accounts }, ...extra] };
}

function renderUsage() {
  const router = createMemoryRouter([{ path: "/usage", element: <Usage /> }], { initialEntries: ["/usage"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
}

it("shows cached usage first, then refreshes once", async () => {
  let current: UsageView = usage();
  let resolveRefresh!: (value: UsageView) => void;
  const refreshed = new Promise<UsageView>((resolve) => (resolveRefresh = resolve));
  api.call.mockImplementation(async (route: string) => {
    if (route === "getUsage") return current;
    if (route === "refreshUsage") return refreshed;
    throw new Error(`Unexpected route ${route}`);
  });
  renderUsage();
  expect(await screen.findByText("38% used")).toBeTruthy();
  const button = screen.getByRole("button", { name: /Refresh/ }) as HTMLButtonElement;
  expect(button.getAttribute("aria-busy")).toBeNull();
  expect(button.disabled).toBe(false);
  expect(calls("getUsage")).toBe(1);
  expect(calls("refreshUsage")).toBe(1);
  const updated: UsageView = usage([account({ windows: [
    { kind: "five_hour", usedPercent: 45, resetsAt: null, resetText: "16:00" },
    { kind: "weekly", usedPercent: 61, resetsAt: null, resetText: "2 Dec, 08:00" },
  ] })]);
  current = updated;
  resolveRefresh(updated);
  expect(await screen.findByText("45% used")).toBeTruthy();
  await waitFor(() => expect(calls("getUsage")).toBe(2));
  expect(calls("refreshUsage")).toBe(1);
});

it("refreshes from the button with the existing logins", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getUsage" || route === "refreshUsage") return usage();
    throw new Error(`Unexpected route ${route}`);
  });
  renderUsage();
  expect(screen.getByRole("heading", { name: "Usage" })).toBeTruthy();
  expect(await screen.findByText("Claude Code")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Claude Code" })).toBeNull();
  expect(screen.queryByText("Anthropic")).toBeNull();
  await waitFor(() => expect(calls("refreshUsage")).toBe(1));
  await waitFor(() => expect(calls("getUsage")).toBe(2));
  await userEvent.setup().click(screen.getByRole("button", { name: /Refresh/ }));
  await waitFor(() => expect(calls("refreshUsage")).toBe(2));
  await waitFor(() => expect(calls("getUsage")).toBe(3));
});

it("drops Refresh while a read is already running", async () => {
  const pending: ((value: UsageView) => void)[] = [];
  api.call.mockImplementation((route: string) => {
    if (route === "getUsage") return Promise.resolve(usage());
    if (route === "refreshUsage") return new Promise<UsageView>((resolve) => pending.push(resolve));
    return Promise.reject(new Error(`Unexpected route ${route}`));
  });
  renderUsage();
  await waitFor(() => expect(calls("refreshUsage")).toBe(1));
  await userEvent.setup().click(screen.getByRole("button", { name: /Refresh/ }));
  expect(calls("refreshUsage")).toBe(1);
  await act(async () => { pending[0]!(usage()); });
  await waitFor(() => expect(calls("getUsage")).toBe(2));
  await userEvent.setup().click(screen.getByRole("button", { name: /Refresh/ }));
  await waitFor(() => expect(calls("refreshUsage")).toBe(2));
  await act(async () => { pending[1]!(usage()); });
  await waitFor(() => expect(calls("getUsage")).toBe(3));
});

it("reads the logins again every five minutes while the page is open", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getUsage" || route === "refreshUsage") return usage();
    throw new Error(`Unexpected route ${route}`);
  });
  const timers: (() => void)[] = [];
  const original = window.setInterval;
  const interval = vi.spyOn(window, "setInterval").mockImplementation((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
    if (delay === 300_000 && typeof handler === "function") {
      timers.push(() => handler(...args));
      return 0;
    }
    return original(handler, delay, ...args);
  });
  renderUsage();
  await waitFor(() => expect(calls("refreshUsage")).toBe(1));
  await waitFor(() => expect(calls("getUsage")).toBe(2));
  expect(timers).toHaveLength(1);
  act(() => timers[0]!());
  await waitFor(() => expect(calls("refreshUsage")).toBe(2));
  await waitFor(() => expect(calls("getUsage")).toBe(3));
  interval.mockRestore();
});

it("keeps a failed account beside a healthy one", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getUsage" || route === "refreshUsage") return usage([
      account({ id: "broken", errorKind: "read_failed", stale: true }),
      account({ id: "healthy" }),
    ]);
    throw new Error(`Unexpected route ${route}`);
  });
  renderUsage();
  expect(await screen.findByText("Not updated")).toBeTruthy();
  expect(screen.getByText("Quota not updated")).toBeTruthy();
  expect(screen.getByText(/Quota read failed\. Showing the last read at/)).toBeTruthy();
  expect(screen.getAllByText("38% used").length).toBeGreaterThan(0);
});

it("shows a short unavailable note and no warning for a provider without quota", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getUsage" || route === "refreshUsage") return usage([
      account({
        supported: false,
        readAt: null,
        windows: [],
        errorKind: null,
      }),
    ]);
    throw new Error(`Unexpected route ${route}`);
  });
  renderUsage();
  expect(await screen.findByText("Quota unavailable. This harness does not report quota.")).toBeTruthy();
  expect(screen.queryByText("5-hour")).toBeNull();
  expect(screen.queryByText("Quota not updated")).toBeNull();
});

it("shows an installed harness without an account and the empty page", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getUsage" || route === "refreshUsage") {
      return { harnesses: [{ connector: "pi", title: "pi", installed: true, accounts: [] }] };
    }
    throw new Error(`Unexpected route ${route}`);
  });
  renderUsage();
  expect(await screen.findByText("Not connected")).toBeTruthy();
  expect(screen.getByText("pi")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Open AI tools" })).toBeTruthy();

  cleanup();
  api.call.mockImplementation(async (route: string) => {
    if (route === "getUsage" || route === "refreshUsage") return { harnesses: [] };
    throw new Error(`Unexpected route ${route}`);
  });
  renderUsage();
  expect(await screen.findByText("No harness installed")).toBeTruthy();
});

it("shows loading placeholders before usageView resolves", async () => {
  let resolve!: (value: UsageView) => void;
  api.call.mockReturnValue(new Promise<UsageView>((done) => (resolve = done)));
  renderUsage();
  const button = screen.getByRole("button", { name: /Refresh/ }) as HTMLButtonElement;
  expect(button.getAttribute("aria-busy")).toBeNull();
  expect(button.disabled).toBe(false);
  expect(screen.queryByText("Claude Code")).toBeNull();
  resolve(usage());
  expect(await screen.findByText("Claude Code")).toBeTruthy();
});
