import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Project } from "@pecore/schemas";
import type { Accounts, JobView } from "@pecore/schemas";
import type { ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { pageWidth, pageStyles as ui } from "../ds/page";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { ToastProvider, ToastViewport } from "../ds/overlay";
import { ProjectPage } from "./ProjectPage";
import { WorkflowEditor } from "./WorkflowEditor";

const api = vi.hoisted(() => ({ call: vi.fn() }));
const live = vi.hoisted(() => ({ connected: true }));
vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => live.connected, onLive: () => () => undefined, useLive: () => undefined }));

function ToastTestProviders({ children }: { children: ReactNode }) {
  return <ToastProvider><ViewHistoryProvider>{children}</ViewHistoryProvider><ToastViewport /></ToastProvider>;
}

afterEach(() => {
  cleanup();
  live.connected = true;
});

it("restores the project's tab and expanded variable on Forward", async () => {
  const project = Project.parse({ id: "garden", name: "Garden", repo: null, variables: { tools: { editor: "Helix" } } });
  const view = { id: "garden", project, creating: false, errors: [] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/", element: <h1>Factory</h1> },
    { path: "/projects/:id", element: <ProjectPage /> },
  ]);
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  await act(() => router.navigate("/projects/garden"));
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Variables" }));
  const details = () => screen.getByText("1 keys").closest("details")!;
  await user.click(await screen.findByText("1 keys"));
  fireEvent(details(), new Event("toggle"));
  expect(details().open).toBe(true);

  await act(() => router.navigate(-1));
  await act(() => router.navigate(1));
  expect(await screen.findByRole("tabpanel", { name: "Variables" })).toBeTruthy();
  await screen.findByText("1 keys");
  expect(details().open).toBe(true);
});

it("labels every account in project Settings with one format", async () => {
  const project = Project.parse({
    id: "garden", name: "Garden",
    repo: { url: "https://github.com/alice/garden.git", account: "gh-alice" },
    tracker: { provider: "jira", account: "atlassian" },
  });
  const view = { id: "garden", project, creating: false, errors: [] };
  const accounts: Accounts = { accounts: [
    { id: "gh-alice", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "alice", author: { name: "Alice", email: "alice@example.test" } },
    { id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "alice@example.test", site: "acme.atlassian.net" },
    { id: "linear", kind: "service", service: "Linear", tool: "linear", user: "alice@example.test @ Acme" },
  ] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getActiveJira") return { site: "acme.atlassian.net", account: { id: "jira-alice", kind: "service", service: "Jira", tool: "acli", user: "alice@example.test" } };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Settings" }));
  await screen.findByRole("region", { name: "General" });
  await user.click(screen.getByRole("combobox", { name: "Tracker account" }));
  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
    "Use repository account",
    "GitHub · CLI · alice · github.com",
    "Jira · MCP · alice@example.test · acme.atlassian.net",
    "Linear · MCP · alice@example.test · Acme",
    "Jira · CLI · active login · acme.atlassian.net",
  ]);
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("combobox", { name: "Forge account" }));
  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["GitHub · CLI · alice · github.com"]);
});

it("leaves disabled accounts out of the project pickers", async () => {
  const project = Project.parse({
    id: "garden", name: "Garden",
    repo: { url: "https://github.com/alice/garden.git", account: "gh-alice" },
    tracker: { provider: "github", account: "gh-alice" },
  });
  const view = { id: "garden", project, creating: false, errors: [] };
  const accounts: Accounts = { accounts: [
    { id: "gh-alice", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "alice", author: { name: "Alice", email: "alice@example.test" } },
    { id: "gh-bob", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "bob", author: { name: "Bob", email: "bob@example.test" }, enabled: false },
    { id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "alice@example.test", site: "acme.atlassian.net" },
    { id: "linear", kind: "service", service: "Linear", tool: "linear", user: "alice@example.test @ Acme", enabled: false },
  ] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getActiveJira") return null;
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Settings" }));
  await screen.findByRole("region", { name: "General" });
  await user.click(screen.getByRole("combobox", { name: "Tracker account" }));
  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
    "Use repository account",
    "GitHub · CLI · alice · github.com",
    "Jira · MCP · alice@example.test · acme.atlassian.net",
  ]);
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("combobox", { name: "Forge account" }));
  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["GitHub · CLI · alice · github.com"]);
});

