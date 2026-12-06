import { useState } from "react";
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Accounts, appName, Settings as SettingsSchema } from "@pecore/schemas";
import type { LiveMessage, LoginView, RouteInput, RouteResult, Settings as SettingsValue } from "@pecore/schemas";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pageWidth, pageStyles as ui } from "../ds/page";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { ToastProvider, ToastViewport } from "../ds/overlay";
import cardCss from "../ds/feedback.module.css";
import dataCss from "../ds/data.module.css";
import textCss from "../ds/text.module.css";
import { SidebarSlot } from "../shell/sidebar";
import { Settings } from "./Settings";

const api = vi.hoisted(() => ({ call: vi.fn(), listeners: new Set<(message: LiveMessage) => void>() }));

function harnessStatus(state: LoginView["state"]): LoginView["status"] {
  if (state === "logged_in") return { state: "ready" };
  if (state === "logged_out") return { state: "not_ready", reason: "logged_out" };
  if (state === "unchecked") return { state: "not_ready", reason: "unchecked" };
  return { state: "not_ready", reason: "unknown" };
}

function SettingsTestProviders({ children }: { children: ReactNode }) {
  return <ToastProvider><ViewHistoryProvider>{children}</ViewHistoryProvider><ToastViewport /></ToastProvider>;
}

function SidebarHost({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return <div ref={setSlot}><SidebarSlot.Provider value={slot}>{children}</SidebarSlot.Provider></div>;
}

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

it("shows the logged-in Jira account in Trackers and refreshes it with the group Check", async () => {
  const fallback = api.call.getMockImplementation()!;
  let site: string = "first.atlassian.net";
  api.call.mockImplementation(async (route: string) => route === "getActiveJira" ? {
    site, account: { id: "jira-login", kind: "service", service: "Jira", tool: "acli", user: "alice@example.test" },
  } : fallback(route));
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const trackers: HTMLElement = (await screen.findByRole("heading", { name: "Trackers" })).closest("section")!;
  await screen.findByText("alice@example.test");
  expect(screen.queryByRole("heading", { name: "Atlassian" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Jira" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Linear" })).toBeNull();
  expect(screen.queryByText(/Atlassian MCP server|Atlassian CLI/)).toBeNull();
  site = "second.atlassian.net";
  await userEvent.setup().click(within(trackers).getByRole("button", { name: "Check" }));
  await screen.findByText("second.atlassian.net");
});

it("shows a healthy dot, no status badge, the CodeCommit region and account details in the app font", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "claude", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
    { id: "aws-work", kind: "forge", forge: "codecommit", tool: "aws", host: "git-codecommit.eu-south-1.amazonaws.com", user: "ada", awsProfile: "work", author: { name: "", email: "" } },
    { id: "gh-ada", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "ada", author: { name: "", email: "" } },
  ] });
  const logins: LoginView[] = [
    { id: "claude:local", account: "claude", connector: "claude-code", loginCheck: "identity", defaultDir: true, state: "logged_in", status: { state: "ready" }, email: "ada@example.test", plan: "Pro", running: false },
  ];
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getAccountStates") return { "aws-work": "logged_in", "gh-ada": "logged_in" };
    if (route === "listLogins") return logins;
    if (route === "recheckLogin") return logins[0];
    if (route === "recheckAccount") return { state: "logged_in" };
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  const forge: HTMLElement = (await screen.findByRole("heading", { name: "Git hosting" })).closest("section")!;
  const trackers: HTMLElement = (await screen.findByRole("heading", { name: "Trackers" })).closest("section")!;
  expect(new Set([aiTools, forge, trackers]).size).toBe(3);

  const claude: HTMLElement = within(aiTools).getByText("Claude Code").closest("li")!;
  expect(within(claude).getByRole("img", { name: "Ready" })).toBeTruthy();
  expect(within(claude).queryByText("Ready")).toBeNull();
  expect(within(claude).queryByText(/Runs as/)).toBeNull();
  expect(within(claude).getByText("ada@example.test").className).not.toContain(textCss.mono);
  expect(within(claude).getByText("Pro").className).not.toContain(textCss.mono);

  const aws: HTMLElement = within(forge).getByText("AWS CodeCommit").closest("li")!;
  expect(within(aws).getByText("eu-south-1")).toBeTruthy();
  expect(within(aws).getByText("eu-south-1").className).not.toContain(textCss.mono);
  expect(within(aws).getByText("ada").className).not.toContain(textCss.mono);
  expect(within(aws).queryByText(/git-codecommit/)).toBeNull();

  const github: HTMLElement = within(forge).getByText("GitHub").closest("li")!;
  expect(within(github).getByText("github.com").className).not.toContain(textCss.mono);
});

it("tells a logged-out Bitbucket account where to store its credentials", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "git-bitbucket-org", kind: "forge", forge: "bitbucket", tool: "git", host: "bitbucket.org", user: "ada", author: { name: "", email: "" } },
  ] });
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getAccountStates") return { "git-bitbucket-org": "logged_out" };
    if (route === "recheckAccount") return { state: "logged_out" };
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const forge: HTMLElement = (await screen.findByRole("heading", { name: "Git hosting" })).closest("section")!;
  await userEvent.setup().click(within(forge).getByRole("button", { name: "Show unavailable" }));
  const row: HTMLElement = (await within(forge).findByText(/Bitbucket/)).closest("li")!;
  expect(within(row).getByText(/Add an app password or API token/)).toBeTruthy();
});

it("shows the connected providers in the OpenCode and Pi rows", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "opencode", kind: "model", provider: "opencode", connector: "opencode", login: "subscription" },
    { id: "pi", kind: "model", provider: "pi", connector: "pi", login: "subscription" },
  ] });
  const logins: LoginView[] = [
    { id: "opencode:local", account: "opencode", connector: "opencode", loginCheck: "models", defaultDir: true, state: "logged_in", status: { state: "no_models" }, email: null, plan: null, providers: ["opencode-go", "openrouter"], running: false },
    { id: "pi:local", account: "pi", connector: "pi", loginCheck: "models", defaultDir: true, state: "logged_in", status: { state: "ready" }, email: null, plan: null, providers: ["openai-codex"], running: false },
  ];
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "listLogins") return logins;
    if (route === "recheckLogin") return logins[0];
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  const opencode: HTMLElement = (await within(aiTools).findByText("OpenCode")).closest("li")!;
  expect(within(opencode).getByText("opencode-go, openrouter")).toBeTruthy();
  expect(within(opencode).getByText("No models")).toBeTruthy();
  expect(within(opencode).getByRole("button", { name: "No models available" }).matches(":disabled")).toBe(true);
  expect(within(opencode).queryByRole("button", { name: "Log in" })).toBeNull();
  const pi: HTMLElement = within(aiTools).getByText("Pi").closest("li")!;
  expect(within(pi).getByText("openai-codex")).toBeTruthy();
  expect(within(pi).getByRole("img", { name: "Ready" })).toBeTruthy();
});

it("shows No models when a model login has no connected provider", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "opencode", kind: "model", provider: "opencode", connector: "opencode", login: "subscription" },
  ] });
  const logins: LoginView[] = [
    { id: "opencode:local", account: "opencode", connector: "opencode", loginCheck: "models", defaultDir: false, state: "logged_in", status: { state: "no_models" }, email: null, plan: null, providers: [], running: false },
  ];
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "listLogins") return logins;
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  const opencode: HTMLElement = (await within(aiTools).findByText("OpenCode")).closest("li")!;
  expect(within(opencode).getByText("No models")).toBeTruthy();
  expect(within(opencode).queryByRole("img", { name: "Ready" })).toBeNull();
  expect(within(opencode).getByRole("button", { name: "No models available" }).matches(":disabled")).toBe(true);
  expect(within(opencode).queryByRole("button", { name: "Log in" })).toBeNull();
});

it.each([
  { state: "unknown" as const, status: { state: "not_ready", reason: "error" } as LoginView["status"], action: "Retry" },
  { state: "unknown" as const, status: { state: "not_ready", reason: "unknown" } as LoginView["status"], action: "Check again" },
  { state: "unchecked" as const, status: { state: "not_ready", reason: "unchecked" } as LoginView["status"], action: "Check again" },
])("shows $action for a Not ready harness", async ({ state, status, action }) => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "pi", kind: "model", provider: "pi", connector: "pi", login: "subscription" },
  ] });
  const login: LoginView = { id: "pi:local", account: "pi", connector: "pi", loginCheck: "models", defaultDir: true, state, status, email: null, plan: null, running: false };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "listLogins") return [login];
    if (route === "recheckLogin") return login;
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  const row: HTMLElement = (await within(aiTools).findByText("Pi")).closest("li")!;
  expect(within(row).getByText("Not ready")).toBeTruthy();
  await user.click(within(row).getByRole("button", { name: action }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("recheckLogin", { params: { id: "pi:local" } }));
});

it("draws AI tools, Git hosting and Trackers as sections with a description and a card with a footer", async () => {
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const panels = [
    { name: "AI tools", description: "The accounts that run agents and chats.", first: "Show unavailable" },
    { name: "Git hosting", description: "The accounts used to push branches and open pull requests.", first: "Show unavailable" },
    { name: "Trackers", description: "The accounts used to read and update tickets.", first: "Show unavailable" },
  ];
  for (const { name, description, first } of panels) {
    const section: HTMLElement = (await screen.findByRole("heading", { name })).closest("section")!;
    expect(within(section).getByText(description)).toBeTruthy();
    const panel: HTMLElement = section.querySelector(`.${cardCss.card}`)!;
    expect(panel.querySelector(`.${cardCss.cardHeader}`)).toBeNull();
    expect(panel.firstElementChild!.className).toContain(cardCss.cardBody);
    const footer: HTMLElement = panel.lastElementChild as HTMLElement;
    expect(footer.tagName).toBe("FOOTER");
    const buttons: string[] = within(footer).getAllByRole("button").map((button) => button.textContent ?? "");
    expect(buttons).toEqual([first, "Check"]);
  }
});

