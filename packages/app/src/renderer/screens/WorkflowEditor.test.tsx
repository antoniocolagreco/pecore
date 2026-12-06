import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Node, Workflow } from "@pecore/schemas";
import type { DefinitionEntry, WorkflowInput, RouteInput } from "@pecore/schemas";
import type { ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import type { Connection } from "@xyflow/react";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { ToastProvider, ToastViewport, TooltipProvider } from "../ds/overlay";
import { WorkflowEditor } from "./WorkflowEditor";
import { workflowEnd, workflowStart } from "./workflowLayout";
import type { WorkflowLink } from "./workflowLayout";

const api = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => true, onLive: () => () => undefined, useLive: () => undefined }));
vi.mock("./WorkflowGraph", () => ({
  WorkflowGraph: ({ steps, onSelect, onConnect, onReconnect, onDelete }: {
    steps: { id: string; label: ReactNode }[];
    onSelect(id: string): void;
    onConnect(connection: Connection): void;
    onReconnect(from: string, outcome: string, to: string): void;
    onDelete(links: WorkflowLink[]): void;
  }) => <>
    <div data-testid="workflow-canvas">{steps.map(({ id, label }) => <div key={id}>{label}</div>)}</div>
    <button type="button" onClick={() => onSelect("review")}>Inspect review</button>
    <button type="button" onClick={() => onSelect("read")}>Inspect read</button>
    <button type="button" onClick={() => onSelect("choose")}>Inspect choose</button>
    <button type="button" onClick={() => onConnect({ source: "read", target: workflowEnd, sourceHandle: "right", targetHandle: "left" })}>Connect read to End</button>
    <button type="button" onClick={() => onConnect({ source: "read", target: "review", sourceHandle: "right", targetHandle: null })}>Connect read to review</button>
    <button type="button" onClick={() => onConnect({ source: "review", target: workflowEnd, sourceHandle: "right", targetHandle: null })}>Connect review to End</button>
    <button type="button" onClick={() => onReconnect("read", "failure", "review")}>Reconnect failure to review</button>
    <button type="button" onClick={() => onReconnect("read", "success", workflowEnd)}>Reconnect success to End</button>
    <button type="button" onClick={() => onReconnect("review", "approved", workflowEnd)}>Reconnect approval to End</button>
    <button type="button" onClick={() => onReconnect(workflowStart, "", "review")}>Reconnect Start to review</button>
    <button type="button" onClick={() => onDelete([{ from: "read", on: "failure", to: "review" }])}>Delete failure</button>
  </>,
}));

function EditorTestProviders({ children }: { children: ReactNode }) {
  return <ToastProvider><ViewHistoryProvider>{children}</ViewHistoryProvider><ToastViewport /></ToastProvider>;
}

afterEach(cleanup);

