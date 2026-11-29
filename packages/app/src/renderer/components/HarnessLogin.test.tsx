import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { LiveMessage, LoginView } from "@pecore/schemas";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Button } from "../ds/button";
import { HarnessLogin, useHarnessLogin } from "./HarnessLogin";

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

const emit = (message: LiveMessage): void => act(() => {
  for (const listener of [...api.listeners]) listener(message);
});

const loggedIn: LoginView = { id: "claude:local", account: "claude", osUser: "local", connector: "claude-code", loginCheck: "identity", defaultDir: false, state: "logged_in", email: "ada@example.test", plan: "Pro", running: false };

function Login() {
  const flow = useHarnessLogin(undefined, undefined, () => undefined);
  return <>
    <Button onClick={() => flow.begin("claude-code", "Claude Code")}>Log in</Button>
    <HarnessLogin flow={flow} state="logged_out" name="Claude Code" />
  </>;
}

beforeEach(() => {
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "loginProviders") return [];
    if (route === "startHarnessLogin") return { loginId: "claude:local" };
    if (route === "loginCode") return { ok: true };
    if (route === "stopLogin") return { ok: true };
    if (route === "recheckLogin") return loggedIn;
    throw new Error(`Unexpected route ${route}`);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("shows the browser step with the login page link and copies it", async () => {
  const user = userEvent.setup();
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: { writeText } });
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  render(<Login />);
  await user.click(screen.getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "claude-code" }, body: {} }));
  emit({ type: "login.progress", loginId: "claude:local", text: "Open the page", url: "https://claude.example.test/login", done: false, readsCode: false });
  expect(await screen.findByText("Sign in in your browser.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Open login page" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Copy login link" })).toBeTruthy();
  expect(screen.queryByText("Paste the code.")).toBeNull();
  expect(screen.queryByLabelText("Login code")).toBeNull();
  const details = screen.getByText("Details").closest("details")!;
  expect(details.open).toBe(false);
  expect(within(details).getByLabelText("Login progress").textContent).toBe("Open the page");
  open.mockClear();
  await user.click(screen.getByRole("button", { name: "Open login page" }));
  expect(open).toHaveBeenCalledWith("https://claude.example.test/login", "_blank", "noreferrer");
  fireEvent.click(screen.getByRole("button", { name: "Copy login link" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://claude.example.test/login"));
});

it("asks for the code only when the tool does and sends it", async () => {
  const user = userEvent.setup();
  render(<Login />);
  await user.click(screen.getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "claude-code" }, body: {} }));
  emit({ type: "login.progress", loginId: "claude:local", text: "Enter the code", url: null, done: false, readsCode: true });
  expect(await screen.findByText("Paste the code.")).toBeTruthy();
  const send = screen.getByRole("button", { name: "Send" });
  const form = send.closest("form")!;
  await user.type(within(form).getByLabelText("Login code"), "secret");
  await user.click(send);
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("loginCode", { params: { id: "claude:local" }, body: { code: "secret" } }));
});

it("checks the finished login and closes the panel with a success alert", async () => {
  const user = userEvent.setup();
  render(<Login />);
  await user.click(screen.getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "claude-code" }, body: {} }));
  emit({ type: "login.progress", loginId: "claude:local", text: "Login successful.", url: null, done: true, readsCode: false });
  expect(await screen.findByText("Claude Code is logged in.")).toBeTruthy();
  expect(api.call).toHaveBeenCalledWith("recheckLogin", { params: { id: "claude:local" } });
  expect(screen.queryByText("Sign in in your browser.")).toBeNull();
  expect(screen.queryByText("Details")).toBeNull();
});

it("shows a failed login in a danger alert and keeps the details collapsed", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "loginProviders") return [];
    if (route === "startHarnessLogin") return { loginId: "claude:local" };
    if (route === "recheckLogin") return { ...loggedIn, state: "logged_out", email: null, plan: null };
    throw new Error(`Unexpected route ${route}`);
  });
  const user = userEvent.setup();
  render(<Login />);
  await user.click(screen.getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "claude-code" }, body: {} }));
  emit({ type: "login.progress", loginId: "claude:local", text: "login ended (exit 1); state: logged_out", url: null, done: true, readsCode: false });
  expect(await screen.findByText("The login did not complete. Try again.")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("The login did not complete. Try again.");
  expect(screen.getByText("Details").closest("details")!.open).toBe(false);
});