it("offers the active Jira login only when the CLI is logged in", async () => {
  const project = Project.parse({
    id: "garden", name: "Garden",
    repo: { url: "https://github.com/alice/garden.git", account: "gh-alice" },
    tracker: { provider: "jira", account: "active-jira" },
  });
  const view = { id: "garden", project, creating: false, errors: [] };
  const accounts: Accounts = { accounts: [
    { id: "gh-alice", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "alice", author: { name: "Alice", email: "alice@example.test" } },
    { id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "alice@example.test", site: "acme.atlassian.net" },
  ] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getActiveJira") return null;
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Settings" }));
  await screen.findByRole("region", { name: "General" });
  await user.click(screen.getByRole("combobox", { name: "Tracker account" }));
  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
    "Use repository account",
    "GitHub · CLI · alice · github.com",
    "Jira · MCP · alice@example.test · acme.atlassian.net",
    "Account unavailable",
  ]);
});

it("hides the Saved toast three seconds after saving project settings", async () => {
  const project = Project.parse({ id: "garden", name: "Garden", repo: null });
  const view = { id: "garden", project, creating: false, errors: [] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts-v1" };
    if (route === "getActiveJira") return null;
    if (route === "saveDefinition") return { sha256: "project-saved" };
    throw new Error(`Unexpected route ${route}`);
  });
  const timers: (() => void)[] = [];
  const original = window.setTimeout;
  const timeout = vi.spyOn(window, "setTimeout").mockImplementation((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
    if (delay === 3000 && typeof handler === "function") {
      timers.push(() => handler(...args));
      return 0;
    }
    return original(handler, delay, ...args);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ToastTestProviders });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Settings" }));
  const name = await screen.findByRole("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "Garden 2");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Saved")).toBeTruthy();
  expect(timers).toHaveLength(1);
  act(() => timers[0]!());
  await waitFor(() => expect(screen.queryByText("Saved")).toBeNull());
  timeout.mockRestore();
});

it("keeps an unfinished creation on the page with a resume action", async () => {
  const project = Project.parse({ id: "garden", name: "Garden", repo: null });
  const view = { id: "garden", project, creating: true, errors: [] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ToastTestProviders });
  expect(await screen.findByText("This project was not fully created.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Resume creation" })).toBeTruthy();
  expect(screen.queryByRole("tab", { name: "Jobs" })).toBeNull();
  expect(screen.queryByText("Project not fully created")).toBeNull();
});

it("shows a field's error after Save, never while the field is untouched", async () => {
  const project = Project.parse({ id: "garden", name: "Garden", folder: "/home/alice/garden", repo: null });
  const view = { id: "garden", project, creating: false, errors: [] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts-v1" };
    if (route === "getActiveJira") return null;
    if (route === "saveDefinition") return { sha256: "project-saved" };
    throw new Error(`Unexpected route ${route}`);
  });
  window.pecore = {
    ...window.pecore,
    pickFile: vi.fn().mockResolvedValue("/elsewhere/compose.yml"),
  };
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Settings" }));
  const paths = await screen.findByRole("region", { name: "Paths & Runtime" });
  await user.click(within(paths).getAllByRole("button", { name: "Choose…" })[1]!);
  const message: string = "Choose a file inside /home/alice/garden.";
  await waitFor(() => expect(window.pecore.pickFile).toHaveBeenCalled());
  expect(screen.queryByText(message)).toBeNull();
  const name = within(await screen.findByRole("region", { name: "General" })).getByRole("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "Garden 2");
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  expect(await screen.findByText("Choose a file inside /home/alice/garden.")).toBeTruthy();
});