it("puts the state next to the name and the switch last in every row", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "gh-ada", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "ada", author: { name: "", email: "" } },
    { id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "Atlassian account", site: "team.atlassian.net" },
  ] });
  api.call.mockImplementation(async (route: string, input?: RouteInput<"recheckAccount">) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getAccountStates") return { "gh-ada": "logged_in", atlassian: "logged_out" };
    if (route === "getActiveJira") return null;
    if (route === "recheckAccount") return { state: input?.params?.id === "atlassian" ? "logged_out" : "logged_in" };
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const forge: HTMLElement = (await screen.findByRole("heading", { name: "Git hosting" })).closest("section")!;
  const trackers: HTMLElement = (await screen.findByRole("heading", { name: "Trackers" })).closest("section")!;
  const github: HTMLElement = (await within(forge).findByText("GitHub")).closest("li")!;
  const jira: HTMLElement = (await within(trackers).findByText("Jira")).closest("li")!;
  const githubName: HTMLElement = within(github).getByText("GitHub");
  const githubDot: HTMLElement = await within(github).findByRole("img", { name: "Logged in" });
  expect(githubDot.parentElement).toBe(githubName.parentElement);
  const jiraName: HTMLElement = within(jira).getByText("Jira");
  const jiraState: HTMLElement = await within(jira).findByText("Logged out");
  expect(jiraState.previousElementSibling).toBe(jiraName);

  for (const row of [github, jira]) {
    const actions: HTMLElement = row.firstElementChild!.lastElementChild as HTMLElement;
    const toggle: HTMLElement = within(row).getByRole("switch");
    expect(actions.lastElementChild!.contains(toggle)).toBe(true);
  }
});

it("shows one Jira row with its site when the CLI login and the Jira account match", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [{
    id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "Atlassian account", site: "first.atlassian.net",
  }] });
  api.call.mockImplementation(async (route: string) => {
    if (route === "getActiveJira") return {
      site: "first.atlassian.net", account: { id: "jira-login", kind: "service", service: "Jira", tool: "acli", user: "alice@example.test" },
    };
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "recheckAccount") return { state: "logged_in" };
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const trackers = (await screen.findByRole("heading", { name: "Trackers" })).closest("section")!;
  await screen.findByText("first.atlassian.net");
  expect(within(trackers).getAllByText("Jira")).toHaveLength(1);
  expect(within(trackers).queryByText("Atlassian account")).toBeNull();
  expect(within(trackers).queryByText("alice@example.test")).toBeNull();
});

it("lists Git hosting and MCP tracker accounts once, with the state badge before the MCP badge", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "gh-ada", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "ada", author: { name: "", email: "" } },
    { id: "glab-lin", kind: "forge", forge: "gitlab", tool: "glab", host: "gitlab.com", user: "lin", author: { name: "", email: "" } },
    { id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "Atlassian account", site: "team.atlassian.net" },
    { id: "linear", kind: "service", service: "Linear", tool: "linear", user: "alice@example.test @ workspace" },
  ] });
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getAccountStates") return { "gh-ada": "logged_in", "glab-lin": "logged_in", atlassian: "logged_in", linear: "logged_in" };
    if (route === "getActiveJira") return null;
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const trackers = (await screen.findByRole("heading", { name: "Trackers" })).closest("section")!;
  await within(trackers).findByText("GitHub");
  expect(api.call).not.toHaveBeenCalledWith("discoverAccounts");
  expect(within(trackers).getByText("GitLab")).toBeTruthy();
  expect(within(trackers).getByText("ada")).toBeTruthy();
  expect(within(trackers).getByText("lin")).toBeTruthy();
  expect(within(trackers).getByText("github.com")).toBeTruthy();
  expect(within(trackers).getByText("gitlab.com")).toBeTruthy();
  expect(within(trackers).getAllByText("From Git hosting")).toHaveLength(2);
  expect(within(trackers).queryByRole("button", { name: "Add account" })).toBeNull();
  const jira: HTMLElement = within(trackers).getByText("Jira").closest("li")!;
  await waitFor(() => expect(within(jira).getByRole("img", { name: "Logged in" })).toBeTruthy());
  const mcp: HTMLElement = within(jira).getByText("MCP");
  const state: HTMLElement = within(jira).getByRole("img", { name: "Logged in" });
  expect(state.nextElementSibling).toBe(mcp);
  expect(state.parentElement!.lastElementChild).toBe(mcp);
  expect(within(jira).queryByText("Logged in")).toBeNull();
  expect(within(within(trackers).getByText("Linear").closest("li")!).getByText("MCP")).toBeTruthy();
  expect(within(jira).getByText("team.atlassian.net")).toBeTruthy();
  expect(jira.querySelector('[data-ai-logo="jira"]')).toBeTruthy();
  expect(within(trackers).getByText("Linear").closest("li")!.querySelector('[data-ai-logo="linear"]')).toBeTruthy();
  expect(within(trackers).getByText("GitHub").closest("li")!.querySelector('[data-ai-logo="github"]')).toBeTruthy();
  expect(within(trackers).getByText("GitLab").closest("li")!.querySelector('[data-ai-logo="gitlab"]')).toBeTruthy();
});

it("persists Show unavailable in Git hosting across visits", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "gh-ada", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "ada", author: { name: "", email: "" } },
  ] });
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getAccountStates") return { "gh-ada": "logged_out" };
    return fallback(route);
  });
  const user = userEvent.setup();
  const router = createMemoryRouter([
    { path: "/settings", element: <Settings /> },
    { path: "/elsewhere", element: <p>Elsewhere</p> },
  ], { initialEntries: ["/settings?section=accounts"] });
  render(<RouterProvider router={router} />, { wrapper: SettingsTestProviders });
  const forge = (await screen.findByRole("heading", { name: "Git hosting" })).closest("section")!;
  expect(within(forge).queryByText("GitHub")).toBeNull();
  await user.click(within(forge).getByRole("button", { name: "Show unavailable" }));
  expect(await within(forge).findByText("ada")).toBeTruthy();

  await act(() => router.navigate("/elsewhere"));
  await act(() => router.navigate(-1));
  const restored = (await screen.findByRole("heading", { name: "Git hosting" })).closest("section")!;
  expect(within(restored).getByRole("button", { name: "Hide unavailable" }).getAttribute("aria-pressed")).toBe("true");
  expect(within(restored).getByText("ada")).toBeTruthy();
});

it("persists Show unavailable in Trackers across visits", async () => {  const user = userEvent.setup();
  const router = createMemoryRouter([
    { path: "/settings", element: <Settings /> },
    { path: "/elsewhere", element: <p>Elsewhere</p> },
  ], { initialEntries: ["/settings?section=accounts"] });
  render(<RouterProvider router={router} />, { wrapper: SettingsTestProviders });
  const trackers = (await screen.findByRole("heading", { name: "Trackers" })).closest("section")!;
  await user.click(within(trackers).getByRole("button", { name: "Show unavailable" }));
  expect(await within(trackers).findByText("Log in with Jira or connect Atlassian MCP.")).toBeTruthy();
  expect(within(trackers).getByText("Log in with Linear to search and read issues.")).toBeTruthy();
  expect(within(trackers).getByText("Log in with Jira or connect Atlassian MCP.").closest("li")!.querySelector('[data-ai-logo="jira"]')).toBeTruthy();
  expect(within(trackers).getByText("Log in to GitHub from a project that uses it.")).toBeTruthy();
  expect(within(trackers).getByText("Log in to GitLab from a project that uses it.")).toBeTruthy();

  await act(() => router.navigate("/elsewhere"));
  await act(() => router.navigate(-1));
  const restored = (await screen.findByRole("heading", { name: "Trackers" })).closest("section")!;
  expect(within(restored).getByRole("button", { name: "Hide unavailable" }).getAttribute("aria-pressed")).toBe("true");
  expect(within(restored).getByText("Log in with Jira or connect Atlassian MCP.")).toBeTruthy();
});

it("replaces a pending provider row with the verified MCP account", async () => {
  const fallback = api.call.getMockImplementation()!;
  let accounts: Accounts = Accounts.parse({ accounts: [] });
  let states: RouteResult<"getAccountStates"> = {};
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: String(accounts.accounts.length + 1) };
    if (route === "getAccountStates") return states;
    if (route === "getActiveJira") return null;
    if (route === "startTrackerLogin") return { loginId: "tool:atlassian" };
    if (route === "recheckAccount") return { state: "logged_in" };
    if (route === "discoverAccounts") return { ok: true };
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const trackers = (await screen.findByRole("heading", { name: "Trackers" })).closest("section")!;
  await user.click(within(trackers).getByRole("button", { name: "Show unavailable" }));
  const row: HTMLElement = (await within(trackers).findByText("Jira")).closest("li")!;
  await user.click(within(row).getByRole("button", { name: "Log in" }));
  await screen.findByText("Signing in…");

  accounts = Accounts.parse({ accounts: [{
    id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "alice", site: "team.atlassian.net",
  }] });
  states = { atlassian: "logged_in" };
  act(() => {
    for (const listener of [...api.listeners]) {
      listener({ type: "login.progress", loginId: "tool:atlassian", text: "Connected to Atlassian.", url: null, done: true, readsCode: false });
      listener({ type: "configuration.changed", kind: "accounts" });
      listener({ type: "accounts.states_changed" });
    }
  });
  await waitFor(() => expect(screen.queryByText("Signing in…")).toBeNull());
  await waitFor(() => expect(within(trackers).getByText("team.atlassian.net")).toBeTruthy());
  await waitFor(() => expect(within(trackers).getByText("MCP")).toBeTruthy());
});