it("asks for a model provider when a model-checked login has no models", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "loginProviders") return [];
    if (route === "startHarnessLogin") return { loginId: "claude:local" };
    if (route === "recheckLogin") return { ...loggedIn, loginCheck: "models", state: "unknown", email: null, plan: null, providers: ["opencode-go"] };
    throw new Error(`Unexpected route ${route}`);
  });
  const user = userEvent.setup();
  render(<Login />);
  await user.click(screen.getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "claude-code" }, body: {} }));
  emit({ type: "login.progress", loginId: "claude:local", text: "login ended (exit 0); state: unknown", url: null, done: true, readsCode: false });
  expect(await screen.findByText("No models yet. Set up a model provider in Claude Code, then press Check.")).toBeTruthy();
  expect(screen.queryByText("The login did not complete. Try again.")).toBeNull();
});

it("says a login could not be verified when an identity cannot be probed", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "loginProviders") return [];
    if (route === "startHarnessLogin") return { loginId: "claude:local" };
    if (route === "recheckLogin") return { ...loggedIn, state: "unknown", email: null, plan: null };
    throw new Error(`Unexpected route ${route}`);
  });
  const user = userEvent.setup();
  render(<Login />);
  await user.click(screen.getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "claude-code" }, body: {} }));
  emit({ type: "login.progress", loginId: "claude:local", text: "login ended (exit 0); state: unknown", url: null, done: true, readsCode: false });
  expect(await screen.findByText("The login could not be verified. Press Check or log in again.")).toBeTruthy();
  expect(screen.queryByText("The login did not complete. Try again.")).toBeNull();
});

it("shows a start error in a danger alert", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "loginProviders") return [];
    if (route === "startHarnessLogin") throw new Error("The login could not start.");
    throw new Error(`Unexpected route ${route}`);
  });
  const user = userEvent.setup();
  render(<Login />);
  await user.click(screen.getByRole("button", { name: "Log in" }));
  expect(await screen.findByText("The login could not start.")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("The login could not start.");
  expect(screen.queryByText("Checking the login…")).toBeNull();
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
});

it("cancels the login and closes the panel", async () => {
  const user = userEvent.setup();
  render(<Login />);
  await user.click(screen.getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "claude-code" }, body: {} }));
  emit({ type: "login.progress", loginId: "claude:local", text: "Open the page", url: "https://claude.example.test/login", done: false, readsCode: false });
  await screen.findByText("Sign in in your browser.");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("stopLogin", { params: { id: "claude:local" } }));
  expect(screen.queryByText("Sign in in your browser.")).toBeNull();
  expect(screen.queryByText("Details")).toBeNull();
});

it("ignores a cancelled attempt's completion after a retry starts", async () => {
  const user = userEvent.setup();
  render(<Login />);
  await user.click(screen.getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "claude-code" }, body: {} }));
  emit({ type: "login.progress", loginId: "claude:local", attempt: 1, text: "Open the page", url: "https://claude.example.test/one", done: false, readsCode: true });
  await screen.findByText("Sign in in your browser.");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("stopLogin", { params: { id: "claude:local" } }));
  await user.click(screen.getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call.mock.calls.filter(([route]) => route === "startHarnessLogin")).toHaveLength(2));
  emit({ type: "login.progress", loginId: "claude:local", attempt: 2, text: "Open the page again", url: "https://claude.example.test/two", done: false, readsCode: true });
  await screen.findByText("Sign in in your browser.");
  emit({ type: "login.progress", loginId: "claude:local", attempt: 1, text: "login ended (exit 0); state: logged_in", url: null, done: true, readsCode: true });
  expect(screen.getByText("Sign in in your browser.")).toBeTruthy();
  expect(screen.queryByText("Claude Code is logged in.")).toBeNull();
  expect(screen.queryByText("The login did not complete. Try again.")).toBeNull();
  expect(screen.queryByText("Checking the login…")).toBeNull();
});