it("centers fixed-width tab content and keeps the project header and tabs full width", async () => {
  const project = Project.parse({ id: "garden", name: "Garden", repo: null });
  const view = { id: "garden", project, creating: false, errors: [] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    if (route === "listDefinitions") return [];
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts-v1" };
    if (route === "getActiveJira") return null;
    if (route === "getChatAgentSettings") return { value: { id: "pm-garden", kind: "pm", name: "Aura", color: "amber", cardId: "default" }, sha256: "pm" };
    if (route === "getAgents") return { value: { agents: [] }, sha256: "agents" };
    if (route === "getAgentContext") return { content: "", sha256: "context" };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  const header = (await screen.findByRole("heading", { name: "Garden" })).closest<HTMLElement>(`.${ui.pageInner}`)!;
  expect(header.style.maxWidth).toBe("");
  expect(screen.getByRole("tablist").closest(`.${ui.pageInner}`)).toBe(header);
  for (const name of ["Settings", "Variables", "Workflows", "PM"]) {
    await user.click(screen.getByRole("tab", { name }));
    const panel = await screen.findByRole("tabpanel", { name });
    expect(panel.querySelector<HTMLElement>(`.${ui.pageInner}`)!.style.maxWidth).toBe(`${pageWidth}px`);
  }
  for (const name of ["Jobs", "Knowledge"]) {
    await user.click(screen.getByRole("tab", { name }));
    const panel = await screen.findByRole("tabpanel", { name });
    expect(panel.querySelector(`.${ui.pageInner}`)).toBeNull();
  }
});

it("groups project Settings into panels with the ID and base branch chips", async () => {
  const project = Project.parse({ id: "garden", name: "Garden", baseBranch: "dev", repo: null });
  const view = { id: "garden", project, creating: false, errors: [] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts-v1" };
    if (route === "getActiveJira") return null;
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Settings" }));

  const general = await screen.findByRole("region", { name: "General" });
  const source = screen.getByRole("region", { name: "Source & Tracker" });
  const paths = screen.getByRole("region", { name: "Paths & Runtime" });
  const danger = screen.getByRole("region", { name: "Danger Zone" });
  expect(within(general).getByRole("textbox", { name: "Name" })).toBeTruthy();
  expect(within(general).getByRole("textbox", { name: "Base branch" })).toBeTruthy();
  expect(within(source).getByRole("button", { name: "Local only" })).toBeTruthy();
  expect(within(paths).getByRole("textbox", { name: "Folder" })).toBeTruthy();
  expect(within(paths).getByRole("textbox", { name: "Services compose file" })).toBeTruthy();
  expect(screen.queryByText("ID: garden")).toBeNull();
  expect(screen.getByText("Delete Garden and its folder on this computer. The remote repository stays.")).toBeTruthy();
  const branch = screen.getByText("dev");
  expect(branch.querySelector("svg")).toBeTruthy();
  expect(within(danger).getByRole("button", { name: "Delete project" })).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Delete project" })).toHaveLength(1);
});

it("chooses the repository type with a segmented control", async () => {
  const project = Project.parse({ id: "garden", name: "Garden", repo: null });
  const view = { id: "garden", project, creating: false, errors: [] };
  const accounts: Accounts = { accounts: [
    { id: "gh-alice", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "alice", author: { name: "Alice", email: "alice@example.test" } },
  ] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getActiveJira") return null;
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Settings" }));
  const local = await screen.findByRole("button", { name: "Local only" });
  const remote = screen.getByRole("button", { name: "Existing remote repository" });
  expect(local.querySelector("svg")).toBeTruthy();
  expect(remote.querySelector("svg")).toBeTruthy();
  expect(local.getAttribute("aria-pressed")).toBe("true");
  expect(screen.queryByRole("combobox", { name: "Forge account" })).toBeNull();
  await user.click(remote);
  expect(local.getAttribute("aria-pressed")).toBe("false");
  expect(remote.getAttribute("aria-pressed")).toBe("true");
  expect(await screen.findByRole("combobox", { name: "Forge account" })).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "Repository URL" })).toBeTruthy();
});