it("offers Connect MCP on the CLI Jira row and shows no MCP badge until MCP is active", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [{
    id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "Atlassian account", site: "first.atlassian.net",
  }] });
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getAccountStates") return { atlassian: "logged_out" };
    if (route === "getActiveJira") return {
      site: "first.atlassian.net", account: { id: "jira-login", kind: "service", service: "Jira", tool: "acli", user: "alice@example.test" },
    };
    if (route === "recheckAccount") return { state: "logged_out" };
    if (route === "startTrackerLogin") return { loginId: "tool:atlassian" };
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const user = userEvent.setup();
  const trackers = (await screen.findByRole("heading", { name: "Trackers" })).closest("section")!;
  await within(trackers).findByText("alice@example.test");
  expect(within(trackers).queryByText("MCP")).toBeNull();
  api.call.mockClear();
  await user.click(within(trackers).getByRole("button", { name: "Check" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("recheckAccount", { params: { id: "atlassian" } }));
  const checkedRow: HTMLElement = within(trackers).getByText("alice@example.test").closest("li")!;
  await user.click(within(checkedRow).getByRole("button", { name: "Connect MCP" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startTrackerLogin", { params: { server: "atlassian" } }));
  expect(await screen.findByText("Signing in…")).toBeTruthy();
  expect(within(trackers).queryByText("MCP")).toBeNull();
});

it("keeps a disabled Jira account visible with its switch while the CLI login is active", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [{
    id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "Atlassian account", site: "first.atlassian.net", enabled: true,
  }] });
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getAccountStates") return { atlassian: "logged_out" };
    if (route === "getActiveJira") return {
      site: "first.atlassian.net", account: { id: "jira-login", kind: "service", service: "Jira", tool: "acli", user: "alice@example.test" },
    };
    if (route === "recheckAccount") return { state: "logged_out" };
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const trackers = (await screen.findByRole("heading", { name: "Trackers" })).closest("section")!;
  const row: HTMLElement = (await within(trackers).findByText("alice@example.test")).closest("li")!;
  await waitFor(() => expect(within(row).getByRole("button", { name: "Connect MCP" })).toBeTruthy());

  await user.click(within(row).getByRole("switch", { name: "Enable Jira" }));
  expect(await within(row).findByText("Disabled")).toBeTruthy();
  expect(within(trackers).getAllByText("Jira")).toHaveLength(1);
  expect(within(row).getByRole("switch", { name: "Enable Jira" })).toBeTruthy();
  expect(within(row).queryByRole("button", { name: "Log in" })).toBeNull();
  expect(within(row).queryByRole("button", { name: "Connect MCP" })).toBeNull();
});

it("refreshes Trackers when a Git hosting login completes", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "gh-ada", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "ada", author: { name: "", email: "" } },
  ] });
  let loggedIn: boolean = false;
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getAccountStates") return { "gh-ada": loggedIn ? "logged_in" : "logged_out" };
    if (route === "getActiveJira") return null;
    if (route === "recheckAccount") return { state: loggedIn ? "logged_in" : "logged_out" };
    if (route === "startAccountLogin") return { loginId: "tool:gh-ada" };
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const trackers = (await screen.findByRole("heading", { name: "Trackers" })).closest("section")!;
  const forge = (await screen.findByRole("heading", { name: "Git hosting" })).closest("section")!;
  await waitFor(() => expect(within(trackers).getByText("Logged out")).toBeTruthy());
  await user.click(within(forge).getByRole("button", { name: "Show unavailable" }));
  await user.click(await within(forge).findByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startAccountLogin", { params: { id: "gh-ada" } }));
  loggedIn = true;
  act(() => {
    for (const listener of [...api.listeners]) {
      listener({ type: "login.progress", loginId: "tool:gh-ada", text: "Login ended", url: null, done: true, readsCode: false });
    }
  });
  await waitFor(() => expect(within(trackers).getByRole("img", { name: "Logged in" })).toBeTruthy());
});

it("refreshes Git hosting when a Trackers login completes", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "gh-ada", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "ada", author: { name: "", email: "" } },
  ] });
  let loggedIn: boolean = false;
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getAccountStates") return { "gh-ada": loggedIn ? "logged_in" : "logged_out" };
    if (route === "getActiveJira") return null;
    if (route === "recheckAccount") return { state: loggedIn ? "logged_in" : "logged_out" };
    if (route === "startAccountLogin") return { loginId: "tool:gh-ada" };
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const trackers = (await screen.findByRole("heading", { name: "Trackers" })).closest("section")!;
  const forge = (await screen.findByRole("heading", { name: "Git hosting" })).closest("section")!;
  await waitFor(() => expect(within(trackers).getByText("Logged out")).toBeTruthy());
  await user.click(within(trackers).getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startAccountLogin", { params: { id: "gh-ada" } }));
  loggedIn = true;
  act(() => {
    for (const listener of [...api.listeners]) {
      listener({ type: "login.progress", loginId: "tool:gh-ada", text: "Login ended", url: null, done: true, readsCode: false });
    }
  });
  await waitFor(() => expect(within(forge).getByRole("img", { name: "Logged in" })).toBeTruthy());
});

it("finds a Jira CLI login with Trackers Check without reopening Settings", async () => {
  const fallback = api.call.getMockImplementation()!;
  let active: RouteResult<"getActiveJira"> = null;
  api.call.mockImplementation(async (route: string) => route === "getActiveJira" ? active : fallback(route));
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const trackers = (await screen.findByRole("heading", { name: "Trackers" })).closest("section")!;
  const check: HTMLButtonElement = within(trackers).getByRole("button", { name: "Check" });
  expect(check.disabled).toBe(false);
  active = {
    site: "first.atlassian.net", account: { id: "jira-login", kind: "service", service: "Jira", tool: "acli", user: "alice@example.test" },
  };
  await userEvent.setup().click(check);
  await screen.findByText("alice@example.test");
});

it("shows a Trackers check error when no Jira account is listed", async () => {
  const fallback = api.call.getMockImplementation()!;
  api.call.mockImplementation(async (route: string) => {
    if (route === "getActiveJira") throw new Error("Jira check failed.");
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  expect(await screen.findByText("Jira check failed.")).toBeTruthy();
});

beforeEach(() => {
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "getActiveJira") return null;
    if (route === "getSettings") return { value: SettingsSchema.parse({}), sha256: "settings-v1" };
    if (route === "getAccounts") return { value: Accounts.parse({}), sha256: "accounts-v1" };
    if (route === "getAccountStates") return {};
    if (route === "discoverAccounts") return { ok: true };
    if (route === "getSetup") return { workingAccounts: [], harnesses: [
      { connector: "claude-code", installed: true, version: "2.1.400", loggedIn: false, loginCheck: "identity" },
      { connector: "codex", installed: true, version: "0.170.0", loggedIn: false, loginCheck: "identity" },
      { connector: "opencode", installed: true, version: "2.4.0", loggedIn: false, loginCheck: "models" },
      { connector: "pi", installed: true, version: "1.5.2", loggedIn: false, loginCheck: "models" },
    ] };
    if (route === "listLogins") return [];
    if (route === "getStatus") return { homeFindings: [], globalPause: false, notifications: 0, interrupted: 0, version: "test" };
    if (route === "putSettings") return { sha256: "settings-v2" };
    throw new Error(`Unexpected route ${route}`);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("opens Settings without checking accounts or starting discovery", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "claude", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
    { id: "gh-ada", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "ada", author: { name: "", email: "" } },
    { id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "ada@example.test", site: "team.atlassian.net" },
  ] });
  const logins: LoginView[] = [
    { id: "claude:local", account: "claude", connector: "claude-code", loginCheck: "identity", defaultDir: true, state: "logged_out", status: { state: "not_ready", reason: "logged_out" }, email: null, plan: null, running: false },
  ];
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getAccountStates") return { "gh-ada": "logged_in", atlassian: "logged_in" };
    if (route === "listLogins") return logins;
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const forge: HTMLElement = (await screen.findByRole("heading", { name: "Git hosting" })).closest("section")!;
  const trackers: HTMLElement = (await screen.findByRole("heading", { name: "Trackers" })).closest("section")!;
  await waitFor(() => expect(within(forge).getByRole("img", { name: "Logged in" })).toBeTruthy());
  const jiraRow: HTMLElement = within(trackers).getByText("Jira").closest("li")!;
  await within(jiraRow).findByRole("img", { name: "Logged in" });
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("getAccountStates"));
  expect(api.call.mock.calls.filter(([route]) => ["discoverAccounts", "recheckAccount", "recheckLogin"].includes(route))).toEqual([]);
});

it("shows Not ready without Log in in AI tools until the startup check is stored", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
  ] });
  let state: LoginView["state"] = "unchecked";
  const login = (): LoginView => ({
    id: "claude-code:local", account: "claude-code", connector: "claude-code", loginCheck: "identity", defaultDir: false, state, status: harnessStatus(state), email: null, plan: null, running: false,
  });
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "listLogins") return [login()];
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  const row: HTMLElement = (await within(aiTools).findByText("Claude Code")).closest("li")!;
  expect(within(row).getByText("Not ready")).toBeTruthy();
  expect(within(row).queryByText("Checking…")).toBeNull();
  expect(within(row).queryByRole("button", { name: "Log in" })).toBeNull();

  state = "logged_out";
  act(() => {
    for (const listener of [...api.listeners]) listener({ type: "configuration.changed", kind: "accounts" });
  });
  await waitFor(() => expect(within(row).getByRole("button", { name: "Log in" })).toBeTruthy());
});

