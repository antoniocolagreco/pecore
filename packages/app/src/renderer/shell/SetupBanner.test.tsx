import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { LiveMessage } from "@pecore/schemas";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { SetupBanner } from "./SetupBanner";

const api = vi.hoisted(() => ({ call: vi.fn(), listeners: new Set<(message: LiveMessage) => void>() }));

vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", async () => {
  const { useEffect } = await import("react");
  return {
    useConnected: () => true,
    onLive(listener: (message: LiveMessage) => void): () => void {
      api.listeners.add(listener);
      return () => { api.listeners.delete(listener); };
    },
    useLive(listener: (message: LiveMessage) => void): void {
      useEffect(() => {
        api.listeners.add(listener);
        return () => { api.listeners.delete(listener); };
      }, [listener]);
    },
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const emit = (message: LiveMessage): void => act(() => {
  for (const listener of [...api.listeners]) listener(message);
});

it("opens the login page once and never a URL that is not https", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSetup") return { workingAccounts: [], harnesses: [{ connector: "claude-code", installed: true, version: "2.0.0", loggedIn: false, loginCheck: "identity" }] };
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts" };
    if (route === "startHarnessLogin") return { loginId: "claude-code:local" };
    if (route === "loginProviders") return [];
    throw new Error(`Unexpected route ${route}`);
  });
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  render(<MemoryRouter><SetupBanner /></MemoryRouter>);
  const login = await screen.findByRole("button", { name: "Log in to Claude Code" });
  expect(login.querySelector('[data-ai-logo="claude"]')).toBeTruthy();
  await userEvent.setup().click(login);
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "claude-code" }, body: {} }));

  emit({ type: "login.progress", loginId: "claude-code:local", text: "Open the page", url: "http://claude.example.test/login", done: false, readsCode: true });
  expect(open).not.toHaveBeenCalled();

  emit({ type: "login.progress", loginId: "claude-code:local", text: "Open the page", url: "https://claude.example.test/login?state=two", done: false, readsCode: true });
  await waitFor(() => expect(open).toHaveBeenCalledWith("https://claude.example.test/login?state=two", "_blank", "noreferrer"));
  emit({ type: "login.progress", loginId: "claude-code:local", text: "Waiting for the code", url: "https://claude.example.test/login?state=two", done: false, readsCode: true });
  expect(open).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("link", { name: "Open login URL" })).toBeTruthy();
});

it("keeps progress that arrives before the start response", async () => {
  let resolveStart!: (value: { loginId: string }) => void;
  api.call.mockImplementation((route: string) => {
    if (route === "getSetup") return Promise.resolve({ workingAccounts: [], harnesses: [{ connector: "claude-code", installed: true, version: "2.0.0", loggedIn: false, loginCheck: "identity" }] });
    if (route === "getAccounts") return Promise.resolve({ value: { accounts: [] }, sha256: "accounts" });
    if (route === "loginProviders") return Promise.resolve([]);
    if (route === "startHarnessLogin") return new Promise((resolve) => { resolveStart = resolve; });
    return Promise.reject(new Error(`Unexpected route ${route}`));
  });
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  const user = userEvent.setup();
  render(<MemoryRouter><SetupBanner /></MemoryRouter>);
  await user.click(await screen.findByRole("button", { name: "Log in to Claude Code" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "claude-code" }, body: {} }));
  emit({ type: "login.progress", loginId: "claude-code:early", text: "Open the early page", url: "https://claude.example.test/early", done: false, readsCode: true });
  act(() => resolveStart({ loginId: "claude-code:early" }));
  expect(await screen.findByRole("link", { name: "Open login URL" })).toBeTruthy();
  await waitFor(() => expect(open).toHaveBeenCalledWith("https://claude.example.test/early", "_blank", "noreferrer"));
  expect(screen.getAllByRole("status").at(-1)!.textContent).toBe("Open the early page");
});

it("keeps a login that finishes before the start response", async () => {
  let resolveStart!: (value: { loginId: string }) => void;
  api.call.mockImplementation((route: string) => {
    if (route === "getSetup") return Promise.resolve({ workingAccounts: [], harnesses: [{ connector: "claude-code", installed: true, version: "2.0.0", loggedIn: false, loginCheck: "identity" }] });
    if (route === "getAccounts") return Promise.resolve({ value: { accounts: [] }, sha256: "accounts" });
    if (route === "loginProviders") return Promise.resolve([]);
    if (route === "startHarnessLogin") return new Promise((resolve) => { resolveStart = resolve; });
    return Promise.reject(new Error(`Unexpected route ${route}`));
  });
  const user = userEvent.setup();
  render(<MemoryRouter><SetupBanner /></MemoryRouter>);
  await user.click(await screen.findByRole("button", { name: "Log in to Claude Code" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "claude-code" }, body: {} }));
  emit({ type: "login.progress", loginId: "claude-code:early-done", text: "login ended (exit 0); state: logged_in", url: null, done: true, readsCode: true });
  act(() => resolveStart({ loginId: "claude-code:early-done" }));
  await waitFor(() => expect(screen.getAllByRole("status").at(-1)!.textContent).toBe("login ended (exit 0); state: logged_in"));
  expect(screen.queryByLabelText("Login code")).toBeNull();
});