it("reverts project Settings changes when Discard is chosen", async () => {
  const project = Project.parse({ id: "garden", name: "Garden", repo: null });
  const view = { id: "garden", project, creating: false, errors: [] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts-v1" };
    if (route === "getActiveJira") return null;
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Settings" }));
  const name = await screen.findByRole("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "Garden 2");
  expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
  await user.click(screen.getByRole("button", { name: "Discard" }));
  await waitFor(() => expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Garden"));
  expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
});

it("disables project deletion and says why while a job runs", async () => {
  const project = Project.parse({ id: "garden", name: "Garden", repo: null });
  const view = { id: "garden", project, creating: false, errors: [] };
  const job: JobView = {
    id: "job-1", title: "Fix login", projectId: "garden", workflow: "feature", state: "running", waitingReason: null,
    failureReason: null, parentJobId: null, baseBranch: "main", base: null, target: "main", branch: "factory/job-1",
    archived: false, mergedAt: null, createdAt: 1, updatedAt: 2,
  };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [job];
    if (route === "getJob") return { job, nodeRuns: [] };
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts-v1" };
    if (route === "getActiveJira") return null;
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Settings" }));
  const danger = await screen.findByRole("region", { name: "Danger Zone" });
  await within(danger).findByText("Stop the running jobs, in the Jobs tab, before deleting this project.");
  expect((within(danger).getByRole("button", { name: "Delete project" }) as HTMLButtonElement).disabled).toBe(true);
});

it("shows a jobs error and disables project deletion", async () => {
  const project = Project.parse({ id: "garden", name: "Garden", repo: null });
  const view = { id: "garden", project, creating: false, errors: [] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") throw new Error("The project's jobs could not be read.");
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts-v1" };
    if (route === "getActiveJira") return null;
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Settings" }));
  const danger = await screen.findByRole("region", { name: "Danger Zone" });
  expect(await within(danger).findByText("The project's jobs could not be read.")).toBeTruthy();
  expect((within(danger).getByRole("button", { name: "Delete project" }) as HTMLButtonElement).disabled).toBe(true);
});

it("orders the project Settings panels with the Danger Zone last", async () => {
  const project = Project.parse({ id: "garden", name: "Garden", repo: null });
  const view = { id: "garden", project, creating: false, errors: [] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts-v1" };
    if (route === "getActiveJira") return null;
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Settings" }));
  const form = (await screen.findByRole("textbox", { name: "Name" })).closest("form")!;
  expect(within(form).getAllByRole("region").map((panel) => panel.querySelector("h2")?.textContent)).toEqual([
    "General", "Source & Tracker", "Paths & Runtime", "Danger Zone",
  ]);
});

it("disables the repository choice and its label while disconnected", async () => {
  live.connected = false;
  const project = Project.parse({ id: "garden", name: "Garden", repo: null });
  const view = { id: "garden", project, creating: false, errors: [] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts-v1" };
    if (route === "getActiveJira") return null;
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Settings" }));
  const local = await screen.findByRole("button", { name: "Local only" });
  expect((local as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Existing remote repository" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText("Repository").getAttribute("data-disabled")).toBe("");
});

it("offers a login for the project's remote host when no account covers it", async () => {
  const project = Project.parse({ id: "garden", name: "Garden", repo: { url: "https://github.com/alice/garden.git", account: "gh-missing" } });
  const view = { id: "garden", project, forge: { host: "github.com", forge: "github", tool: "gh", account: null, state: "not_checked", enabled: true, login: true }, creating: false, errors: [] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts-v1" };
    if (route === "getActiveJira") return null;
    if (route === "startForgeLogin") return { loginId: "tool:gh-github-com", account: "gh-github-com" };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  expect(await screen.findByText("Log in to github.com")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Log in" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startForgeLogin", { body: { host: "github.com" } }));
});

it("deletes the project from the Danger Zone", async () => {
  const project = Project.parse({ id: "garden", name: "Garden", repo: null });
  const view = { id: "garden", project, creating: false, errors: [] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts-v1" };
    if (route === "getActiveJira") return null;
    if (route === "deleteProject") return undefined;
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects", element: <h1>Projects</h1> },
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Settings" }));
  const danger = await screen.findByRole("region", { name: "Danger Zone" });
  await user.click(within(danger).getByRole("button", { name: "Delete project" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("Delete Garden?")).toBeTruthy();
  expect(within(dialog).getByText("This project has no folder on this computer.")).toBeTruthy();
  const confirm = within(dialog).getByRole("button", { name: "Delete project" }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  await user.type(within(dialog).getByRole("textbox", { name: "Type Garden to confirm" }), "Garden");
  expect(confirm.disabled).toBe(false);
  await user.click(confirm);
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("deleteProject", { params: { id: "garden" }, body: { confirmName: "Garden" } }));
  expect(await screen.findByRole("heading", { name: "Projects" })).toBeTruthy();
});

it("names the folder and warns that a local-only project's code will be lost", async () => {
  const folder: string = "/home/alice/garden";
  const project = Project.parse({ id: "garden", name: "Garden", repo: null, folder });
  const view = { id: "garden", project, creating: false, errors: [] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts-v1" };
    if (route === "getActiveJira") return null;
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Settings" }));
  const danger = await screen.findByRole("region", { name: "Danger Zone" });
  await user.click(within(danger).getByRole("button", { name: "Delete project" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText(folder)).toBeTruthy();
  expect(within(dialog).getByText(`The code in ${folder} exists only there and will be lost.`)).toBeTruthy();
  expect((within(dialog).getByRole("button", { name: "Delete project" }) as HTMLButtonElement).disabled).toBe(true);
  await user.type(within(dialog).getByRole("textbox", { name: "Type Garden to confirm" }), "Garden");
  expect((within(dialog).getByRole("button", { name: "Delete project" }) as HTMLButtonElement).disabled).toBe(false);
});

it("deletes a project with a remote without asking for the project name", async () => {
  const folder: string = "/home/alice/garden";
  const project = Project.parse({ id: "garden", name: "Garden", repo: { url: "https://github.com/alice/garden.git", account: "gh-alice" }, folder });
  const view = { id: "garden", project, creating: false, errors: [] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts-v1" };
    if (route === "getActiveJira") return null;
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Settings" }));
  const danger = await screen.findByRole("region", { name: "Danger Zone" });
  await user.click(within(danger).getByRole("button", { name: "Delete project" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText(folder)).toBeTruthy();
  expect(within(dialog).queryByRole("textbox")).toBeNull();
  expect((within(dialog).getByRole("button", { name: "Delete project" }) as HTMLButtonElement).disabled).toBe(false);
});

it("shows the project's workflows and returns to the Workflows tab from the editor", async () => {
  const project = Project.parse({ id: "garden", name: "Garden", repo: null, workflows: ["feature"] });
  const view = { id: "garden", project, creating: false, errors: [] };
  const workflow = { name: "feature", title: "Feature to PR", description: "Delivers a feature", nodes: {}, edges: [], ends: [] };
  api.call.mockImplementation(async (route: string, input?: { query?: { dir: string }; params?: { path: string } }) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "listDefinitions") {
      if (input?.query?.dir === "projects/garden/workflows") {
        return [{ path: "projects/garden/workflows/feature.json", sha256: "feature", value: workflow, errors: [] }];
      }
      return [];
    }
    if (route === "getDefinition") {
      if (input?.params?.path === "projects/garden/workflows/feature.json") return { content: JSON.stringify(workflow), sha256: "feature" };
      return { content: JSON.stringify(project), sha256: "project-start" };
    }
    if (route === "getAgents") return { value: { agents: [] } };
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
    { path: "/edit/workflow/*", element: <WorkflowEditor /> },
  ], { initialEntries: ["/projects/garden?tab=workflows"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();

  const tab = await screen.findByRole("tab", { name: "Workflows" });
  expect(tab.getAttribute("aria-selected")).toBe("true");
  await user.click(await screen.findByRole("link", { name: "Feature to PR" }));
  await screen.findByRole("heading", { name: "Feature to PR", level: 1 });
  await user.click(screen.getByRole("link", { name: "Back to workflows" }));

  await screen.findByRole("heading", { name: "Garden", level: 1 });
  expect((await screen.findByRole("tab", { name: "Workflows" })).getAttribute("aria-selected")).toBe("true");
  expect(await screen.findByRole("link", { name: "Feature to PR" })).toBeTruthy();
});

it("preselects the project's only workflow when starting a job", async () => {
  const project = Project.parse({ id: "garden", name: "Garden", repo: null, workflows: ["feature"] });
  const view = { id: "garden", project, creating: false, errors: [] };
  api.call.mockImplementation(async (route: string, input?: { query?: { dir: string } }) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "listDefinitions") {
      if (input?.query?.dir === "projects/garden/workflows") {
        return [{
          path: "projects/garden/workflows/feature.json", sha256: "feature", errors: [],
          value: { name: "feature", title: "Feature to PR", description: "Delivers a feature", nodes: {}, edges: [], ends: [] },
        }];
      }
      return [];
    }
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();

  await user.click(await screen.findByRole("button", { name: "New job" }));
  const dialog = await screen.findByRole("dialog");
  const workflow = within(dialog).getByRole("combobox", { name: "Workflow" });
  expect(workflow.textContent).toContain("Feature to PR");
});

it("shows what the project's forge exposes for pull requests", async () => {
  const project = Project.parse({
    id: "garden", name: "Garden",
    repo: { url: "https://git-codecommit.eu-south-1.amazonaws.com/v1/repos/garden.git", account: "aws-work" },
  });
  const view = {
    id: "garden", project, creating: false, errors: [],
    forge: {
      host: "git-codecommit.eu-south-1.amazonaws.com", forge: "codecommit", tool: "aws", account: "aws-work",
      state: "logged_in", enabled: true, login: false,
      capabilities: { draft: false, review: false, ci: false, retarget: false },
    },
  };
  const accounts: Accounts = { accounts: [
    { id: "aws-work", kind: "forge", forge: "codecommit", tool: "aws", host: "git-codecommit.eu-south-1.amazonaws.com", user: "ada", awsProfile: "work", author: { name: "Ada", email: "ada@example.test" } },
  ] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getProject") return view;
    if (route === "listProjects") return [view];
    if (route === "listJobs") return [];
    if (route === "getDefinition") return { content: JSON.stringify(project), sha256: "project-start" };
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getActiveJira") return null;
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/projects/:id", element: <ProjectPage /> },
  ], { initialEntries: ["/projects/garden"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Settings" }));
  expect(await screen.findByText("always ready, no drafts, change requests unknown, CI unknown, conflicts, comments. Retarget unsupported.")).toBeTruthy();
});