it("hides Log in in AI tools while Check runs without a checking row", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
  ] });
  const logins: LoginView[] = [
    { id: "claude-code:local", account: "claude-code", connector: "claude-code", loginCheck: "identity", defaultDir: false, state: "logged_out", status: { state: "not_ready", reason: "logged_out" }, email: null, plan: null, running: false },
  ];
  let finish: ((login: LoginView) => void) | undefined;
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "listLogins") return logins;
    if (route === "recheckLogin") return new Promise<LoginView>((resolve) => { finish = resolve; });
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  const row: HTMLElement = (await within(aiTools).findByText("Claude Code")).closest("li")!;
  const check: HTMLButtonElement = within(aiTools).getByRole("button", { name: "Check" });
  await waitFor(() => expect(check.disabled).toBe(false));
  expect(within(row).getByRole("button", { name: "Log in" })).toBeTruthy();

  await user.click(check);
  await waitFor(() => expect(within(row).queryByRole("button", { name: "Log in" })).toBeNull());
  expect(within(row).getByText("Not ready")).toBeTruthy();
  expect(within(row).queryByText("Checking…")).toBeNull();

  act(() => finish!(logins[0]!));
  await waitFor(() => expect(within(row).getByRole("button", { name: "Log in" })).toBeTruthy());
});

it("hides Git hosting accounts without a usable login until Show unavailable", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "gh-ada", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "ada", author: { name: "", email: "" } },
    { id: "glab-lin", kind: "forge", forge: "gitlab", tool: "glab", host: "gitlab.com", user: "lin", author: { name: "", email: "" } },
    { id: "gh-bob", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "bob", author: { name: "", email: "" }, enabled: false },
  ] });
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getAccountStates") return { "gh-ada": "logged_in", "glab-lin": "logged_out" };
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const forge: HTMLElement = (await screen.findByRole("heading", { name: "Git hosting" })).closest("section")!;
  await within(forge).findByRole("img", { name: "Logged in" });
  expect(within(forge).queryByText("GitLab")).toBeNull();
  const githubRows: HTMLElement[] = within(forge).getAllByText("GitHub").map((element) => element.closest("li")!);
  expect(githubRows.some((row) => row.textContent?.includes("ada"))).toBe(true);
  expect(githubRows.some((row) => row.textContent?.includes("bob"))).toBe(true);

  await user.click(within(forge).getByRole("button", { name: "Show unavailable" }));
  const gitlab: HTMLElement = (await within(forge).findByText("GitLab")).closest("li")!;
  expect(within(gitlab).getByText("Logged out")).toBeTruthy();
  expect(within(gitlab).getByRole("button", { name: "Log in" })).toBeTruthy();
  expect(within(forge).getByRole("button", { name: "Hide unavailable" }).getAttribute("aria-pressed")).toBe("true");
});

it("hides Log in in Git hosting while Check runs without a checking row", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "gh-ada", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "ada", author: { name: "", email: "" } },
  ] });
  let finish: ((result: { state: "logged_out" }) => void) | undefined;
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getAccountStates") return { "gh-ada": "logged_out" };
    if (route === "recheckAccount") return new Promise<{ state: "logged_out" }>((resolve) => { finish = resolve; });
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const forge: HTMLElement = (await screen.findByRole("heading", { name: "Git hosting" })).closest("section")!;
  await user.click(within(forge).getByRole("button", { name: "Show unavailable" }));
  const row: HTMLElement = (await within(forge).findByText("GitHub")).closest("li")!;
  const check: HTMLButtonElement = within(forge).getByRole("button", { name: "Check" });
  await waitFor(() => expect(check.disabled).toBe(false));
  expect(await within(row).findByRole("button", { name: "Log in" })).toBeTruthy();

  await user.click(check);
  await waitFor(() => expect(within(row).queryByRole("button", { name: "Log in" })).toBeNull());
  expect(within(row).getByText("Logged out")).toBeTruthy();
  expect(within(row).queryByText("Checking…")).toBeNull();

  act(() => finish!({ state: "logged_out" }));
  await waitFor(() => expect(within(row).getByRole("button", { name: "Log in" })).toBeTruthy());
});

it("shows Not checked without Log in in Trackers until a state is stored", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "ada@example.test", site: "team.atlassian.net" },
  ] });
  let states: RouteResult<"getAccountStates"> = {};
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getAccountStates") return states;
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const trackers: HTMLElement = (await screen.findByRole("heading", { name: "Trackers" })).closest("section")!;
  const row: HTMLElement = (await within(trackers).findByText("Jira")).closest("li")!;
  expect(await within(row).findByText("Not checked")).toBeTruthy();
  expect(within(row).queryByText("Checking…")).toBeNull();
  expect(within(row).queryByRole("button", { name: "Log in" })).toBeNull();

  states = { atlassian: "logged_out" };
  act(() => {
    for (const listener of [...api.listeners]) listener({ type: "accounts.states_changed" });
  });
  expect(await within(row).findByText("Logged out")).toBeTruthy();
  expect(within(row).getByRole("button", { name: "Log in" })).toBeTruthy();
});

it("hides Log in in Trackers while Check runs without a checking row", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "ada@example.test", site: "team.atlassian.net" },
  ] });
  let finish: ((result: { state: "logged_out" }) => void) | undefined;
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getAccountStates") return { atlassian: "logged_out" };
    if (route === "recheckAccount") return new Promise<{ state: "logged_out" }>((resolve) => { finish = resolve; });
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const trackers: HTMLElement = (await screen.findByRole("heading", { name: "Trackers" })).closest("section")!;
  const row: HTMLElement = (await within(trackers).findByText("Jira")).closest("li")!;
  const check: HTMLButtonElement = within(trackers).getByRole("button", { name: "Check" });
  await waitFor(() => expect(check.disabled).toBe(false));
  expect(await within(row).findByRole("button", { name: "Log in" })).toBeTruthy();

  await user.click(check);
  await waitFor(() => expect(within(row).queryByRole("button", { name: "Log in" })).toBeNull());
  expect(within(row).getByText("Logged out")).toBeTruthy();
  expect(within(row).queryByText("Checking…")).toBeNull();

  act(() => finish!({ state: "logged_out" }));
  await waitFor(() => expect(within(row).getByRole("button", { name: "Log in" })).toBeTruthy());
});

it("centers the page at the shared width", () => {
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  expect(screen.getByRole("heading", { name: "Settings", level: 1 }).closest<HTMLElement>(`.${ui.pageInner}`)!.style.maxWidth).toBe(`${pageWidth}px`);
});

it("turns an account off and on from its row and skips its login check", async () => {
  const fallback = api.call.getMockImplementation()!;
  let accounts: Accounts = Accounts.parse({ accounts: [
    { id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription", enabled: true },
    { id: "gh-ada", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "ada", author: { name: "Ada", email: "ada@example.test" }, enabled: true },
    { id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "ada@example.test", site: "team.atlassian.net", enabled: true },
  ] });
  const logins: LoginView[] = [
    { id: "claude-code:local", account: "claude-code", connector: "claude-code", loginCheck: "identity", defaultDir: false, state: "logged_out", status: { state: "not_ready", reason: "logged_out" }, email: null, plan: null, running: false },
  ];
  let states: RouteResult<"getAccountStates"> = { "gh-ada": "logged_in" };
  api.call.mockImplementation(async (route: string, input?: RouteInput<"putAccounts">) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getAccountStates") return states;
    if (route === "listLogins") return [...logins];
    if (route === "recheckAccount") return { state: "logged_out" };
    if (route === "recheckLogin") return logins[0];
    if (route === "putAccounts" && input?.body) {
      accounts = Accounts.parse(input.body.value);
      return { sha256: "accounts-v2" };
    }
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  const forge: HTMLElement = screen.getByRole("heading", { name: "Git hosting" }).closest("section")!;
  const trackers: HTMLElement = screen.getByRole("heading", { name: "Trackers" }).closest("section")!;
  const aiRow: HTMLElement = (await within(aiTools).findByText("Claude Code")).closest("li")!;
  const forgeRow: HTMLElement = (await within(forge).findByText("GitHub")).closest("li")!;
  const jiraRow: HTMLElement = (await within(trackers).findByText("Jira")).closest("li")!;
  await waitFor(() => expect(within(aiRow).getByText("Not ready")).toBeTruthy());

  await user.click(within(aiRow).getByRole("switch", { name: "Enable Claude Code" }));
  expect(await within(aiRow).findByText("Disabled")).toBeTruthy();
  expect(within(aiRow).queryByRole("button", { name: "Log in" })).toBeNull();
  expect(within(aiTools).getByRole("button", { name: "Check" }).matches(":disabled")).toBe(true);
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("putAccounts", {
    body: { value: { accounts: expect.arrayContaining([expect.objectContaining({ id: "claude-code", enabled: false })]) }, baseSha256: "accounts-v1" },
  }));

  await waitFor(() => expect(within(forgeRow).getByRole("switch", { name: "Enable GitHub · ada" }).matches(":disabled")).toBe(false));
  await user.click(within(forgeRow).getByRole("switch", { name: "Enable GitHub · ada" }));
  expect(await within(forgeRow).findByText("Disabled")).toBeTruthy();
  expect(within(forgeRow).queryByRole("button", { name: "Log in" })).toBeNull();
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("putAccounts", {
    body: { value: { accounts: expect.arrayContaining([expect.objectContaining({ id: "gh-ada", enabled: false })]) }, baseSha256: "accounts-v2" },
  }));

  await waitFor(() => expect(within(jiraRow).getByRole("switch", { name: "Enable Jira" }).matches(":disabled")).toBe(false));
  await user.click(within(jiraRow).getByRole("switch", { name: "Enable Jira" }));
  expect(await within(jiraRow).findByText("Disabled")).toBeTruthy();
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("putAccounts", {
    body: { value: { accounts: expect.arrayContaining([expect.objectContaining({ id: "atlassian", enabled: false })]) }, baseSha256: "accounts-v2" },
  }));

  api.call.mockClear();
  await waitFor(() => expect(within(aiRow).getByRole("switch", { name: "Enable Claude Code" }).matches(":disabled")).toBe(false));
  await user.click(within(aiRow).getByRole("switch", { name: "Enable Claude Code" }));
  expect(await within(aiRow).findByText("Not ready")).toBeTruthy();
  expect(within(aiRow).queryByText("Checking…")).toBeNull();
  expect(within(aiRow).queryByRole("button", { name: "Log in" })).toBeNull();
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("putAccounts", {
    body: { value: { accounts: expect.arrayContaining([expect.objectContaining({ id: "claude-code", enabled: true })]) }, baseSha256: "accounts-v2" },
  }));

  states = { "claude-code": "logged_out" };
  act(() => {
    for (const listener of [...api.listeners]) {
      listener({ type: "accounts.states_changed" });
      listener({ type: "configuration.changed", kind: "accounts" });
    }
  });
  expect(await within(aiRow).findByText("Not ready")).toBeTruthy();
  await waitFor(() => expect(within(aiRow).getByRole("button", { name: "Log in" })).toBeTruthy());
});

