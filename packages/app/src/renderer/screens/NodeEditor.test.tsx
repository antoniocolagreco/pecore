import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { commandFilesAccessNote, Node } from "@pecore/schemas";
import type { RouteInput } from "@pecore/schemas";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import checkCi from "../../../resources/templates/nodes/check-ci.json";
import { pageWidth, pageStyles as ui } from "../ds/page";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { NodeEditor } from "./NodeEditor";

const api = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => true, onLive: () => () => undefined, useLive: () => undefined, subscribeLog: () => () => undefined }));

afterEach(cleanup);

it("shows where to configure Open PR instead of a disabled editor", async () => {
  const node: Node = Node.parse({
    name: "open-pr", kind: "command", filesAccess: "none", timeoutSec: 120, description: "Uses the configured provider", account: "project.account",
    outcomes: ["success", "failure"], outcomeRules: [{ exitCode: 0, outcome: "success" }, { exitCode: "other", outcome: "failure" }],
  });
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "getDefinition") return { content: JSON.stringify(node), sha256: "node-v1" };
    if (route === "listDefinitions") return [];
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "getActiveNodeTest") return null;
    throw new Error("Unexpected route " + route);
  });
  const router = createMemoryRouter([
    { path: "/edit/node/*", element: <NodeEditor /> },
    { path: "/projects", element: <h1>Projects</h1> },
  ], { initialEntries: ["/edit/node/templates/nodes/open-pr.json"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  expect(await screen.findByText(/Connect a repository and select a Git hosting account/)).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Open PR" }).closest<HTMLElement>(`.${ui.pageInner}`)!.style.maxWidth).toBe(`${pageWidth}px`);
  expect(screen.getByRole("tab", { name: "Edit" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole<HTMLAnchorElement>("link", { name: "Git hosting settings" }).getAttribute("href")).toBe("/settings?section=accounts");
  expect(screen.queryByRole("textbox", { name: "Description" })).toBeNull();
  expect(screen.queryByRole("group", { name: "Repository script" })).toBeNull();
  expect(screen.queryByRole("combobox", { name: "Account Access" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  const user = userEvent.setup();
  await user.click(screen.getByRole("tab", { name: "Test" }));
  const testPanel: HTMLElement = await screen.findByRole("tabpanel", { name: "Test" });
  expect(within(testPanel).getByText(/Commands with an account can act on real remotes/)).toBeTruthy();
  expect(within(testPanel).queryByRole("button", { name: "Run" })).toBeNull();
  await user.click(screen.getByRole("tab", { name: "Edit" }));
  await user.click(screen.getByRole("link", { name: "Projects" }));
  expect(await screen.findByRole("heading", { name: "Projects" })).toBeTruthy();
});

it("offers only Agent, Command and Human", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "listDefinitions") return [];
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "getActiveNodeTest") return null;
    throw new Error("Unexpected route " + route);
  });
  const router = createMemoryRouter([{ path: "/new", element: <NodeEditor newTemplate /> }], { initialEntries: ["/new"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("combobox", { name: "Kind" }));
  await waitFor(() => expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Agent", "Command", "Human"]));
  await user.click(await screen.findByRole("option", { name: "Command" }));
  const outputs = screen.getAllByRole("combobox", { name: "Output" });
  expect(outputs).toHaveLength(2);
  await user.click(outputs[0]!);
  await waitFor(() => expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["None", "Spec", "Code review", "Code analysis", "Commit SHA", "Pull request", "Feedback", "Log"]));
});

it("sets Tracker access and account on an Agent", async () => {
  const path: string = "templates/nodes/read-jira-mcp.json";
  const node: Node = Node.parse({
    kind: "agent", name: "read-jira-mcp", description: "Read Jira", prompt: "read-jira-mcp.md",
    changesFiles: false, timeoutSec: 120, outcomes: ["success"], agent: { tier: "standard" },
  });
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "getDefinition") return { content: JSON.stringify(node), sha256: "node-v1" };
    if (route === "getAccounts") return { value: { accounts: [{ kind: "service", id: "atlassian", tool: "atlassian", service: "Atlassian", user: "alice@example.test", site: "acme.atlassian.net" }] } };
    if (route === "getActiveJira") return null;
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "getNodeTemplateUsage" || route === "listDefinitions") return [];
    if (route === "saveDefinition") return { sha256: "node-v2" };
    if (route === "getActiveNodeTest") return null;
    throw new Error("Unexpected route " + route);
  });
  const router = createMemoryRouter([{ path: "/edit/node/*", element: <NodeEditor /> }], { initialEntries: ["/edit/node/" + path] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  expect((await screen.findByRole("button", { name: "None" })).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("button", { name: "Write" })).toBeTruthy();
  expect(screen.queryByRole("combobox", { name: "Tracker account" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Read" }));
  await user.click(screen.getByRole("combobox", { name: "Tracker account" }));
  await user.click(await screen.findByRole("option", { name: "Jira · MCP · alice@example.test · acme.atlassian.net" }));
  const save: HTMLButtonElement = screen.getByRole("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  const saved: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(Node.parse(JSON.parse(saved.body.content))).toMatchObject({ tracker: { access: "read", account: "atlassian" } });
});

it("disables Account Access with the security note when protected mode and Files Access read or write", async () => {
  const node: Node = Node.parse({
    name: "status", description: "Read CI status", kind: "command", script: "glab ci status",
    filesAccess: "read", account: "gh-alice", readOnly: true, timeoutSec: 60, outcomes: ["success"],
    outcomeRules: [{ exitCode: 0, outcome: "success" }],
  });
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSettings") return { value: { protectedMode: true }, sha256: "settings-v1" };
    if (route === "getDefinition") return { content: JSON.stringify(node), sha256: "node-v1" };
    if (route === "listDefinitions" || route === "getNodeTemplateUsage") return [];
    if (route === "getAccounts") return { value: { accounts: [{ id: "gh-alice", kind: "forge", forge: "gitlab", host: "gitlab.com", user: "alice" }] } };
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "getActiveNodeTest") return null;
    throw new Error("Unexpected route " + route);
  });
  const router = createMemoryRouter([{ path: "/edit/node/*", element: <NodeEditor /> }], { initialEntries: ["/edit/node/templates/nodes/status.json"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  const access: HTMLElement = await screen.findByRole("group", { name: "Files Access" });
  expect(within(access).getByRole("button", { name: "Read" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByText("Runs in the job's files and cannot change them.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "About Files Access" })).toBeTruthy();
  const account = screen.getByRole<HTMLButtonElement>("combobox", { name: "Account Access" });
  expect(account.disabled || account.getAttribute("aria-disabled") === "true").toBe(true);
  expect(screen.getByText(commandFilesAccessNote)).toBeTruthy();
  await user.type(screen.getByRole("textbox", { name: "Description" }), " in protected mode");
  const save: HTMLButtonElement = screen.getByRole("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(within(access).getByRole("button", { name: "None" }));
  await waitFor(() => expect(account.disabled || account.getAttribute("aria-disabled") === "true").toBe(false));
});

it("shows the saved script before approving it for chat in protected mode", async () => {
  const node: Node = Node.parse({
    kind: "command", filesAccess: "none", timeoutSec: 120, name: "publish", description: "Publish work", account: "project.account",
    script: "git status", outcomes: ["done"], outcomeRules: [{ exitCode: 0, outcome: "done" }],
  });
  const path: string = "templates/nodes/publish.json";
  const hash: string = "a".repeat(64);
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "getDefinition") return { content: JSON.stringify(node), sha256: "node-v1", chatApproval: { approved: false, hash, checks: {} } };
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "getAccounts") return { value: { accounts: [] } };
    if (route === "getNodeTemplateUsage" || route === "listDefinitions") return [];
    if (route === "approveChatNode") return { ok: true };
    if (route === "getActiveNodeTest") return null;
    throw new Error("Unexpected route " + route);
  });
  const router = createMemoryRouter([{ path: "/edit/node/*", element: <NodeEditor /> }], { initialEntries: ["/edit/node/" + path] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  expect(await screen.findByText(/To approve/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Approve" }));
  const dialog: HTMLElement = await screen.findByRole("dialog", { name: "Approve script for chat?" });
  expect(dialog.querySelector(".cm-content")?.textContent).toBe("git status");
  await user.click(within(dialog).getByRole("button", { name: "Approve script" }));
  await waitFor(() => expect(screen.queryByText(/To approve/)).toBeNull());
  expect(api.call).toHaveBeenCalledWith("approveChatNode", { params: { path }, body: { hash } });
});

it("edits a Command's Files Access with no selected account", async () => {
  const node: Node = Node.parse({
    name: "publish", description: "Publish a result", kind: "command", script: "fixture-cli publish",
    filesAccess: "write", timeoutSec: 60, outcomes: ["done"], outcomeRules: [{ exitCode: 0, outcome: "done" }],
  });
  const path: string = "templates/nodes/publish.json";
  api.call.mockImplementation(async (route: string, input?: RouteInput<"validateDefinition">) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "listDefinitions") return [];
    if (route === "getDefinition") return { content: JSON.stringify(node), sha256: "node-v1" };
    if (route === "validateDefinition") {
      const parsed = Node.safeParse(JSON.parse(input?.body.content ?? ""));
      return { errors: parsed.success ? [] : parsed.error.issues.map(({ path, message }) => ({ path: path.join("."), message })), warnings: [] };
    }
    if (route === "saveDefinition") return { sha256: "node-v2" };
    if (route === "getActiveNodeTest") return null;
    if (route === "getAccounts") return { value: { accounts: [] } };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/node/*", element: <NodeEditor /> }], { initialEntries: [`/edit/node/${path}`] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  const access: HTMLElement = await screen.findByRole("group", { name: "Files Access" });
  expect(within(access).getByRole("button", { name: "Write" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByText("Runs in the job's files and may change them. Later nodes receive the edits.")).toBeTruthy();
  expect(screen.queryByRole("switch", { name: "Can edit files" })).toBeNull();
  expect(screen.queryByRole("switch", { name: "Use source control credentials" })).toBeNull();
  expect(screen.getByRole("combobox", { name: "Account Access" }).textContent).toBe("None");
  expect(screen.queryByRole("textbox", { name: "Check command" })).toBeNull();
  const save: HTMLButtonElement = screen.getByRole("button", { name: "Save" });
  await user.click(within(access).getByRole("button", { name: "Read" }));
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  const saved: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(Node.parse(JSON.parse(saved.body.content))).toMatchObject({
    kind: "command", filesAccess: "read", script: "fixture-cli publish",
  });
});


it("forces Allow writes on for a Command with Files Access Write and an account", async () => {
  const node: Node = Node.parse({
    name: "publish", description: "Publish a result", kind: "command", script: "fixture-cli publish",
    filesAccess: "write", timeoutSec: 60, outcomes: ["done"], outcomeRules: [{ exitCode: 0, outcome: "done" }],
  });
  const path: string = "templates/nodes/publish.json";
  api.call.mockImplementation(async (route: string, input?: RouteInput<"validateDefinition">) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "listDefinitions") return [];
    if (route === "getDefinition") return { content: JSON.stringify(node), sha256: "node-v1" };
    if (route === "validateDefinition") {
      const parsed = Node.safeParse(JSON.parse(input?.body.content ?? ""));
      return { errors: parsed.success ? [] : parsed.error.issues.map(({ path, message }) => ({ path: path.join("."), message })), warnings: [] };
    }
    if (route === "saveDefinition") return { sha256: "node-v2" };
    if (route === "getActiveNodeTest") return null;
    if (route === "getAccounts") return { value: { accounts: [{ id: "gh-alice", kind: "forge", forge: "github", host: "github.com", user: "alice" }] } };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/node/*", element: <NodeEditor /> }], { initialEntries: [`/edit/node/${path}`] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("combobox", { name: "Account Access" }));
  await user.click(await screen.findByRole("option", { name: "GitHub · CLI · alice · github.com" }));
  const allowWrites = screen.getByRole<HTMLButtonElement>("switch", { name: "Allow writes" });
  expect(allowWrites.getAttribute("aria-checked")).toBe("true");
  expect(allowWrites.disabled || allowWrites.getAttribute("aria-disabled") === "true").toBe(true);
  expect(screen.getByText("On: Files Access Write always asks before each chat run.")).toBeTruthy();
  const save: HTMLButtonElement = screen.getByRole("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  const saved: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(Node.parse(JSON.parse(saved.body.content))).toMatchObject({
    kind: "command", account: "gh-alice", filesAccess: "write",
  });
  expect(JSON.parse(saved.body.content)).not.toHaveProperty("readOnly");
});

it("keeps Allow writes off after Files Access goes Read, Write and back to Read", async () => {
  const node: Node = Node.parse({
    name: "status", description: "Read CI status", kind: "command", script: "glab ci status",
    filesAccess: "read", account: "gh-alice", readOnly: true, timeoutSec: 60, outcomes: ["success"],
    outcomeRules: [{ exitCode: 0, outcome: "success" }],
  });
  const path: string = "templates/nodes/status.json";
  api.call.mockImplementation(async (route: string, input?: RouteInput<"validateDefinition">) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "getDefinition") return { content: JSON.stringify(node), sha256: "node-v1" };
    if (route === "listDefinitions" || route === "getNodeTemplateUsage") return [];
    if (route === "getAccounts") return { value: { accounts: [{ id: "gh-alice", kind: "forge", forge: "gitlab", host: "gitlab.com", user: "alice" }] } };
    if (route === "validateDefinition") {
      const parsed = Node.safeParse(JSON.parse(input?.body.content ?? ""));
      return { errors: parsed.success ? [] : parsed.error.issues.map(({ path, message }) => ({ path: path.join("."), message })), warnings: [] };
    }
    if (route === "saveDefinition") return { sha256: "node-v2" };
    if (route === "getActiveNodeTest") return null;
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/node/*", element: <NodeEditor /> }], { initialEntries: [`/edit/node/${path}`] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  const access: HTMLElement = await screen.findByRole("group", { name: "Files Access" });
  const allowWrites = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>("switch", { name: "Allow writes" });
  expect(allowWrites().getAttribute("aria-checked")).toBe("false");
  await user.click(within(access).getByRole("button", { name: "Write" }));
  expect(allowWrites().getAttribute("aria-checked")).toBe("true");
  await user.click(within(access).getByRole("button", { name: "Read" }));
  expect(allowWrites().getAttribute("aria-checked")).toBe("false");
  await user.type(screen.getByRole("textbox", { name: "Description" }), " checked");
  const save: HTMLButtonElement = screen.getByRole("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  const saved: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(Node.parse(JSON.parse(saved.body.content))).toMatchObject({ description: "Read CI status checked", filesAccess: "read", readOnly: true });
});

it("creates a Command with an optional Git hosting account", async () => {
  api.call.mockImplementation(async (route: string, input?: RouteInput<"validateDefinition"> | RouteInput<"saveDefinition">) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "listDefinitions") return [];
    if (route === "validateDefinition") {
      const parsed = Node.safeParse(JSON.parse(input?.body.content ?? ""));
      return { errors: parsed.success ? [] : parsed.error.issues.map(({ path, message }) => ({ path: path.join("."), message })), warnings: [] };
    }
    if (route === "getAccounts") return { value: { accounts: [
      { id: "gh-alice", kind: "forge", forge: "github", host: "github.com", user: "alice" },
      { id: "gh-bob", kind: "forge", forge: "github", host: "github.com", user: "bob", enabled: false },
    ] } };
    if (route === "saveDefinition") return { sha256: "tracker-v1" };
    if (route === "getActiveNodeTest") return null;
    if (route === "getAccounts") return { value: { accounts: [] } };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/templates/nodes/new", element: <NodeEditor newTemplate /> },
    { path: "/edit/node/*", element: <span>Saved node</span> },
  ], { initialEntries: ["/templates/nodes/new"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.type(await screen.findByRole("textbox", { name: "Name" }), "issue-tracker");
  await user.click(screen.getByRole("combobox", { name: "Kind" }));
  expect(screen.queryByRole("option", { name: "Tracker" })).toBeNull();
  expect(screen.queryByRole("option", { name: "Repository" })).toBeNull();
  await user.click(await screen.findByRole("option", { name: "Command" }));
  await user.type(screen.getByRole("textbox", { name: "Description" }), "Read test issues");
  const script = screen.getByRole("group", { name: "Script" }).querySelector<HTMLElement>(".cm-content")!;
  await user.click(script);
  await user.paste("echo checked");
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(false));
  await user.click(screen.getByRole("combobox", { name: "Account Access" }));
  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["None", "Project account", "GitHub · CLI · alice · github.com"]);
  await user.click(await screen.findByRole("option", { name: "GitHub · CLI · alice · github.com" }));
  expect(screen.getByRole("switch", { name: "Allow writes" }).getAttribute("aria-checked")).toBe("false");
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  await screen.findByText("Saved node");
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("saveDefinition", {
    params: { path: "templates/nodes/issue-tracker.json" }, body: { content: expect.any(String), baseSha256: null },
  }));
  const saved: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(Node.parse(JSON.parse(saved.body.content))).toMatchObject({
    kind: "command", account: "gh-alice", script: "echo checked", filesAccess: "read", readOnly: true,
  });
});

it("saves the Check CI names exactly as separate entries", async () => {
  const path: string = "templates/nodes/check-ci.json";
  api.call.mockImplementation(async (route: string, input?: RouteInput<"validateDefinition">) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "getDefinition") return { content: JSON.stringify(checkCi), sha256: "node-v1" };
    if (route === "validateDefinition") {
      const parsed = Node.safeParse(JSON.parse(input?.body.content ?? ""));
      return { errors: parsed.success ? [] : parsed.error.issues, warnings: [] };
    }
    if (route === "getAccounts") return { value: { accounts: [] } };
    if (route === "listDefinitions" || route === "getNodeTemplateUsage") return [];
    if (route === "getActiveNodeTest") return null;
    if (route === "saveDefinition") return { sha256: "node-v2" };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/node/*", element: <NodeEditor /> }], { initialEntries: ["/edit/node/" + path] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  expect((await screen.findByRole("combobox", { name: "Account Access" })).textContent).toBe("Project account");
  const names: HTMLElement = screen.getByRole("textbox", { name: "Checks" });
  await user.type(names, "unit, linux{Enter}lint");
  const save: HTMLButtonElement = screen.getByRole("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  const saved: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(Node.parse(JSON.parse(saved.body.content))).toMatchObject({
    kind: "command", account: "project.account", wait: { intervalSec: 30 },
    params: { properties: { checks: { default: ["unit, linux", "lint"] } } },
  });
});

it("creates a Command with one script editor and no script name", async () => {
  api.call.mockImplementation(async (route: string, input?: RouteInput<"validateDefinition"> | RouteInput<"saveDefinition">) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "listDefinitions") return [];
    if (route === "validateDefinition") {
      const parsed = Node.safeParse(JSON.parse(input?.body.content ?? ""));
      return { errors: parsed.success ? [] : parsed.error.issues.map(({ path, message }) => ({ path: path.join("."), message })), warnings: [] };
    }
    if (route === "saveDefinition") return { sha256: "command-v1" };
    if (route === "getActiveNodeTest") return null;
    if (route === "getAccounts") return { value: { accounts: [] } };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/templates/nodes/new", element: <NodeEditor newTemplate /> },
    { path: "/edit/node/*", element: <span>Saved node</span> },
  ], { initialEntries: ["/templates/nodes/new"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.type(await screen.findByRole("textbox", { name: "Name" }), "lint");
  await user.click(screen.getByRole("combobox", { name: "Kind" }));
  await user.click(await screen.findByRole("option", { name: "Command" }));
  await user.type(screen.getByRole("textbox", { name: "Description" }), "Run ESLint");
  expect(screen.queryByRole("textbox", { name: "Script name" })).toBeNull();
  expect(screen.queryByRole("group", { name: "Repository script" })).toBeNull();
  const script = screen.getByRole("group", { name: "Script" }).querySelector<HTMLElement>(".cm-content")!;
  await user.click(script);
  await user.paste("npx eslint .");
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  await screen.findByText("Saved node");
  const saved: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(Node.parse(JSON.parse(saved.body.content))).toMatchObject({ kind: "command", script: "npx eslint ." });
});

it("checks a test input against its artifact type", async () => {
  const node: Node = Node.parse({
    name: "read-spec", description: "Read a spec", kind: "command", script: "cat", inputs: ["spec"],
    filesAccess: "read", timeoutSec: 60, outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
  });
  const path: string = "templates/nodes/read-spec.json";
  api.call.mockImplementation(async (route: string, input?: RouteInput<"validateDefinition">) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "listDefinitions") return [];
    if (route === "getDefinition") return { content: JSON.stringify(node), sha256: "node-v1" };
    if (route === "validateDefinition") {
      const parsed = Node.safeParse(JSON.parse(input?.body.content ?? ""));
      return { errors: parsed.success ? [] : parsed.error.issues.map(({ path, message }) => ({ path: path.join("."), message })), warnings: [] };
    }
    if (route === "getActiveNodeTest") return null;
    if (route === "getAccounts") return { value: { accounts: [] } };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/node/*", element: <NodeEditor /> }], { initialEntries: [`/edit/node/${path}`] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Test" }));
  const input: HTMLElement = await screen.findByRole("textbox", { name: "Spec input (required)" });
  const run: HTMLButtonElement = screen.getByRole<HTMLButtonElement>("button", { name: "Run" });
  expect(run.disabled).toBe(true);
  await user.type(input, "not json");
  expect(screen.queryByText(/Invalid JSON/)).toBeNull();
  await user.tab();
  expect(await screen.findByText(/Invalid JSON/)).toBeTruthy();
  expect(run.disabled).toBe(true);
  await user.clear(input);
  await user.click(input);
  await user.paste('{"feature":"Demo","scenarios":[{"name":"One","given":["a"],"when":"b","then":["c"]}]}');
  await waitFor(() => expect(run.disabled).toBe(false));
});

it("hides a Human test question after the answer", async () => {
  const node: Node = Node.parse({
    name: "decide", description: "Ask the user", kind: "human", interface: "decision", outcomes: ["yes", "no"],
    params: { type: "object", properties: { question: { type: "string", default: "Continue?" } } },
  });
  const path: string = "templates/nodes/decide.json";
  let answered: boolean = false;
  const waiting = {
    id: "node-test-1", state: "waiting", outcome: null, failureReason: null, outputs: [], diff: "", files: [],
    question: {
      kind: "human", text: "Continue?", choices: ["yes", "no"], notes: [],
      inputs: [{ type: "diff", content: "diff --git a/a b/a\n" }],
    },
    error: null, notice: null, startedAt: 1, endedAt: null,
  };
  const completed = {
    ...waiting, state: "completed", outcome: "yes", question: null, endedAt: 2,
  };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "listDefinitions") return [];
    if (route === "getDefinition") return { content: JSON.stringify(node), sha256: "node-v1" };
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "runNodeTest") return { id: "node-test-1" };
    if (route === "getNodeTest") return answered ? completed : waiting;
    if (route === "answerNodeTest") { answered = true; return { ok: true }; }
    if (route === "getLog") return { view: "events", events: [] };
    if (route === "getNodeTemplateUsage") return [];
    if (route === "getActiveNodeTest") return null;
    if (route === "getAccounts") return { value: { accounts: [] } };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/node/*", element: <NodeEditor /> }], { initialEntries: [`/edit/node/${path}`] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Test" }));
  await user.click(await screen.findByRole("button", { name: "Run" }));
  expect(await screen.findByText("Continue?")).toBeTruthy();
  expect(await screen.findByText(/diff --git a\/a b\/a/)).toBeTruthy();
  expect(await screen.findByRole("tab", { name: /Test Waiting/ })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "yes" }));
  await waitFor(() => expect(screen.queryByText("Continue?")).toBeNull());
  expect(screen.queryByText(/diff --git a\/a b\/a/)).toBeNull();
  expect(screen.getByText("Completed")).toBeTruthy();
  expect(await screen.findByRole("tab", { name: "Test" })).toBeTruthy();
});

it("shows a test that is running when the editor opens", async () => {
  const node: Node = Node.parse({
    name: "read", description: "Read a file", kind: "command", script: "cat hello.txt",
    filesAccess: "read", timeoutSec: 30, outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
  });
  const running = {
    id: "node-test-active", state: "running", outcome: null, failureReason: null, outputs: [], diff: "", files: [],
    question: null, error: null, notice: null, startedAt: 1, endedAt: null,
  };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "listDefinitions") return [];
    if (route === "getDefinition") return { content: JSON.stringify(node), sha256: "node-v1" };
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "getActiveNodeTest" || route === "getNodeTest") return running;
    if (route === "getLog") return { view: "events", events: [] };
    if (route === "getNodeTemplateUsage") return [];
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/node/*", element: <NodeEditor /> }], { initialEntries: ["/edit/node/templates/nodes/read.json"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  expect((await screen.findByRole("tab", { name: "Edit" })).getAttribute("aria-selected")).toBe("true");
  expect(await screen.findByRole("tab", { name: /Test Running/ })).toBeTruthy();
  const user = userEvent.setup();
  await user.click(screen.getByRole("tab", { name: /Test Running/ }));
  const run: HTMLButtonElement = screen.getByRole<HTMLButtonElement>("button", { name: "Run" });
  expect(run.disabled).toBe(true);
  expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
});

it("keeps an unsaved edit when switching tabs and tests the draft", async () => {
  const node: Node = Node.parse({
    name: "read", description: "Read a file", kind: "command", script: "cat hello.txt",
    filesAccess: "read", timeoutSec: 30, outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
  });
  const completed = {
    id: "node-test-draft", state: "completed", outcome: "success", failureReason: null, outputs: [], diff: "", files: [],
    question: null, error: null, notice: null, startedAt: 1, endedAt: 2,
  };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "listDefinitions") return [];
    if (route === "getDefinition") return { content: JSON.stringify(node), sha256: "node-v1" };
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "getActiveNodeTest") return null;
    if (route === "getNodeTemplateUsage") return [];
    if (route === "runNodeTest") return { id: "node-test-draft" };
    if (route === "getNodeTest") return completed;
    if (route === "getLog") return { view: "events", events: [] };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/node/*", element: <NodeEditor /> }], { initialEntries: ["/edit/node/templates/nodes/read.json"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  const description: HTMLElement = await screen.findByRole("textbox", { name: "Description" });
  await user.clear(description);
  await user.type(description, "Unsaved description");
  expect(screen.queryByRole("button", { name: "Run" })).toBeNull();
  await user.click(screen.getByRole("tab", { name: "Test" }));
  await user.click(await screen.findByRole("button", { name: "Run" }));
  await waitFor(() => {
    const run: RouteInput<"runNodeTest"> = api.call.mock.calls.findLast(([route]) => route === "runNodeTest")?.[1];
    expect(run.body.node).toMatchObject({ description: "Unsaved description" });
  });
  await user.click(screen.getByRole("tab", { name: "Edit" }));
  expect((screen.getByRole("textbox", { name: "Description" }) as HTMLTextAreaElement).value).toBe("Unsaved description");
});

it("restores the selected tab on Back and Forward", async () => {
  const node: Node = Node.parse({
    name: "read", description: "Read a file", kind: "command", script: "cat hello.txt",
    filesAccess: "read", timeoutSec: 30, outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
  });
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "listDefinitions") return [];
    if (route === "getDefinition") return { content: JSON.stringify(node), sha256: "node-v1" };
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "getActiveNodeTest") return null;
    if (route === "getNodeTemplateUsage") return [];
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/", element: <h1>Factory</h1> },
    { path: "/edit/node/*", element: <NodeEditor /> },
  ]);
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  await act(() => router.navigate("/edit/node/templates/nodes/read.json"));
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Test" }));
  expect(screen.getByRole("tab", { name: "Test" }).getAttribute("aria-selected")).toBe("true");
  await act(() => router.navigate(-1));
  await act(() => router.navigate(1));
  expect(await screen.findByRole("tab", { name: "Test" })).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Test" }).getAttribute("aria-selected")).toBe("true");
});

it("edits the template's agent session and keeps the changesFiles field", async () => {
  const node: Node = Node.parse({
    name: "write-code", description: "Write the change", kind: "agent", prompt: "write-code.md", outcomes: ["done"],
    changesFiles: false, timeoutSec: 60, agent: { tier: "standard" },
  });
  api.call.mockImplementation(async (route: string, input?: RouteInput<"getDefinition">) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "listDefinitions") return [];
    if (route === "getDefinition") return { content: input?.params.path.endsWith(".md") ? "Build the change" : JSON.stringify(node), sha256: "node-v1" };
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "saveDefinition") return { sha256: "node-v2" };
    if (route === "getActiveNodeTest") return null;
    if (route === "getAccounts") return { value: { accounts: [] } };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/node/*", element: <NodeEditor /> }], { initialEntries: ["/edit/node/templates/nodes/write-code.json"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  const session: HTMLElement = await screen.findByRole("combobox", { name: "Agent session" });
  expect(session.textContent).toContain("Job");
  expect(screen.queryByRole("button", { name: "About Description" })).toBeNull();
  expect(screen.queryByRole("button", { name: "About Icon" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "About Agent session" }));
  const help: HTMLElement = await screen.findByRole("dialog", { name: "Agent session" });
  expect(help.textContent).toContain("Job: the agent, while working on this node, uses a session shared across the whole job, in every node it works on. Different agents never share a session.");
  expect(help.textContent).toContain("Node: the agent uses the same session each time it works on this node. The session is not shared outside it.");
  expect(help.textContent).toContain("New: the agent starts a new session every time it works on this node.");
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("checkbox", { name: "Resume session" })).toBeNull();
  await user.click(session);
  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Job", "Node", "New"]);
  await user.click(await screen.findByRole("option", { name: "Node" }));
  await user.click(screen.getByRole("switch", { name: "Can edit files" }));
  await user.click(screen.getByRole("switch", { name: "Repeat while pending" }));
  expect(screen.getByText("At least 600 seconds. Each run of an agent costs tokens.")).toBeTruthy();
  const save: HTMLButtonElement = screen.getByRole("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  const saved: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(JSON.parse(saved.body.content)).toMatchObject({ agentSession: "node", changesFiles: true, wait: { intervalSec: 600, timeoutSec: 1800 } });
});

it("edits a Command wait and maps a pending exit code", async () => {
  const node: Node = Node.parse({
    name: "poll", description: "Poll a condition", kind: "command", script: "true",
    filesAccess: "read", timeoutSec: 30, outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
  });
  const path: string = "templates/nodes/poll.json";
  api.call.mockImplementation(async (route: string, input?: RouteInput<"validateDefinition">) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "listDefinitions") return [];
    if (route === "getDefinition") return { content: JSON.stringify(node), sha256: "node-v1" };
    if (route === "validateDefinition") {
      const parsed = Node.safeParse(JSON.parse(input?.body.content ?? ""));
      return { errors: parsed.success ? [] : parsed.error.issues.map(({ path, message }) => ({ path: path.join("."), message })), warnings: [] };
    }
    if (route === "saveDefinition") return { sha256: "node-v2" };
    if (route === "getNodeTemplateUsage") return [];
    if (route === "getActiveNodeTest") return null;
    if (route === "getAccounts") return { value: { accounts: [] } };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/node/*", element: <NodeEditor /> }], { initialEntries: [`/edit/node/${path}`] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("switch", { name: "Repeat while pending" }));
  expect(screen.getByText("At least 30 seconds.")).toBeTruthy();
  expect(screen.queryByText(/Each agent check costs tokens/)).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Outcomes (comma separated)" })).toBeNull();
  expect(screen.getByRole("group", { name: "Result success" })).toBeTruthy();
  const pending: HTMLElement = screen.getByRole("textbox", { name: "Pending exit code" });
  await user.clear(pending);
  await user.type(pending, "3");
  const save: HTMLButtonElement = screen.getByRole("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  const saved: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(Node.parse(JSON.parse(saved.body.content))).toMatchObject({
    wait: { intervalSec: 30, timeoutSec: 1800 },
    outcomeRules: [{ exitCode: 3, outcome: "pending" }, { exitCode: 0, outcome: "success" }],
  });
});

it("saves Stop after in seconds", async () => {
  const node: Node = Node.parse({
    name: "poll", description: "Poll a condition", kind: "command", script: "true",
    filesAccess: "read", timeoutSec: 30, outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
    wait: { intervalSec: 30, timeoutSec: 60 },
  });
  const path: string = "templates/nodes/poll.json";
  api.call.mockImplementation(async (route: string, input?: RouteInput<"validateDefinition">) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "listDefinitions") return [];
    if (route === "getDefinition") return { content: JSON.stringify(node), sha256: "node-v1" };
    if (route === "validateDefinition") {
      const parsed = Node.safeParse(JSON.parse(input?.body.content ?? ""));
      return { errors: parsed.success ? [] : parsed.error.issues.map(({ path, message }) => ({ path: path.join("."), message })), warnings: [] };
    }
    if (route === "saveDefinition") return { sha256: "node-v2" };
    if (route === "getNodeTemplateUsage") return [];
    if (route === "getActiveNodeTest") return null;
    if (route === "getAccounts") return { value: { accounts: [] } };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/node/*", element: <NodeEditor /> }], { initialEntries: [`/edit/node/${path}`] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  const stopAfter: HTMLElement = await screen.findByRole("textbox", { name: "Stop after" });
  expect((stopAfter as HTMLInputElement).value).toBe("1");
  await user.clear(stopAfter);
  await user.type(stopAfter, "30");
  const save: HTMLButtonElement = screen.getByRole("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  const saved: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(Node.parse(JSON.parse(saved.body.content))).toMatchObject({ wait: { intervalSec: 30, timeoutSec: 1800 } });
});

it("creates a node with a free-text name and a unique file name", async () => {
  api.call.mockImplementation(async (route: string, input?: { query?: { dir: string }; body?: { content: string } }) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "listDefinitions") {
      return input?.query?.dir === "templates/nodes"
        ? [{ path: "templates/nodes/jack-v2.json", sha256: "a".repeat(64), value: { name: "jack-v2" }, errors: [] }]
        : [];
    }
    if (route === "validateDefinition") {
      const parsed = Node.safeParse(JSON.parse(input?.body?.content ?? ""));
      return { errors: parsed.success ? [] : parsed.error.issues.map(({ path, message }) => ({ path: path.join("."), message })), warnings: [] };
    }
    if (route === "saveDefinition") return { sha256: "jack-v1" };
    if (route === "getActiveNodeTest") return null;
    if (route === "getAccounts") return { value: { accounts: [] } };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/templates/nodes/new", element: <NodeEditor newTemplate /> },
    { path: "/edit/node/*", element: <span>Saved node</span> },
  ], { initialEntries: ["/templates/nodes/new"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  const name = await screen.findByRole<HTMLInputElement>("textbox", { name: "Name" });
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("listDefinitions", { query: { dir: "templates/nodes" } }));
  await user.type(name, "Jack !!! (v2)");
  expect(name.value).toBe("Jack !!! (v2)");
  expect(screen.queryByText(/Lowercase letters/)).toBeNull();
  await user.click(screen.getByRole("combobox", { name: "Kind" }));
  await user.click(await screen.findByRole("option", { name: "Command" }));
  expect(name.value).toBe("Jack !!! (v2)");
  await user.type(screen.getByRole("textbox", { name: "Description" }), "Say hello");
  await user.click(screen.getByRole("group", { name: "Script" }).querySelector<HTMLElement>(".cm-content")!);
  await user.paste("echo hello");
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  expect(screen.queryByText(/Use lowercase letters/)).toBeNull();
  await user.click(save);
  await screen.findByText("Saved node");
  const saved: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(saved.params.path).toBe("templates/nodes/jack-v2-2.json");
  expect(Node.parse(JSON.parse(saved.body.content))).toMatchObject({ name: "jack-v2-2", title: "Jack !!! (v2)", kind: "command" });
});

it("asks for a name only when the new node's Name is empty", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "listDefinitions") return [];
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "getActiveNodeTest") return null;
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/new", element: <NodeEditor newTemplate /> }], { initialEntries: ["/new"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  const name = await screen.findByRole<HTMLInputElement>("textbox", { name: "Name" });
  expect(screen.queryByText("Enter a name.")).toBeNull();
  await user.type(name, "Jack");
  await user.click(screen.getByRole("combobox", { name: "Kind" }));
  await user.click(await screen.findByRole("option", { name: "Human" }));
  expect(screen.queryByText("Enter a name.")).toBeNull();
  await user.clear(name);
  expect(screen.queryByText("Enter a name.")).toBeNull();
  await user.tab();
  expect(await screen.findByText("Enter a name.")).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true);
});

it("renames a saved node and keeps its file name", async () => {
  const path: string = "templates/nodes/check-ci.json";
  api.call.mockImplementation(async (route: string, input?: RouteInput<"validateDefinition">) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "getDefinition") return { content: JSON.stringify(checkCi), sha256: "node-v1" };
    if (route === "validateDefinition") {
      const parsed = Node.safeParse(JSON.parse(input?.body.content ?? ""));
      return { errors: parsed.success ? [] : parsed.error.issues.map(({ path, message }) => ({ path: path.join("."), message })), warnings: [] };
    }
    if (route === "getAccounts") return { value: { accounts: [] } };
    if (route === "listDefinitions" || route === "getNodeTemplateUsage") return [];
    if (route === "getActiveNodeTest") return null;
    if (route === "saveDefinition") return { sha256: "node-v2" };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/node/*", element: <NodeEditor /> }], { initialEntries: ["/edit/node/" + path] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  const name = await screen.findByRole<HTMLInputElement>("textbox", { name: "Name" });
  expect(name.value).toBe("Check CI");
  await user.clear(name);
  expect(screen.queryByText("Enter a name.")).toBeNull();
  await user.tab();
  expect(await screen.findByText("Enter a name.")).toBeTruthy();
  await user.type(name, "CI ✅ checks");
  expect(screen.getByRole("heading", { name: "CI ✅ checks" })).toBeTruthy();
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  const saved: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(saved.params.path).toBe(path);
  expect(Node.parse(JSON.parse(saved.body.content))).toMatchObject({ name: "check-ci", title: "CI ✅ checks" });
});
