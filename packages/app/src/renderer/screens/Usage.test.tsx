import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LiveMessage, UsageAccount, UsageView } from "@pecore/schemas";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { Usage } from "./Usage";

const api = vi.hoisted(() => ({ call: vi.fn() }));
const live = vi.hoisted(() => ({ connected: true, listeners: new Set<(message: LiveMessage) => void>() }));

vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({
  useConnected: () => live.connected,
  onLive: (listener: (message: LiveMessage) => void) => {
    live.listeners.add(listener);
    return () => live.listeners.delete(listener);
  },
}));

beforeEach(() => {
  api.call.mockReset();
  live.connected = true;
  live.listeners.clear();
});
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

it("shows the stored snapshot without starting a read on opening", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getUsage") return usage();
    throw new Error(`Unexpected route ${route}`);
  });
  renderUsage();
  expect(await screen.findByText("38% used")).toBeTruthy();
  const button = screen.getByRole("button", { name: /Refresh/ }) as HTMLButtonElement;
  expect(button.getAttribute("aria-busy")).toBeNull();
  expect(button.disabled).toBe(false);
  expect(calls("getUsage")).toBe(1);
  expect(calls("refreshUsage")).toBe(0);
});

it("says the quota has not been read yet before the first background read ends", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getUsage") return usage([account({ readAt: null, windows: [] })]);
    throw new Error(`Unexpected route ${route}`);
  });
  renderUsage();
  expect(await screen.findByText("Quota has not been read yet.")).toBeTruthy();
});

it("disables Refresh only while the engine is disconnected", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getUsage") return usage();
    throw new Error(`Unexpected route ${route}`);
  });
  live.connected = false;
  renderUsage();
  const button = screen.getByRole("button", { name: /Refresh/ }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(button.getAttribute("aria-busy")).toBeNull();
});

it("starts the reads from Refresh and reloads the snapshot", async () => {
  let current: UsageView = usage();
  api.call.mockImplementation(async (route: string) => {
    if (route === "getUsage") return current;
    if (route === "refreshUsage") return current;
    throw new Error(`Unexpected route ${route}`);
  });
  renderUsage();
  expect(await screen.findByText("38% used")).toBeTruthy();
  expect(calls("getUsage")).toBe(1);
  current = usage([account({ windows: [
    { kind: "five_hour", usedPercent: 45, resetsAt: null, resetText: "16:00" },
    { kind: "weekly", usedPercent: 61, resetsAt: null, resetText: "2 Dec, 08:00" },
  ] })]);
  const button = screen.getByRole("button", { name: /Refresh/ }) as HTMLButtonElement;
  await userEvent.setup().click(button);
  await waitFor(() => expect(calls("refreshUsage")).toBe(1));
  expect(await screen.findByText("45% used")).toBeTruthy();
  expect(calls("getUsage")).toBe(2);
  expect(button.disabled).toBe(false);
  expect(button.getAttribute("aria-busy")).toBeNull();
});

it("keeps Refresh enabled and sends every press while a read is running", async () => {
  const pending: ((value: UsageView) => void)[] = [];
  api.call.mockImplementation((route: string) => {
    if (route === "getUsage") return Promise.resolve(usage());
    if (route === "refreshUsage") return new Promise<UsageView>((resolve) => pending.push(resolve));
    return Promise.reject(new Error(`Unexpected route ${route}`));
  });
  renderUsage();
  await screen.findByText("38% used");
  const button = screen.getByRole("button", { name: /Refresh/ }) as HTMLButtonElement;
  await userEvent.setup().click(button);
  await waitFor(() => expect(calls("refreshUsage")).toBe(1));
  expect(button.disabled).toBe(false);
  expect(button.getAttribute("aria-busy")).toBeNull();
  await userEvent.setup().click(button);
  await waitFor(() => expect(calls("refreshUsage")).toBe(2));
  expect(button.disabled).toBe(false);
  await act(async () => { pending[0]!(usage()); });
  await act(async () => { pending[1]!(usage()); });
  await waitFor(() => expect(calls("getUsage")).toBe(3));
});

it("reloads the snapshot when a harness finishes its read", async () => {
  let current: UsageView = usage();
  api.call.mockImplementation(async (route: string) => {
    if (route === "getUsage") return current;
    throw new Error(`Unexpected route ${route}`);
  });
  renderUsage();
  expect(await screen.findByText("38% used")).toBeTruthy();
  current = usage([account({ windows: [
    { kind: "five_hour", usedPercent: 45, resetsAt: null, resetText: "16:00" },
    { kind: "weekly", usedPercent: 61, resetsAt: null, resetText: "2 Dec, 08:00" },
  ] })]);
  act(() => {
    for (const listener of live.listeners) listener({ type: "usage.changed", connector: "claude-code" });
  });
  expect(await screen.findByText("45% used")).toBeTruthy();
  expect(calls("getUsage")).toBe(2);
});

it("keeps a failed account beside a healthy one", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getUsage") return usage([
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
    if (route === "getUsage") return usage([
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
    if (route === "getUsage") {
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
    if (route === "getUsage") return { harnesses: [] };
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