it("keeps a provider out of the card until its check finds an account", async () => {
  const fallback = api.call.getMockImplementation()!;
  let accounts: Accounts = Accounts.parse({ accounts: [] });
  let logins: LoginView[] = [];
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "listLogins") return logins;
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  expect(within(aiTools).queryByText("Claude Code")).toBeNull();
  expect(within(aiTools).queryByText("Checking…")).toBeNull();

  accounts = Accounts.parse({ accounts: [
    { id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
  ] });
  logins = [
    { id: "claude-code:local", account: "claude-code", connector: "claude-code", loginCheck: "identity", defaultDir: true, state: "logged_in", status: { state: "ready" }, email: "ada@example.test", plan: "Pro", running: false },
  ];
  act(() => {
    for (const listener of [...api.listeners]) listener({ type: "configuration.changed", kind: "accounts" });
  });
  const pending: HTMLElement = (await within(aiTools).findByText("Claude Code")).closest("li")!;
  const logo: HTMLElement = pending.querySelector('[data-ai-logo="claude"]')!;
  expect(logo).toBeTruthy();
  expect((logo.parentElement as HTMLElement).getAttribute("style")).toBeNull();
});

it("restores the Settings filter and scroll without jumping to the original section again", async () => {
  const user = userEvent.setup();
  const router = createMemoryRouter([
    { path: "/settings", element: <Settings /> },
    { path: "/elsewhere", element: <p>Elsewhere</p> },
  ], { initialEntries: ["/settings?section=accounts"] });
  render(<RouterProvider router={router} />, { wrapper: SettingsTestProviders });
  const viewport = () => screen.getByRole("heading", { name: "Settings", level: 1 }).closest<HTMLElement>(`.${ui.page}`)!;
  await screen.findByRole("heading", { name: "Appearance" });
  const aiTools: HTMLElement = screen.getByRole("heading", { name: "AI tools" }).closest("section")!;
  await user.click(within(aiTools).getByRole("button", { name: "Show unavailable" }));
  viewport().scrollTop = 760;
  fireEvent.scroll(viewport());

  await act(() => router.navigate("/elsewhere"));
  await act(() => router.navigate(-1));
  await screen.findByRole("heading", { name: "Appearance" });
  expect(within(screen.getByRole("heading", { name: "AI tools" }).closest("section")!).getByRole("button", { name: "Hide unavailable" }).getAttribute("aria-pressed")).toBe("true");
  expect(viewport().scrollTop).toBe(760);
});

it("jumps to a section from the sidebar by scrolling the page and not the document", async () => {
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
  const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
    document.documentElement.scrollTop = this.getBoundingClientRect().top;
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const top: number = this.id === "appearance" ? 900 : 0;
    return { x: 0, y: top, width: 800, height: 600, top, right: 800, bottom: top + 600, left: 0 } as DOMRect;
  });
  render(<MemoryRouter><SidebarHost><Settings /></SidebarHost></MemoryRouter>, { wrapper: SettingsTestProviders });
  await screen.findByRole("heading", { name: "Appearance" });
  const viewport = screen.getByRole("heading", { name: "Settings", level: 1 }).closest<HTMLElement>(`.${ui.page}`)!;

  await userEvent.setup().click(screen.getByRole("button", { name: "Appearance" }));

  expect(document.documentElement.scrollTop).toBe(0);
  expect(document.body.scrollTop).toBe(0);
  expect(viewport.scrollTop).toBe(900);
  expect(scrollIntoView).not.toHaveBeenCalled();
});

it("opens a failed diagnostic's setting by scrolling the page and not the document", async () => {
  const fallback = api.call.getMockImplementation()!;
  api.call.mockImplementation(async (route: string) => {
    if (route === "checkPrerequisites") return [{ tool: "compose", ok: false, version: null, problem: "Compose is not installed.", setting: "servicesRuntime" }];
    return fallback(route);
  });
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
  const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
    document.documentElement.scrollTop = this.getBoundingClientRect().top;
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const top: number = this.id === "servicesRuntime" ? 1200 : 0;
    return { x: 0, y: top, width: 800, height: 600, top, right: 800, bottom: top + 600, left: 0 } as DOMRect;
  });
  const router = createMemoryRouter([
    { path: "/settings", element: <Settings /> },
  ], { initialEntries: ["/settings?section=prerequisites"] });
  render(<RouterProvider router={router} />, { wrapper: SettingsTestProviders });
  const user = userEvent.setup();
  await screen.findByRole("heading", { name: "Diagnostics" });

  await user.click(screen.getByRole("button", { name: "Recheck prerequisites" }));
  await user.click(await screen.findByRole("link", { name: "Open setting" }));

  const viewport = screen.getByRole("heading", { name: "Settings", level: 1 }).closest<HTMLElement>(`.${ui.page}`)!;
  expect(router.state.location.search).toBe("?section=servicesRuntime");
  expect(document.documentElement.scrollTop).toBe(0);
  expect(document.body.scrollTop).toBe(0);
  expect(viewport.scrollTop).toBe(1200);
  expect(scrollIntoView).not.toHaveBeenCalled();
});

it("shows a private data folder as a check row without a success notice", async () => {
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const diagnostics: HTMLElement = (await screen.findByRole("heading", { name: "Diagnostics" })).closest("section")!;
  const row: HTMLElement = (await within(diagnostics).findByText(`Only you can read your ${appName} data folder.`)).closest("li")!;
  expect(row.closest("ul")?.className).toBe(dataCss.items);
  expect(row.querySelector(`.${cardCss.statusOk}`)).toBeTruthy();
  expect(within(diagnostics).queryByRole("status")).toBeNull();
});