it("starts a new attempt when an older entry for the connector is done", async () => {
  let resolveStart!: (value: { loginId: string }) => void;
  api.call.mockImplementation((route: string) => {
    if (route === "getSetup") return Promise.resolve({ workingAccounts: [], harnesses: [{ connector: "pi", installed: true, version: "1.5.2", loggedIn: false, loginCheck: "models" }] });
    if (route === "getAccounts") return Promise.resolve({ value: { accounts: [] }, sha256: "accounts" });
    if (route === "loginProviders") return Promise.resolve([]);
    if (route === "startHarnessLogin") return new Promise((resolve) => { resolveStart = resolve; });
    return Promise.reject(new Error(`Unexpected route ${route}`));
  });
  const user = userEvent.setup();
  render(<MemoryRouter><SetupBanner /></MemoryRouter>);
  const pi: HTMLButtonElement = await screen.findByRole("button", { name: "Log in to Pi" });

  emit({ type: "login.progress", loginId: "pi:local", text: "old attempt finished", url: null, done: true, readsCode: true });
  await user.click(pi);
  await waitFor(() => expect(resolveStart).toBeDefined());
  act(() => resolveStart({ loginId: "pi:local" }));
  await waitFor(() => expect(pi.disabled).toBe(true));
  expect(screen.getAllByRole("status").at(-1)!.textContent).toBe("Starting login…");
});

it("sends the login code and keeps the output after a failed login", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSetup") return { workingAccounts: [], harnesses: [{ connector: "pi", installed: true, version: "1.5.2", loggedIn: false, loginCheck: "models" }] };
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts" };
    if (route === "startHarnessLogin") return { loginId: "pi:local" };
    if (route === "loginProviders") return [];
    if (route === "loginCode") return { ok: true };
    throw new Error(`Unexpected route ${route}`);
  });
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  const user = userEvent.setup();
  render(<MemoryRouter><SetupBanner /></MemoryRouter>);
  await user.click(await screen.findByRole("button", { name: "Log in to Pi" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "pi" }, body: {} }));
  emit({ type: "login.progress", loginId: "pi:local", text: "Open the page", url: "https://pi.example.test/login", done: false, readsCode: true });
  await user.type(await screen.findByLabelText("Login code"), "secret");
  await user.click(screen.getByRole("button", { name: "Send code" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("loginCode", { params: { id: "pi:local" }, body: { code: "secret" } }));
  emit({ type: "login.progress", loginId: "pi:local", text: "login ended (exit 1); state: logged_out", url: null, done: true, readsCode: true });
  await waitFor(() => expect(screen.getAllByRole("status").at(-1)!.textContent).toBe("login ended (exit 1); state: logged_out"));
  expect(screen.queryByLabelText("Login code")).toBeNull();
  expect(open).toHaveBeenCalledTimes(1);
});

it("hides the login code field when the connector does not read a code", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSetup") return { workingAccounts: [], harnesses: [{ connector: "codex", installed: true, version: "0.1.0", loggedIn: false, loginCheck: "identity" }] };
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts" };
    if (route === "startHarnessLogin") return { loginId: "codex:local" };
    if (route === "loginProviders") return [];
    throw new Error(`Unexpected route ${route}`);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><SetupBanner /></MemoryRouter>);
  await user.click(await screen.findByRole("button", { name: "Log in to Codex" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "codex" }, body: {} }));
  emit({ type: "login.progress", loginId: "codex:local", text: "Starting login", url: null, done: false, readsCode: false });
  expect(screen.queryByLabelText("Login code")).toBeNull();
  expect(screen.queryByRole("button", { name: "Send code" })).toBeNull();
});

it("asks to enable a disabled harness and disappears when it is enabled", async () => {
  let setup = { workingAccounts: [] as string[], harnesses: [{ connector: "claude-code", installed: true, version: "2.0.0", loggedIn: false, loginCheck: "identity" }] };
  let accounts = { accounts: [{ id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription", enabled: false }] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSetup") return setup;
    if (route === "getAccounts") return { value: accounts, sha256: JSON.stringify(accounts) };
    throw new Error(`Unexpected route ${route}`);
  });
  render(<MemoryRouter><SetupBanner /></MemoryRouter>);
  const enable: HTMLElement = await screen.findByRole("link", { name: "Enable Claude Code in Accounts" });
  expect(enable.getAttribute("href")).toBe("/settings?section=accounts");
  expect(screen.queryByRole("button", { name: "Log in to Claude Code" })).toBeNull();

  setup = { workingAccounts: ["claude-code"], harnesses: [{ connector: "claude-code", installed: true, version: "2.0.0", loggedIn: true, loginCheck: "identity" }] };
  accounts = { accounts: [{ id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription", enabled: true }] };
  emit({ type: "configuration.changed", kind: "accounts" });
  await waitFor(() => expect(screen.queryByLabelText("Harness setup")).toBeNull());
});

it("asks which provider to log in to when the tool needs one", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSetup") return { workingAccounts: [], harnesses: [{ connector: "pi", installed: true, version: "1.5.2", loggedIn: false, loginCheck: "models" }] };
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts" };
    if (route === "loginProviders") return ["openai-codex", "anthropic"];
    if (route === "startHarnessLogin") return { loginId: "pi:local" };
    throw new Error(`Unexpected route ${route}`);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><SetupBanner /></MemoryRouter>);
  const login = await screen.findByRole("button", { name: "Log in to Pi" });
  expect(login.querySelector('[data-ai-logo="pi"]')).toBeTruthy();
  await user.click(login);
  await user.click(await screen.findByRole("combobox", { name: "Pi provider" }));
  await user.click(await screen.findByRole("option", { name: "openai-codex" }));
  expect(api.call).not.toHaveBeenCalledWith("startHarnessLogin", expect.anything());
  await user.click(screen.getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "pi" }, body: { provider: "openai-codex" } }));
  expect(screen.queryByRole("combobox", { name: "Pi provider" })).toBeNull();
});
