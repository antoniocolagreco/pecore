import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ToastProvider } from "../ds/overlay";
import { Layout } from "./Layout";

const live = vi.hoisted(() => {
  let connected = false;
  const listeners = new Set<() => void>();
  return {
    get: (): boolean => connected,
    set(value: boolean): void {
      connected = value;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    reset(): void {
      connected = false;
      listeners.clear();
    },
  };
});

const api = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useConnected: () => useSyncExternalStore(live.subscribe, live.get),
    onLive: () => () => undefined,
  };
});
vi.mock("../screens/AssistantChat", () => ({ ChatPanel: () => null }));
vi.mock("./CommandPalette", () => ({ CommandPalette: () => null }));
vi.mock("./useHistoryShortcuts", () => ({ useHistoryShortcuts: () => undefined }));

let status: {
  homeFindings: { path: string; fix: string[] }[];
  globalPause: boolean;
  notifications: number;
  interrupted: number;
  version: string;
};

function renderLayout(path = "/"): void {
  const router = createMemoryRouter([{
    path: "/", element: <Layout />, children: [
      { index: true, element: null },
      { path: "nodes", element: null },
      { path: "workflows", element: null },
    ],
  }], { initialEntries: [path] });
  render(<ToastProvider><RouterProvider router={router} /></ToastProvider>);
}

beforeEach(() => {
  live.reset();
  status = { homeFindings: [], globalPause: false, notifications: 0, interrupted: 0, version: "test" };
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "getStatus") return status;
    throw new Error(`Unexpected route ${route}`);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("opens Usage from the main menu", () => {
  renderLayout();
  expect(screen.getByRole("link", { name: "Usage" }).getAttribute("href")).toBe("/usage");
});

it("shows connection toasts after the first connection, not on startup", async () => {
  renderLayout();
  act(() => live.set(true));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("getStatus"));
  expect(screen.queryByText("Connected to the engine")).toBeNull();

  act(() => live.set(false));
  expect(await screen.findByText("Disconnected from the engine")).toBeTruthy();

  act(() => live.set(true));
  expect(await screen.findByText("Connected to the engine")).toBeTruthy();
});

it("reports login files that other users can read as a toast", async () => {
  status.homeFindings = [{ path: "~/.pecore", fix: ["chmod 700 ~/.pecore"] }];
  renderLayout();
  expect(await screen.findByText("Login files can be read by other users")).toBeTruthy();
  expect(screen.getByText("~/.pecore: chmod 700 ~/.pecore")).toBeTruthy();
});

it("keeps the global pause out of the top of the app", async () => {
  status.globalPause = true;
  renderLayout();
  expect(await screen.findByRole("button", { name: "Play all" })).toBeTruthy();
  expect(screen.queryByText("Global pause is on")).toBeNull();
  expect(screen.queryByText("Running jobs hold and queued jobs do not start.")).toBeNull();
});

it("reports a failed global pause as a toast", async () => {
  live.set(true);
  api.call.mockImplementation(async (route: string) => {
    if (route === "getStatus") return status;
    if (route === "pauseAll") throw new Error("Engine unavailable");
    throw new Error(`Unexpected route ${route}`);
  });
  renderLayout();
  await userEvent.setup().click(await screen.findByRole("button", { name: "Pause all" }));
  expect(await screen.findByText("Could not change the global pause")).toBeTruthy();
  expect(screen.getByText("Engine unavailable")).toBeTruthy();
});

it("marks only the open catalog in the main menu", async () => {
  renderLayout("/nodes");
  const nodes = await screen.findByRole("link", { name: "Nodes" });
  expect(screen.queryByRole("link", { name: "Templates" })).toBeNull();
  expect(nodes.getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("link", { name: "Workflows" }).getAttribute("aria-current")).toBeNull();

  cleanup();
  renderLayout("/workflows");
  const workflows = await screen.findByRole("link", { name: "Workflows" });
  expect(workflows.getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("link", { name: "Nodes" }).getAttribute("aria-current")).toBeNull();
});