it("warns when the data folder can be read by other users", async () => {
  const fallback = api.call.getMockImplementation()!;
  api.call.mockImplementation(async (route: string) => {
    if (route === "getStatus") return { homeFindings: [{ path: "~/.pecore", fix: ["chmod 700 ~/.pecore"] }], globalPause: false, notifications: 0, interrupted: 0, version: "test" };
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const diagnostics: HTMLElement = (await screen.findByRole("heading", { name: "Diagnostics" })).closest("section")!;
  expect(await within(diagnostics).findByText("~/.pecore can be read by other users.")).toBeTruthy();
  expect(within(diagnostics).getByText("chmod 700 ~/.pecore")).toBeTruthy();
  expect(within(diagnostics).queryByText(`Only you can read your ${appName} data folder.`)).toBeNull();
});

it.each([
  { id: "atlassian", name: "Jira" },
  { id: "linear", name: "Linear" },
])("starts a $name tracker sign-in from Show unavailable without saving an account first", async ({ id, name }) => {
  const fallback = api.call.getMockImplementation()!;
  api.call.mockImplementation(async (route: string) => {
    if (route === "startTrackerLogin") return { loginId: `tool:${id}` };
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const user = userEvent.setup();
  const trackers: HTMLElement = (await screen.findByRole("heading", { name: "Trackers" })).closest("section")!;
  await user.click(within(trackers).getByRole("button", { name: "Show unavailable" }));
  const row: HTMLElement = (await within(trackers).findByText(name)).closest("li")!;
  await user.click(within(row).getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startTrackerLogin", { params: { server: id } }));
  expect(api.call).not.toHaveBeenCalledWith("putAccounts", expect.anything());
  expect(await screen.findByText("Signing in…")).toBeTruthy();
  expect(screen.queryByLabelText("Login code")).toBeNull();
});

it("shows a tracker sign-in error on the unavailable row", async () => {
  const fallback = api.call.getMockImplementation()!;
  api.call.mockImplementation(async (route: string) => {
    if (route === "startTrackerLogin") throw new Error("The tracker sign-in could not start.");
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const user = userEvent.setup();
  const trackers: HTMLElement = (await screen.findByRole("heading", { name: "Trackers" })).closest("section")!;
  await user.click(within(trackers).getByRole("button", { name: "Show unavailable" }));
  const row: HTMLElement = (await within(trackers).findByText("Jira")).closest("li")!;
  await user.click(within(row).getByRole("button", { name: "Log in" }));
  await screen.findByText("The tracker sign-in could not start.");
  expect(screen.queryByRole("dialog", { name: "Add a tracker account" })).toBeNull();
});

it("shows only installed AI tools without an account and logs in from its row", async () => {
  const fallback = api.call.getMockImplementation()!;
  let accounts: Accounts = Accounts.parse({ accounts: [] });
  let logins: LoginView[] = [];
  api.call.mockImplementation(async (route: string, input?: { params?: { connector?: string } }) => {
    if (route === "getSetup") return { workingAccounts: [], harnesses: [
      { connector: "claude-code", installed: false, version: null, loggedIn: false, loginCheck: "identity" },
      { connector: "codex", installed: true, version: "0.1.0", loggedIn: false, loginCheck: "identity" },
      { connector: "opencode", installed: true, version: "1.0.0", loggedIn: false, loginCheck: "models" },
      { connector: "pi", installed: true, version: "1.5.2", loggedIn: false, loginCheck: "models" },
    ] };
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "listLogins") return logins;
    if (route === "startHarnessLogin") return { loginId: "pi:local" };
    if (route === "recheckLogin") return logins.find(({ id }) => id === "pi:local")!;
    if (route === "loginProviders") return input?.params?.connector === "pi" ? ["openai-codex", "anthropic"] : [];
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  expect(within(aiTools).queryByText("Pi")).toBeNull();

  await user.click(within(aiTools).getByRole("button", { name: "Show unavailable" }));
  expect(within(aiTools).queryByText("Claude Code")).toBeNull();
  const codex: HTMLElement = within(aiTools).getByText("Codex").closest("li")!;
  expect(within(codex).getByText("Not ready")).toBeTruthy();
  expect(within(codex).getByRole("button", { name: "Log in" })).toBeTruthy();
  const opencode: HTMLElement = within(aiTools).getByText("OpenCode").closest("li")!;
  expect(within(opencode).getByText("Not ready")).toBeTruthy();
  expect(within(opencode).getByRole("button", { name: "Log in" })).toBeTruthy();
  const pi: HTMLElement = within(aiTools).getByText("Pi").closest("li")!;
  expect(within(pi).getByText("Not ready")).toBeTruthy();
  expect(within(pi).getByRole("button", { name: "Log in" })).toBeTruthy();
  await user.click(within(aiTools).getByRole("button", { name: "Hide unavailable" }));
  expect(within(aiTools).queryByText("Pi")).toBeNull();
  await user.click(within(aiTools).getByRole("button", { name: "Show unavailable" }));

  const codexRow: HTMLElement = within(aiTools).getByText("Codex").closest("li")!;
  await user.click(within(codexRow).getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "codex" }, body: {} }));
  expect(within(codexRow).queryByRole("combobox")).toBeNull();

  const piRow: HTMLElement = within(aiTools).getByText("Pi").closest("li")!;
  await user.click(within(piRow).getByRole("button", { name: "Log in" }));
  await user.click(await within(piRow).findByRole("combobox", { name: "Pi provider" }));
  await user.click(await screen.findByRole("option", { name: "anthropic" }));
  expect(api.call).not.toHaveBeenCalledWith("startHarnessLogin", expect.objectContaining({ params: { connector: "pi" } }));
  await user.click(within(piRow).getAllByRole("button", { name: "Log in" }).at(-1)!);
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "pi" }, body: { provider: "anthropic" } }));
  expect(within(piRow).queryByRole("combobox")).toBeNull();
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  act(() => {
    for (const listener of [...api.listeners]) listener({ type: "login.progress", loginId: "pi:local", text: "Open the page", url: "https://pi.example.test/login?state=one", done: false, readsCode: true });
  });
  await waitFor(() => expect(open).toHaveBeenCalledWith("https://pi.example.test/login?state=one", "_blank", "noreferrer"));
  act(() => {
    for (const listener of [...api.listeners]) listener({ type: "login.progress", loginId: "pi:local", text: "Waiting", url: "https://pi.example.test/login?state=one", done: false, readsCode: true });
  });
  expect(open).toHaveBeenCalledTimes(1);
  open.mockRestore();

  accounts = Accounts.parse({ accounts: [{ id: "pi", kind: "model", provider: "pi", connector: "pi", login: "subscription" }] });
  logins = [{ id: "pi:local", account: "pi", connector: "pi", loginCheck: "models", defaultDir: true, state: "logged_in", status: { state: "ready" }, email: null, plan: null, running: false }];
  act(() => {
    for (const listener of [...api.listeners]) {
      listener({ type: "login.progress", loginId: "pi:local", text: "Login ended", url: null, done: true, readsCode: true });
      listener({ type: "configuration.changed", kind: "accounts" });
    }
  });
  expect(within((await within(aiTools).findByRole("img", { name: "Ready" })).closest("li")!).queryByLabelText("Login progress")).toBeNull();
  const header: HTMLElement = screen.getByRole("heading", { name: "AI tools" }).closest("section")!;
  const check: HTMLButtonElement = within(header).getByRole("button", { name: "Check" });
  await waitFor(() => expect(check.disabled).toBe(false));
  api.call.mockClear();
  await user.click(check);
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("recheckLogin", { params: { id: "pi:local" } }));
});

it("hides a saved account whose harness is not installed", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "codex", kind: "model", provider: "openai", connector: "codex", login: "subscription" },
  ] });
  const logins: LoginView[] = [
    { id: "codex:local", account: "codex", connector: "codex", loginCheck: "identity", defaultDir: true, state: "logged_in", status: { state: "ready" }, email: "ada@example.test", plan: "Pro", running: false },
  ];
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSetup") return { workingAccounts: [], harnesses: [
      { connector: "claude-code", installed: true, version: "2.1.400", loggedIn: false, loginCheck: "identity" },
      { connector: "codex", installed: false, version: null, loggedIn: false, loginCheck: "identity" },
      { connector: "opencode", installed: false, version: null, loggedIn: false, loginCheck: "models" },
      { connector: "pi", installed: false, version: null, loggedIn: false, loginCheck: "models" },
    ] };
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "listLogins") return logins;
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  await waitFor(() => expect(within(aiTools).queryByText("Codex")).toBeNull());
  await user.click(within(aiTools).getByRole("button", { name: "Show unavailable" }));
  expect(within(aiTools).queryByText("Codex")).toBeNull();
  expect(within(aiTools).queryByText("ada@example.test")).toBeNull();
  expect(within(aiTools).getByText("Claude Code")).toBeTruthy();
});

it("sends the login code from the shared Settings row", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "claude", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
  ] });
  const logins: LoginView[] = [
    { id: "claude:local", account: "claude", connector: "claude-code", loginCheck: "identity", defaultDir: false, state: "logged_out", status: { state: "not_ready", reason: "logged_out" }, email: null, plan: null, running: false },
  ];
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "listLogins") return logins;
    if (route === "startHarnessLogin") return { loginId: "claude:local" };
    if (route === "loginProviders") return [];
    if (route === "loginCode") return { ok: true };
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  const claude: HTMLElement = (await within(aiTools).findByText("Claude Code")).closest("li")!;
  await user.click(within(claude).getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "claude-code" }, body: { loginId: "claude:local" } }));
  act(() => {
    for (const listener of [...api.listeners]) listener({ type: "login.progress", loginId: "claude:local", text: "Enter the code", url: null, done: false, readsCode: true });
  });
  await user.type(within(claude).getByLabelText("Login code"), "secret");
  await user.click(within(claude).getByRole("button", { name: "Send" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("loginCode", { params: { id: "claude:local" }, body: { code: "secret" } }));
});

it("closes the login panel after success and refreshes the account row", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "claude", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
  ] });
  let state: LoginView["state"] = "logged_out";
  const logins = (): LoginView[] => [
    { id: "claude:local", account: "claude", connector: "claude-code", loginCheck: "identity", defaultDir: false, state, status: harnessStatus(state), email: state === "logged_in" ? "ada@example.test" : null, plan: state === "logged_in" ? "Pro" : null, running: false },
  ];
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "listLogins") return logins();
    if (route === "startHarnessLogin") return { loginId: "claude:local" };
    if (route === "loginProviders") return [];
    if (route === "recheckLogin") {
      state = "logged_in";
      return logins()[0];
    }
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  const claude: HTMLElement = (await within(aiTools).findByText("Claude Code")).closest("li")!;
  await user.click(within(claude).getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "claude-code" }, body: { loginId: "claude:local" } }));
  act(() => {
    for (const listener of [...api.listeners]) listener({ type: "login.progress", loginId: "claude:local", text: "Login successful.", url: null, done: true, readsCode: false });
  });
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("recheckLogin", { params: { id: "claude:local" } }));
  expect(await within(claude).findByText("ada@example.test")).toBeTruthy();
  expect(within(claude).queryByLabelText("Login progress")).toBeNull();
  expect(within(claude).queryByText("Sign in in your browser.")).toBeNull();
});

it("clears a failed login when Check finds the account logged in", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "claude", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
  ] });
  let state: LoginView["state"] = "logged_out";
  let rechecks: number = 0;
  const logins = (): LoginView[] => [
    { id: "claude:local", account: "claude", connector: "claude-code", loginCheck: "identity", defaultDir: false, state, status: harnessStatus(state), email: state === "logged_in" ? "ada@example.test" : null, plan: state === "logged_in" ? "Pro" : null, running: false },
  ];
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "listLogins") return logins();
    if (route === "startHarnessLogin") return { loginId: "claude:local" };
    if (route === "loginProviders") return [];
    if (route === "recheckLogin") {
      state = ++rechecks === 1 ? "logged_out" : "logged_in";
      return logins()[0];
    }
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  const claude: HTMLElement = (await within(aiTools).findByText("Claude Code")).closest("li")!;
  await user.click(within(claude).getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "claude-code" }, body: { loginId: "claude:local" } }));
  act(() => {
    for (const listener of [...api.listeners]) listener({ type: "login.progress", loginId: "claude:local", text: "login ended (exit 1); state: logged_out", url: null, done: true, readsCode: false });
  });
  expect(await within(claude).findByText("The login did not complete. Try again.")).toBeTruthy();
  const check: HTMLButtonElement = within(aiTools).getByRole("button", { name: "Check" });
  await waitFor(() => expect(check.disabled).toBe(false));
  await user.click(check);
  expect(within(claude).queryByText("The login did not complete. Try again.")).toBeNull();
  expect(within(claude).getByText("ada@example.test")).toBeTruthy();
});