it("keeps the job request out of Reads from", async () => {
  const template: DefinitionEntry = {
    path: "templates/nodes/review.json", sha256: "node-v1", errors: [], value: { name: "review", kind: "human", outcomes: ["approved"] },
  };
  const workflow: WorkflowInput = {
    name: "request-review", description: "Review the request", start: "review", nodes: { review: { use: "review" } },
    ends: [{ from: "review", on: "approved", result: "succeeded" }],
  };
  api.call.mockClear();
  api.call.mockImplementation(async (route: string, input?: RouteInput<"listDefinitions">) => {
    if (route === "listDefinitions") return input?.query.dir === "templates/nodes" ? [template] : [];
    if (route === "getDefinition") return { content: JSON.stringify(workflow), sha256: "workflow-v1" };
    if (route === "getAgents") return { value: { agents: [] } };
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "saveDefinition") return { sha256: "workflow-v2" };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/edit/workflow/*", element: <WorkflowEditor /> },
    { path: "/edit/node/*", element: <h1>Node opened</h1> },
  ], { initialEntries: ["/edit/workflow/templates/workflows/request-review.json"] });
  render(<RouterProvider router={router} />, { wrapper: EditorTestProviders });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Inspect review" }));
  expect(screen.queryByRole("combobox", { name: "Requires" })).toBeNull();
  await user.click(screen.getByRole("combobox", { name: "Reads from" }));
  expect(screen.queryByRole("option", { name: "Start (job request)" })).toBeNull();
  expect(screen.queryByRole("checkbox", { name: "Optional" })).toBeNull();
  await user.keyboard("{Escape}");
  await user.type(screen.getByRole("searchbox", { name: "Filter nodes" }), "review");
  await user.click(screen.getByRole("link", { name: "Edit definition" }));
  await screen.findByRole("heading", { name: "Node opened" });
  await act(() => router.navigate(-1));
  expect(await screen.findByRole("link", { name: "Edit definition" })).toBeTruthy();
  expect(screen.getByRole("searchbox", { name: "Filter nodes" })).toHaveProperty("value", "review");
});

it("shows the validation sentence for a missing input", async () => {
  const workflow: WorkflowInput = {
    name: "route", description: "Route the inputs", start: "spec",
    nodes: { spec: { use: "review-spec" }, pr: { use: "github-pr", reads: ["spec"] } },
  };
  const message: string = "GitHub PR needs the spec from Review Spec. A path reaches GitHub PR without that output.";
  api.call.mockClear();
  api.call.mockImplementation(async (route: string, input?: RouteInput<"validateDefinition">) => {
    if (route === "listDefinitions") return [];
    if (route === "getDefinition") return { content: JSON.stringify(workflow), sha256: "v1" };
    if (route === "getAgents") return { value: { agents: [] } };
    if (route === "validateDefinition") return {
      errors: JSON.parse(input!.body.content).start ? [{ file: "route.json", path: "nodes.pr.reads", message }] : [], warnings: [],
    };
    if (route === "saveDefinition") return { sha256: "v2" };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/workflow/*", element: <WorkflowEditor /> }], { initialEntries: ["/edit/workflow/templates/workflows/route.json"] });
  render(<RouterProvider router={router} />, { wrapper: EditorTestProviders });
  const toast: HTMLElement = await waitFor(() => {
    const element = document.querySelector<HTMLElement>('[data-type="danger"][role]');
    expect(element).toBeTruthy();
    return element!;
  });
  expect(within(toast).getByText(message)).toBeTruthy();
  expect(screen.queryByText(/nodes\.pr\.reads/)).toBeNull();
});

it("shows every workflow issue in one persistent toast", async () => {
  const workflow: WorkflowInput = {
    name: "route", description: "Change the base branch", start: "spec",
    nodes: { spec: { use: "review-spec" }, pr: { use: "delivery" }, ci: { use: "check-ci" } },
  };
  const first: string = "Delivery needs the spec from Review Spec.";
  const second: string = "Check CI needs the pull request from Delivery.";
  api.call.mockClear();
  api.call.mockImplementation(async (route: string) => {
    if (route === "listDefinitions") return [];
    if (route === "getDefinition") return { content: JSON.stringify(workflow), sha256: "v1" };
    if (route === "getAgents") return { value: { agents: [] } };
    if (route === "validateDefinition") return {
      errors: [
        { file: "route.json", path: "nodes.pr.reads", message: first },
        { file: "route.json", path: "nodes.ci.reads", message: second },
      ], warnings: [],
    };
    if (route === "saveDefinition") return { sha256: "v2" };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/workflow/*", element: <WorkflowEditor /> }], { initialEntries: ["/edit/workflow/templates/workflows/route.json"] });
  render(<RouterProvider router={router} />, { wrapper: EditorTestProviders });
  const toast: HTMLElement = await waitFor(() => {
    const element = document.querySelector<HTMLElement>('[data-type="danger"][role]');
    expect(element).toBeTruthy();
    return element!;
  });
  const description: HTMLElement = within(toast).getByText(first, { exact: false });
  expect(description.textContent).toContain(second);
  expect(document.querySelectorAll('[data-type="danger"][role]')).toHaveLength(1);
});

it("uses one result selection per connection and asks for a job result only for a named path to End", async () => {
  const template: DefinitionEntry = {
    path: "templates/nodes/github-ticket-read.json", sha256: "node-v1", errors: [],
    value: { name: "github-ticket-read", kind: "agent", outcomes: ["success", "failure"] },
  };
  const review: DefinitionEntry = {
    path: "templates/nodes/review.json", sha256: "node-v2", errors: [],
    value: { name: "review", kind: "human", outcomes: ["approved", "changes_requested", "rejected"] },
  };
  const workflow: WorkflowInput = {
    name: "review", description: "Read and review the ticket", start: "read",
    nodes: { read: { use: "github-ticket-read" }, review: { use: "review" } },
    ends: [{ from: "read", on: "success", result: "succeeded" }],
  };
  api.call.mockClear();
  api.call.mockImplementation(async (route: string, input?: RouteInput<"listDefinitions">) => {
    if (route === "listDefinitions") return input?.query.dir === "templates/nodes" ? [template, review] : [];
    if (route === "getDefinition") return { content: JSON.stringify(workflow), sha256: "workflow-v1" };
    if (route === "getAgents") return { value: { agents: [] } };
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "saveDefinition") return { sha256: "workflow-v2" };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/workflow/*", element: <WorkflowEditor /> }], { initialEntries: ["/edit/workflow/templates/workflows/review.json"] });
  render(<RouterProvider router={router} />, { wrapper: EditorTestProviders });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Connect read to End" }));
  await user.click(screen.getByRole("combobox", { name: "Result" }));
  await user.click(await screen.findByRole("option", { name: "Failure" }));
  expect(screen.queryByRole("combobox", { name: "Job result" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Connect" }));
  await user.click(screen.getByRole("button", { name: "Connect read to review" }));
  await user.click(screen.getByRole("combobox", { name: "Result" }));
  await user.click(await screen.findByRole("option", { name: "Success" }));
  expect(screen.queryByRole("combobox", { name: "Job result" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Connect" }));
  await user.click(screen.getByRole("button", { name: "Connect review to End" }));
  await user.click(screen.getByRole("combobox", { name: "Result" }));
  await user.click(await screen.findByRole("option", { name: "Approved" }));
  expect(screen.getByRole("combobox", { name: "Job result" }).textContent).toContain("Success");
  await user.click(screen.getByRole("combobox", { name: "Job result" }));
  await user.click(await screen.findByRole("option", { name: "Not delivered" }));
  await user.click(screen.getByRole("button", { name: "Connect" }));
  const save: HTMLButtonElement = screen.getByRole("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  const request: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(JSON.parse(request.body.content)).toMatchObject({
    edges: [{ from: "read", on: "success", to: "review" }],
    ends: [{ from: "read", on: "failure", result: "failed" }, { from: "review", on: "approved", result: "not_delivered" }],
  });
});

it("inherits, overrides and resets the template's session and saves the assigned agent", async () => {
  const template: DefinitionEntry = {
    path: "templates/nodes/reviewer.json", sha256: "node-v1", errors: [],
    value: { name: "reviewer", kind: "agent", outcomes: ["done"], agentSession: "new" },
  };
  const workflow: WorkflowInput = {
    name: "review", description: "Review the change", start: "review", ends: [{ from: "review", on: "done", result: "succeeded" }],
    nodes: { review: { use: "reviewer" } },
  };
  api.call.mockImplementation(async (route: string, input?: RouteInput<"listDefinitions">) => {
    if (route === "listDefinitions") return input?.query.dir === "templates/nodes" ? [template] : [];
    if (route === "getDefinition") return { content: JSON.stringify(workflow), sha256: "workflow-v1" };
    if (route === "getAgents") return { value: { agents: [{ id: "agent-default", name: "Default Agent" }, { id: "peer", name: "Peer" }] } };
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "saveDefinition") return { sha256: "workflow-v2" };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/workflow/*", element: <WorkflowEditor /> }], { initialEntries: ["/edit/workflow/templates/workflows/review.json"] });
  render(<RouterProvider router={router} />, { wrapper: EditorTestProviders });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Inspect review" }));
  const session: HTMLElement = await screen.findByRole("combobox", { name: "Session" });
  expect(session.textContent).toContain("New");
  expect(screen.getByRole("button", { name: "About Session" })).toBeTruthy();
  await user.click(session);
  await user.click(await screen.findByRole("option", { name: "Node" }));
  expect(session.textContent).toContain("Node");
  await user.click(screen.getByRole("combobox", { name: "Agent" }));
  await user.click(await screen.findByRole("option", { name: "Peer" }));
  const save: HTMLButtonElement = screen.getByRole("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  const override: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(JSON.parse(override.body.content).nodes.review).toMatchObject({ agentSession: "node", agentId: "peer" });

  await user.click(screen.getByRole("button", { name: "Use template session" }));
  expect(session.textContent).toContain("New");
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  const inherited: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(JSON.parse(inherited.body.content).nodes.review).toEqual({ use: "reviewer", agentId: "peer" });
});

it("keeps the outcome when reconnecting Start, steps and End, and saves deletion", async () => {
  const workflow: WorkflowInput = {
    name: "review", description: "Read and review", start: "read",
    nodes: { read: { use: "github-ticket-read" }, review: { use: "review" }, retry: { use: "review" } },
    edges: [{ from: "read", on: "failure", to: "retry", maxRounds: 2 },
      { from: "read", on: "success", to: "review" }, { from: "review", on: "approved", to: "retry" }],
  };
  api.call.mockClear();
  api.call.mockImplementation(async (route: string) => {
    if (route === "listDefinitions") return [];
    if (route === "getDefinition") return { content: JSON.stringify(workflow), sha256: "workflow-v1" };
    if (route === "getAgents") return { value: { agents: [] } };
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "saveDefinition") return { sha256: "workflow-v2" };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/workflow/*", element: <WorkflowEditor /> }], { initialEntries: ["/edit/workflow/templates/workflows/review.json"] });
  render(<RouterProvider router={router} />, { wrapper: EditorTestProviders });
  const user = userEvent.setup();
  await screen.findByRole("button", { name: "Reconnect failure to review" });
  await user.click(screen.getByRole("button", { name: "Reconnect failure to review" }));
  await user.click(screen.getByRole("button", { name: "Reconnect success to End" }));
  await user.click(screen.getByRole("button", { name: "Reconnect Start to review" }));
  expect(screen.queryByRole("combobox", { name: "Result" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Reconnect approval to End" }));
  expect(screen.queryByRole("combobox", { name: "Result" })).toBeNull();
  expect(screen.getByRole("combobox", { name: "Job result" }).textContent).toContain("Success");
  await user.click(screen.getByRole("button", { name: "Reconnect" }));
  const save: HTMLButtonElement = screen.getByRole("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  const first: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(JSON.parse(first.body.content)).toMatchObject({
    start: "review", edges: [{ from: "read", on: "failure", to: "review", maxRounds: 2 }],
    ends: [{ from: "read", on: "success", result: "succeeded" }, { from: "review", on: "approved", result: "succeeded" }],
  });
  await user.click(screen.getByRole("button", { name: "Delete failure" }));
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  const second: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(JSON.parse(second.body.content).edges).toEqual([]);
});

it("shows inputs and results, removes one connection, and never offers a removed outcome", async () => {
  const entry = (value: Node, name: string): DefinitionEntry => ({
    path: `templates/nodes/${name}.json`, sha256: `${name}-v1`, errors: [], value,
  });
  const template = entry(Node.parse({
    name: "spec", description: "Write the spec", kind: "agent", prompt: "spec.md", filesAccess: "read",
    agent: { tier: "standard" }, outcomes: ["success"], outputs: { success: "spec" }, timeoutSec: 60,
  }), "spec");
  const reader = entry(Node.parse({
    name: "reader", description: "Read the spec", kind: "command", script: "true", filesAccess: "read",
    inputs: ["spec"], optionalInputs: ["log"], outcomes: ["success"],
    outcomeRules: [{ exitCode: 0, outcome: "success" }], timeoutSec: 30,
  }), "reader");
  const finish = entry(Node.parse({
    name: "finish", description: "Finish", kind: "command", script: "true", filesAccess: "read",
    outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }], timeoutSec: 30,
  }), "finish");
  const choose = entry(Node.parse({
    name: "choose", description: "Choose", kind: "human", interface: "decision", outcomes: ["yes", "no"],
  }), "choose");
  const workflow: WorkflowInput = {
    name: "read", description: "Read and finish", start: "spec",
    nodes: {
      spec: { use: "spec" },
      read: { use: "reader", reads: ["spec"] },
      finish: { use: "finish" },
      choose: { use: "choose" },
    },
    edges: [
      { from: "spec", on: "success", to: "read" },
      { from: "read", on: "success", to: "finish" },
      { from: "read", on: "success", to: "spec" },
      { from: "read", on: "stale", to: "finish" },
    ],
    ends: [
      { from: "finish", on: "success", result: "succeeded" },
      { from: "choose", on: "yes", result: "succeeded" },
      { from: "choose", on: "yes", result: "succeeded" },
      { from: "choose", on: "no", result: "not_delivered" },
    ],
  };
  api.call.mockClear();
  api.call.mockImplementation(async (route: string, input?: RouteInput<"listDefinitions">) => {
    if (route === "listDefinitions") return input?.query.dir === "templates/nodes" ? [template, reader, finish, choose] : [];
    if (route === "getDefinition") return { content: JSON.stringify(workflow), sha256: "workflow-v1" };
    if (route === "getAgents") return { value: { agents: [] } };
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "saveDefinition") return { sha256: "workflow-v2" };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/workflow/*", element: <WorkflowEditor /> }], { initialEntries: ["/edit/workflow/templates/workflows/read.json"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Inspect read" }));
  const inputs: HTMLElement = screen.getByRole("group", { name: "Inputs" });
  const specInput: HTMLElement = within(inputs).getByRole("group", { name: "Spec" });
  expect(specInput.textContent).toContain("Required");
  expect(specInput.textContent).toContain("From Spec");
  const logInput: HTMLElement = within(inputs).getByRole("group", { name: "Log" });
  expect(logInput.textContent).toContain("Optional");
  expect(logInput.textContent).toContain("No source selected in Reads from.");
  const results: HTMLElement = screen.getByRole("group", { name: "Results" });
  const success: HTMLElement = within(results).getByRole("group", { name: "Success" });
  expect(success.textContent).toContain("Log");
  expect(success.textContent).toContain("To Finish");
  await user.click(within(success).getByRole("button", { name: "Remove connection from Success" }));
  await user.click(screen.getByRole("button", { name: "Inspect choose" }));
  const choices: HTMLElement = screen.getByRole("group", { name: "Results" });
  expect(within(choices).getAllByText("No data")).toHaveLength(2);
  await user.click(within(choices).getByRole("button", { name: "Remove connection from Yes" }));
  await user.click(screen.getByRole("button", { name: "Connect read to End" }));
  await user.click(screen.getByRole("combobox", { name: "Result" }));
  const options = await screen.findAllByRole("option");
  expect(options.map((option) => option.textContent)).not.toContain("Stale");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  const save: HTMLButtonElement = screen.getByRole("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  const request: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  const content = JSON.parse(request.body.content);
  expect(content.edges).toEqual([
    { from: "spec", on: "success", to: "read" },
    { from: "read", on: "success", to: "spec" },
    { from: "read", on: "stale", to: "finish" },
  ]);
  expect(content.ends).toEqual([
    { from: "finish", on: "success", result: "succeeded" },
    { from: "choose", on: "yes", result: "succeeded" },
    { from: "choose", on: "no", result: "not_delivered" },
  ]);
});

it("shows the wait clock and tooltip on the workflow canvas only for nodes that wait", async () => {
  const waiting: DefinitionEntry = {
    path: "templates/nodes/waiting.json", sha256: "waiting", errors: [],
    value: { name: "waiting", kind: "command", outcomes: ["success"], wait: { intervalSec: 30, timeoutSec: 1800 } },
  };
  const plain: DefinitionEntry = {
    path: "templates/nodes/plain.json", sha256: "plain", errors: [],
    value: { name: "plain", kind: "command", outcomes: ["success"] },
  };
  const workflow: WorkflowInput = {
    name: "waits", description: "Check and retry", start: "waiting",
    nodes: { waiting: { use: "waiting" }, plain: { use: "plain" } },
    ends: [{ from: "waiting", on: "success", result: "succeeded" }, { from: "plain", on: "success", result: "succeeded" }],
  };
  api.call.mockClear();
  api.call.mockImplementation(async (route: string, input?: RouteInput<"listDefinitions">) => {
    if (route === "listDefinitions") return input?.query.dir === "templates/nodes" ? [waiting, plain] : [];
    if (route === "getDefinition") return { content: JSON.stringify(workflow), sha256: "workflow-v1" };
    if (route === "getAgents") return { value: { agents: [] } };
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "saveDefinition") return { sha256: "workflow-v2" };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/workflow/*", element: <WorkflowEditor /> }], { initialEntries: ["/edit/workflow/templates/workflows/waits.json"] });
  render(<TooltipProvider><RouterProvider router={router} /></TooltipProvider>, { wrapper: EditorTestProviders });

  const canvas: HTMLElement = await screen.findByTestId("workflow-canvas");
  const clock: HTMLElement = within(canvas).getByLabelText("Checks every 30 s, up to 30 min");
  expect(clock.querySelector("svg")).not.toBeNull();
  expect(within(canvas).getAllByLabelText(/^Checks every/)).toHaveLength(1);

  const user = userEvent.setup();
  await user.hover(clock);
  expect(await screen.findByText("Checks every 30 s, up to 30 min", {}, { timeout: 2000 })).toBeTruthy();
});

it("offers Unblock child jobs only for a step that produces a SHA on success", async () => {
  const entry = (value: Node, name: string): DefinitionEntry => ({
    path: `templates/nodes/${name}.json`, sha256: `${name}-v1`, errors: [], value,
  });
  const commit = entry(Node.parse({
    name: "commit", description: "Commit", kind: "command", script: "true", filesAccess: "read",
    outcomes: ["success"], outputs: { success: "sha" }, outcomeRules: [{ exitCode: 0, outcome: "success" }],
    outputRules: { success: { stdoutLastLine: "sha" } }, timeoutSec: 30,
  }), "commit");
  const plain = entry(Node.parse({
    name: "plain", description: "Plain", kind: "command", script: "true", filesAccess: "read",
    outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }], timeoutSec: 30,
  }), "plain");
  const workflow: WorkflowInput = {
    name: "unblock", description: "Unblock children", start: "read",
    nodes: { read: { use: "commit" }, choose: { use: "plain" } },
    ends: [
      { from: "read", on: "success", result: "succeeded" },
      { from: "choose", on: "success", result: "succeeded" },
    ],
  };
  api.call.mockClear();
  api.call.mockImplementation(async (route: string, input?: RouteInput<"listDefinitions">) => {
    if (route === "listDefinitions") return input?.query.dir === "templates/nodes" ? [commit, plain] : [];
    if (route === "getDefinition") return { content: JSON.stringify(workflow), sha256: "workflow-v1" };
    if (route === "getAgents") return { value: { agents: [] } };
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "saveDefinition") return { sha256: "workflow-v2" };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/edit/workflow/*", element: <WorkflowEditor /> }], { initialEntries: ["/edit/workflow/templates/workflows/unblock.json"] });
  render(<RouterProvider router={router} />, { wrapper: EditorTestProviders });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Inspect read" }));
  expect(await screen.findByText("Advanced")).toBeTruthy();
  await user.click(screen.getByRole("switch", { name: "Unblock child jobs" }));
  const save: HTMLButtonElement = screen.getByRole("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  const request: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(JSON.parse(request.body.content).nodes.read).toMatchObject({ unblockChildJobs: true });

  await user.click(screen.getByRole("button", { name: "Inspect choose" }));
  expect(screen.queryByRole("switch", { name: "Unblock child jobs" })).toBeNull();
  expect(screen.queryByText("Advanced")).toBeNull();
});

function stubWorkflows(existing: DefinitionEntry[], workflow?: WorkflowInput): void {
  api.call.mockClear();
  api.call.mockImplementation(async (route: string, input?: { query?: { dir: string }; body?: { content: string } }) => {
    if (route === "listDefinitions") return input?.query?.dir === "templates/workflows" ? existing : [];
    if (route === "getDefinition") return { content: JSON.stringify(workflow), sha256: "workflow-v1" };
    if (route === "getAgents") return { value: { agents: [] } };
    if (route === "validateDefinition") {
      const parsed = Workflow.safeParse(JSON.parse(input?.body?.content ?? ""));
      return { errors: parsed.success ? [] : parsed.error.issues.map(({ path, message }) => ({ path: path.join("."), message })), warnings: [] };
    }
    if (route === "saveDefinition") return { sha256: "workflow-v2" };
    throw new Error(`Unexpected route ${route}`);
  });
}

it("creates a workflow with a free-text name and a unique file name", async () => {
  stubWorkflows([{ path: "templates/workflows/ship-it.json", sha256: "a".repeat(64), value: { name: "ship-it" }, errors: [] }]);
  const router = createMemoryRouter([
    { path: "/workflows/new", element: <WorkflowEditor newTemplate /> },
    { path: "/edit/workflow/*", element: <h1>Workflow saved</h1> },
  ], { initialEntries: ["/workflows/new"] });
  render(<RouterProvider router={router} />, { wrapper: EditorTestProviders });
  const user = userEvent.setup();
  const name = await screen.findByRole<HTMLInputElement>("textbox", { name: "Name" });
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("listDefinitions", { query: { dir: "templates/workflows" } }));
  await user.type(name, "Ship it! 🚀");
  expect(name.value).toBe("Ship it! 🚀");
  expect(screen.queryByText(/Lowercase letters/)).toBeNull();
  await user.type(screen.getByRole("textbox", { name: "Description" }), "Deliver the change");
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  await screen.findByRole("heading", { name: "Workflow saved" });
  const saved: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(saved.params.path).toBe("templates/workflows/ship-it-2.json");
  expect(Workflow.parse(JSON.parse(saved.body.content))).toMatchObject({ name: "ship-it-2", title: "Ship it! 🚀" });
});

it("renames a saved workflow and keeps its file name", async () => {
  stubWorkflows([], { name: "ship-it", description: "Deliver the change" });
  const router = createMemoryRouter([{ path: "/edit/workflow/*", element: <WorkflowEditor /> }], { initialEntries: ["/edit/workflow/templates/workflows/ship-it.json"] });
  render(<RouterProvider router={router} />, { wrapper: EditorTestProviders });
  const user = userEvent.setup();
  const name = await screen.findByRole<HTMLInputElement>("textbox", { name: "Name" });
  expect(name.value).toBe("Ship It");
  await user.clear(name);
  await user.type(name, "Ship it (fast)");
  expect(screen.getByRole("heading", { name: "Ship it (fast)" })).toBeTruthy();
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("saveDefinition", expect.anything()));
  const saved: RouteInput<"saveDefinition"> = api.call.mock.calls.findLast(([route]) => route === "saveDefinition")?.[1];
  expect(saved.params.path).toBe("templates/workflows/ship-it.json");
  expect(Workflow.parse(JSON.parse(saved.body.content))).toMatchObject({ name: "ship-it", title: "Ship it (fast)" });
});