it("drops a successful login when Check finds the account logged out", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "claude", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
  ] });
  let state: LoginView["state"] = "logged_out";
  let rechecks: number = 0;
  const logins = (): LoginView[] => [
    { id: "claude:local", account: "claude", connector: "claude-code", loginCheck: "identity", defaultDir: false, state, status: harnessStatus(state), email: state === "logged_in" ? "ada@example.test" : null, plan: state === "logged_in" ? "Pro" : null, running: false },
  ];
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "listLogins") return logins();
    if (route === "startHarnessLogin") return { loginId: "claude:local" };
    if (route === "loginProviders") return [];
    if (route === "recheckLogin") {
      state = ++rechecks === 1 ? "logged_in" : "logged_out";
      return logins()[0];
    }
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  const claude: HTMLElement = (await within(aiTools).findByText("Claude Code")).closest("li")!;
  await user.click(within(claude).getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "claude-code" }, body: { loginId: "claude:local" } }));
  act(() => {
    for (const listener of [...api.listeners]) listener({ type: "login.progress", loginId: "claude:local", text: "Login successful.", url: null, done: true, readsCode: false });
  });
  const check: HTMLButtonElement = within(aiTools).getByRole("button", { name: "Check" });
  await waitFor(() => expect(check.disabled).toBe(false));
  await user.click(check);
  expect(await within(claude).findByText("Not ready")).toBeTruthy();
});

it("shows the login code field only when the connector reads a code", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "codex", kind: "model", provider: "openai", connector: "codex", login: "subscription" },
    { id: "claude", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
  ] });
  const logins: LoginView[] = [
    { id: "codex:local", account: "codex", connector: "codex", loginCheck: "identity", defaultDir: false, state: "logged_out", status: { state: "not_ready", reason: "logged_out" }, email: null, plan: null, running: false },
    { id: "claude:local", account: "claude", connector: "claude-code", loginCheck: "identity", defaultDir: false, state: "logged_out", status: { state: "not_ready", reason: "logged_out" }, email: null, plan: null, running: false },
  ];
  api.call.mockImplementation(async (route: string, input?: RouteInput<"startHarnessLogin">) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "listLogins") return logins;
    if (route === "startHarnessLogin") return { loginId: input?.params?.connector === "codex" ? "codex:local" : "claude:local" };
    if (route === "loginProviders") return [];
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  const codex: HTMLElement = (await within(aiTools).findByText("Codex")).closest("li")!;
  await user.click(within(codex).getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "codex" }, body: { loginId: "codex:local" } }));
  act(() => {
    for (const listener of [...api.listeners]) listener({ type: "login.progress", loginId: "codex:local", text: "Open the page", url: null, done: false, readsCode: false });
  });
  expect(within(codex).queryByLabelText("Login code")).toBeNull();
  expect(within(codex).queryByRole("button", { name: "Send" })).toBeNull();

  const claude: HTMLElement = (await within(aiTools).findByText("Claude Code")).closest("li")!;
  await user.click(within(claude).getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "claude-code" }, body: { loginId: "claude:local" } }));
  act(() => {
    for (const listener of [...api.listeners]) listener({ type: "login.progress", loginId: "claude:local", text: "Enter the code", url: null, done: false, readsCode: true });
  });
  expect(within(claude).getByLabelText("Login code")).toBeTruthy();
  expect(within(claude).getByRole("button", { name: "Send" })).toBeTruthy();
  expect(within(codex).queryByLabelText("Login code")).toBeNull();
});

it("starts only one login from a missing AI tool row", async () => {
  const fallback = api.call.getMockImplementation()!;
  let resolveStart: ((value: { loginId: string }) => void) | undefined;
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSetup") return { workingAccounts: [], harnesses: [
      { connector: "claude-code", installed: false, version: null, loggedIn: false, loginCheck: "identity" },
      { connector: "codex", installed: true, version: "0.1.0", loggedIn: false, loginCheck: "identity" },
      { connector: "opencode", installed: false, version: null, loggedIn: false, loginCheck: "models" },
      { connector: "pi", installed: false, version: null, loggedIn: false, loginCheck: "models" },
    ] };
    if (route === "loginProviders") return [];
    if (route === "startHarnessLogin") return new Promise((resolve) => { resolveStart = resolve; });
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  await user.click(within(aiTools).getByRole("button", { name: "Show unavailable" }));
  const codex: HTMLElement = (await within(aiTools).findByText("Codex")).closest("li")!;
  const button: HTMLButtonElement = within(codex).getByRole("button", { name: "Log in" });
  await user.click(button);
  await waitFor(() => expect(resolveStart).toBeDefined());
  act(() => resolveStart!({ loginId: "codex:local" }));
  await waitFor(() => expect(button.disabled).toBe(true));
  await user.click(button);
  expect(api.call.mock.calls.filter(([route]) => route === "startHarnessLogin")).toHaveLength(1);
});

it("lets the user retry after the login fails to start", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "codex", kind: "model", provider: "openai", connector: "codex", login: "subscription" },
  ] });
  const logins: LoginView[] = [
    { id: "codex:local", account: "codex", connector: "codex", loginCheck: "identity", defaultDir: false, state: "logged_out", status: { state: "not_ready", reason: "logged_out" }, email: null, plan: null, running: false },
  ];
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "listLogins") return logins;
    if (route === "startHarnessLogin") throw new Error("The login could not start.");
    if (route === "loginProviders") return [];
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  const codex: HTMLElement = (await within(aiTools).findByText("Codex")).closest("li")!;
  const button: HTMLButtonElement = within(codex).getByRole("button", { name: "Log in" });
  await user.click(button);
  await screen.findByText("The login could not start.");
  expect(button.disabled).toBe(false);
  expect(within(codex).queryByLabelText("Login code")).toBeNull();
  expect(within(codex).queryByLabelText("Login progress")).toBeNull();
});

it("lists the AI tools in Accounts", async () => {
  const fallback = api.call.getMockImplementation()!;
  const settings: SettingsValue = SettingsSchema.parse({});
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "claude", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
    { id: "codex", kind: "model", provider: "openai", connector: "codex", login: "subscription" },
  ] });
  const logins: LoginView[] = [
    { id: "claude:local", account: "claude", connector: "claude-code", loginCheck: "identity", defaultDir: false, state: "logged_in", status: { state: "ready" }, email: "ada@example.test", plan: "Pro", running: false },
    { id: "codex:local", account: "codex", connector: "codex", loginCheck: "identity", defaultDir: false, state: "logged_out", status: { state: "not_ready", reason: "logged_out" }, email: null, plan: null, running: false },
  ];
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSettings") return { value: settings, sha256: "settings-v1" };
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "listLogins") return logins;
    if (route === "startHarnessLogin") return { loginId: "codex:local" };
    if (route === "recheckLogin") return logins.find(({ id }) => id === "codex:local")!;
    if (route === "loginProviders") return [];
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  await within(aiTools).findByText("ada@example.test");
  expect(within(aiTools).getByText("Pro")).toBeTruthy();
  expect(within(aiTools).getByText("The accounts that run agents and chats.")).toBeTruthy();
  expect(within(aiTools).getByText("Claude Code").closest("li")!.querySelector('[data-ai-logo="claude"]')).toBeTruthy();
  const codex: HTMLElement = within(aiTools).getByText("Codex").closest("li")!;
  expect(codex.querySelector('[data-ai-logo="openai"]')).toBeTruthy();
  expect(within(codex).getByText("Not ready")).toBeTruthy();
  const header: HTMLElement = screen.getByRole("heading", { name: "AI tools" }).closest("section")!;
  const check: HTMLButtonElement = within(header).getByRole("button", { name: "Check" });
  await waitFor(() => expect(check.disabled).toBe(false));
  api.call.mockClear();
  await user.click(check);
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("recheckLogin", { params: { id: "claude:local" } }));
  expect(api.call).toHaveBeenCalledWith("recheckLogin", { params: { id: "codex:local" } });

  api.call.mockClear();
  await user.click(within(codex).getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startHarnessLogin", { params: { connector: "codex" }, body: { loginId: "codex:local" } }));
  act(() => {
    for (const listener of [...api.listeners]) listener({ type: "login.progress", loginId: "codex:local", text: "login ended (exit 1); state: logged_out", url: null, done: true, readsCode: false });
  });
  expect(await within(codex).findByLabelText("Login progress")).toBeTruthy();
});

it("keeps AI tool colours fixed and puts the state next to the name", async () => {
  const fallback = api.call.getMockImplementation()!;
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSetup") return { workingAccounts: [], harnesses: [
      { connector: "claude-code", installed: false, version: null, loggedIn: false, loginCheck: "identity" },
      { connector: "codex", installed: true, version: "0.1.0", loggedIn: false, loginCheck: "identity" },
      { connector: "opencode", installed: false, version: null, loggedIn: false, loginCheck: "models" },
      { connector: "pi", installed: false, version: null, loggedIn: false, loginCheck: "models" },
    ] };
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  await user.click(within(aiTools).getByRole("button", { name: "Show unavailable" }));
  const codex: HTMLElement = (await within(aiTools).findByText("Codex")).closest("li")!;
  expect(within(codex).queryByRole("button", { name: "Colour" })).toBeNull();
  const codexLogo: HTMLElement = codex.querySelector('[data-ai-logo="openai"]')!;
  expect(codexLogo).toBeTruthy();
  expect((codexLogo.parentElement as HTMLElement).getAttribute("style")).toBeNull();
  const badge: HTMLElement = within(codex).getByText("Not ready");
  expect(badge.previousElementSibling).toBe(within(codex).getByText("Codex"));
  expect(codex.firstElementChild!.lastElementChild).toBe(within(codex).getByRole("button", { name: "Log in" }).parentElement);
  const grok: HTMLElement = (await within(aiTools).findByText("Grok")).closest("li")!;
  expect(grok.querySelector('[data-ai-logo="grok"]')).toBeTruthy();
  expect(within(grok).queryByRole("button")).toBeNull();
  const grokBadge: HTMLElement = within(grok).getByText("Coming soon");
  expect(grokBadge.previousElementSibling).toBe(within(grok).getByText("Grok"));
});

it.each([
  { final: { state: "ready" } as LoginView["status"], badge: "Ready", dot: true },
  { final: { state: "no_models" } as LoginView["status"], badge: "No models", dot: false },
])("shows $badge once the startup model check is stored", async ({ final, badge, dot }) => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [{ id: "pi", kind: "model", provider: "pi", connector: "pi", login: "subscription" }] });
  let checked = false;
  const view = (state: LoginView["state"], status: LoginView["status"] = harnessStatus(state)): LoginView => ({ id: "pi:local", account: "pi", connector: "pi", loginCheck: "models", defaultDir: true, state, status, email: null, plan: null, running: false });
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "listLogins") return [checked ? view("logged_in", final) : view("unchecked")];
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  const pi: HTMLElement = (await within(aiTools).findByText("Pi")).closest("li")!;
  expect(within(pi).getByText("Not ready")).toBeTruthy();
  expect(within(pi).queryByText("No models")).toBeNull();
  checked = true;
  act(() => {
    for (const listener of [...api.listeners]) listener({ type: "configuration.changed", kind: "accounts" });
  });
  await waitFor(() => dot ? expect(within(pi).getByRole("img", { name: "Ready" })).toBeTruthy() : expect(within(pi).getByText(badge)).toBeTruthy());
  expect(api.call).not.toHaveBeenCalledWith("recheckLogin", expect.anything());
});

it("updates a harness row when its own check ends and leaves the other row waiting", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "claude", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
    { id: "pi", kind: "model", provider: "pi", connector: "pi", login: "subscription" },
  ] });
  const view = (id: string, connector: string, state: LoginView["state"], status: LoginView["status"]): LoginView => ({
    id: `${id}:local`, account: id, connector, loginCheck: connector === "pi" ? "models" : "identity",
    defaultDir: true, state, status, email: null, plan: null, running: false,
  });
  let claude: LoginView["status"] = { state: "not_ready", reason: "unchecked" };
  let pi: LoginView["status"] = { state: "not_ready", reason: "unchecked" };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "listLogins") return [
      view("claude", "claude-code", claude.state === "ready" ? "logged_in" : "unchecked", claude),
      view("pi", "pi", pi.state === "no_models" ? "logged_in" : "unchecked", pi),
    ];
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const aiTools: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  const claudeRow: HTMLElement = (await within(aiTools).findByText("Claude Code")).closest("li")!;
  const piRow: HTMLElement = within(aiTools).getByText("Pi").closest("li")!;
  expect(within(claudeRow).getByText("Not ready")).toBeTruthy();
  expect(within(piRow).getByText("Not ready")).toBeTruthy();

  claude = { state: "ready" };
  act(() => {
    for (const listener of [...api.listeners]) listener({ type: "configuration.changed", kind: "accounts" });
  });
  await waitFor(() => expect(within(claudeRow).getByRole("img", { name: "Ready" })).toBeTruthy());
  expect(within(piRow).getByText("Not ready")).toBeTruthy();

  pi = { state: "no_models" };
  act(() => {
    for (const listener of [...api.listeners]) listener({ type: "configuration.changed", kind: "accounts" });
  });
  await waitFor(() => expect(within(piRow).getByText("No models")).toBeTruthy());
});

it("checks only the accounts in the selected panel and keeps Check out of account rows", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "claude", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
    { id: "codex", kind: "model", provider: "openai", connector: "codex", login: "subscription" },
    { id: "github", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "ada", author: { name: "", email: "" } },
    { id: "gitlab", kind: "forge", forge: "gitlab", tool: "glab", host: "gitlab.com", user: "lin", author: { name: "", email: "" } },
    { id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "Atlassian account" },
  ] });
  const logins: LoginView[] = [
    { id: "claude:local", account: "claude", connector: "claude-code", loginCheck: "identity", defaultDir: true, state: "logged_in", status: { state: "ready" }, email: null, plan: null, running: false },
    { id: "codex:local", account: "codex", connector: "codex", loginCheck: "identity", defaultDir: true, state: "logged_in", status: { state: "ready" }, email: null, plan: null, running: false },
  ];
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "listLogins") return logins;
    if (route === "recheckAccount") return { state: "logged_in" };
    if (route === "recheckLogin") return logins[0];
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const modelHeader: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  const forgeHeader: HTMLElement = screen.getByRole("heading", { name: "Git hosting" }).closest("section")!;
  const modelCheck: HTMLButtonElement = within(modelHeader).getByRole("button", { name: "Check" });
  const forgeCheck: HTMLButtonElement = within(forgeHeader).getByRole("button", { name: "Check" });
  await waitFor(() => {
    expect(modelCheck.disabled).toBe(false);
    expect(forgeCheck.disabled).toBe(false);
  });
  expect(screen.getAllByRole("button", { name: "Check" })).toHaveLength(3);

  api.call.mockClear();
  await user.click(modelCheck);
  expect(api.call.mock.calls.filter(([route]) => route.startsWith("recheck"))).toEqual([
    ["recheckLogin", { params: { id: "claude:local" } }],
    ["recheckLogin", { params: { id: "codex:local" } }],
  ]);

  api.call.mockClear();
  await user.click(forgeCheck);
  expect(api.call.mock.calls.filter(([route]) => route.startsWith("recheck"))).toEqual([
    ["recheckAccount", { params: { id: "github" } }],
    ["recheckAccount", { params: { id: "gitlab" } }],
  ]);

  const trackerHeader: HTMLElement = screen.getByRole("heading", { name: "Trackers" }).closest("section")!;
  const trackerCheck: HTMLButtonElement = within(trackerHeader).getByRole("button", { name: "Check" });
  await waitFor(() => expect(trackerCheck.disabled).toBe(false));
  api.call.mockClear();
  await user.click(trackerCheck);
  expect(api.call.mock.calls.filter(([route]) => route.startsWith("recheck"))).toEqual([
    ["recheckAccount", { params: { id: "github" } }],
    ["recheckAccount", { params: { id: "gitlab" } }],
    ["recheckAccount", { params: { id: "atlassian" } }],
  ]);
  expect(api.call.mock.calls.some(([route]) => route === "discoverAccounts")).toBe(true);
});

it("rechecks hidden Git hosting accounts without showing a checking row", async () => {
  const fallback = api.call.getMockImplementation()!;
  const accounts: Accounts = Accounts.parse({ accounts: [
    { id: "gh-ada", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "ada", author: { name: "", email: "" } },
    { id: "glab-lin", kind: "forge", forge: "gitlab", tool: "glab", host: "gitlab.com", user: "lin", author: { name: "", email: "" } },
  ] });
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getAccountStates") return { "gh-ada": "logged_out" };
    if (route === "recheckAccount") return new Promise<{ state: "logged_out" }>(() => undefined);
    return fallback(route);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const forge: HTMLElement = (await screen.findByRole("heading", { name: "Git hosting" })).closest("section")!;
  await screen.findByText("No working Git hosting account. Show unavailable lists the accounts found on this computer; a project's page offers the login for its repository's host.");
  api.call.mockClear();
  await user.click(within(forge).getByRole("button", { name: "Check" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("recheckAccount", { params: { id: "gh-ada" } }));
  expect(api.call).toHaveBeenCalledWith("recheckAccount", { params: { id: "glab-lin" } });
  expect(within(forge).queryByText("Checking…")).toBeNull();
});

it("shows no provider rows while discovery runs and keeps other settings usable", async () => {
  const fallback = api.call.getMockImplementation()!;
  let accounts: Accounts = { accounts: [] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: String(accounts.accounts.length) };
    if (route === "listLogins") return [];
    return fallback(route);
  });
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  expect(await screen.findByRole("textbox", { name: "Your name" })).toBeTruthy();
  const aiSection: HTMLElement = (await screen.findByRole("heading", { name: "AI tools" })).closest("section")!;
  const forgeSection: HTMLElement = (await screen.findByRole("heading", { name: "Git hosting" })).closest("section")!;
  expect(within(aiSection).queryByText("Claude Code")).toBeNull();
  expect(within(forgeSection).queryByText("GitHub")).toBeNull();
  expect(screen.queryByText("Checking…")).toBeNull();
  expect(screen.queryByRole("list", { name: "Checking for accounts" })).toBeNull();

  accounts = Accounts.parse({ accounts: [
    { id: "gh-ada", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "ada", author: { name: "", email: "" } },
  ] });
  act(() => {
    for (const listener of api.listeners) {
      listener({ type: "configuration.changed", kind: "accounts" });
      listener({ type: "accounts.discovery_changed" });
    }
  });
  expect(await within(forgeSection).findByText("No working Git hosting account. Show unavailable lists the accounts found on this computer; a project's page offers the login for its repository's host.")).toBeTruthy();
  await userEvent.setup().click(within(forgeSection).getByRole("button", { name: "Show unavailable" }));
  expect(await within(forgeSection).findByText("ada")).toBeTruthy();
  expect(within(forgeSection).getByText("Not checked")).toBeTruthy();
});

it("loads preferences and saves the updated name with its current revision", async () => {
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const name: HTMLElement = await screen.findByRole("textbox", { name: "Your name" });
  expect(screen.queryByRole("button", { name: "Assistant" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Project Manager" })).toBeNull();
  await user.type(name, "Antonio");

  await waitFor(() => expect(api.call).toHaveBeenCalledWith("putSettings", {
    body: { value: expect.objectContaining({ user: { name: "Antonio" } }), baseSha256: "settings-v1" },
  }), { timeout: 1500 });
});

it("selects a bundled theme from Appearance", async () => {
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>, { wrapper: SettingsTestProviders });
  const theme: HTMLElement = await screen.findByRole("combobox", { name: "Theme" });
  await user.click(theme);
  await user.click(await screen.findByRole("option", { name: "Autumn" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("putSettings", {
    body: { value: expect.objectContaining({ ui: { theme: "builtin:autumn" } }), baseSha256: "settings-v1" },
  }), { timeout: 1500 });
});
