import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DefinitionEntry } from "@pecore/schemas";
import type { ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pageStyles as ui } from "../ds/page";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { TooltipProvider } from "../ds/overlay";
import { NodeEditor } from "./NodeEditor";
import { WorkflowEditor } from "./WorkflowEditor";
import { Nodes, Workflows } from "./Catalogs";

const api = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => true, onLive: () => () => undefined, useLive: () => undefined }));

const nodes: DefinitionEntry[] = [
  { path: "templates/nodes/alpha.json", sha256: "alpha", value: { name: "alpha", kind: "agent", tags: ["first"], wait: { intervalSec: 30, timeoutSec: 1800 } }, errors: [] },
  { path: "templates/nodes/beta.json", sha256: "beta", value: { name: "beta", kind: "command", tags: ["second"] }, errors: [] },
];
const workflows: DefinitionEntry[] = [
  { path: "templates/workflows/feature.json", sha256: "feature", value: { name: "feature", title: "Feature", description: "Builds a feature" }, errors: [] },
  { path: "templates/workflows/hotfix.json", sha256: "hotfix", value: { name: "hotfix", title: "Hotfix", description: "Patches production" }, errors: [] },
];

function definitionValue(path: string | undefined): unknown {
  if (path === "templates/workflows/feature.json") return workflows[0]!.value;
  if (path === "templates/workflows/hotfix.json") return workflows[1]!.value;
  return nodes[0]!.value;
}

function Providers({ children }: { children: ReactNode }) {
  return <TooltipProvider><ViewHistoryProvider>{children}</ViewHistoryProvider></TooltipProvider>;
}

beforeEach(() => {
  api.call.mockImplementation(async (route: string, input?: { query?: { dir: string }; params?: { path: string } }) => {
    if (route === "listDefinitions") {
      if (input?.query?.dir === "templates/nodes") return nodes;
      if (input?.query?.dir === "templates/workflows") return workflows;
      return [];
    }
    if (route === "getAgents") return { value: { agents: [] } };
    if (route === "getDefinition") return { content: JSON.stringify(definitionValue(input?.params?.path)), sha256: "definition" };
    if (route === "getNodeTemplateUsage") return [];
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    if (route === "getActiveNodeTest") return null;
    if (route === "getAccounts") return { value: { accounts: [] } };
    throw new Error(`Unexpected route: ${route}`);
  });
});

afterEach(cleanup);

it("shows the wait clock and tooltip only on nodes that wait", async () => {
  const user = userEvent.setup();
  const router = createMemoryRouter([{ path: "/nodes", element: <Nodes /> }], { initialEntries: ["/nodes"] });
  render(<RouterProvider router={router} />, { wrapper: Providers });

  await screen.findByRole("heading", { name: "Nodes", level: 1 });
  const alpha: HTMLElement = await screen.findByRole("link", { name: /Alpha/ });
  const clock: HTMLElement = within(alpha).getByLabelText("Checks every 30 s, up to 30 min");
  expect(clock.querySelector("svg")).not.toBeNull();
  const beta: HTMLElement = screen.getByRole("link", { name: /Beta/ });
  expect(within(beta).queryByLabelText(/^Checks every/)).toBeNull();

  await user.hover(clock);
  expect(await screen.findByText("Checks every 30 s, up to 30 min", {}, { timeout: 2000 })).toBeTruthy();
});

it("filters workflows by name or description", async () => {
  const user = userEvent.setup();
  const router = createMemoryRouter([{ path: "/workflows", element: <Workflows /> }], { initialEntries: ["/workflows"] });
  render(<RouterProvider router={router} />, { wrapper: Providers });

  await screen.findByRole("heading", { name: "Workflows", level: 1 });
  await screen.findByRole("link", { name: /Hotfix/ });
  await user.type(screen.getByRole("searchbox", { name: "Search workflows" }), "production");
  expect(screen.getByRole("link", { name: /Hotfix/ })).toBeTruthy();
  expect(screen.queryByRole("link", { name: /Feature/ })).toBeNull();
  await user.clear(screen.getByRole("searchbox", { name: "Search workflows" }));
  await user.type(screen.getByRole("searchbox", { name: "Search workflows" }), "nothing");
  expect(screen.getByText("No workflows match your search.")).toBeTruthy();
});

it("restores the node filter and scroll after opening a node and going back", async () => {
  const user = userEvent.setup();
  const router = createMemoryRouter([
    { path: "/nodes", element: <Nodes /> },
    { path: "/edit/node/*", element: <NodeEditor /> },
  ], { initialEntries: ["/nodes"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });

  await screen.findByRole("link", { name: /Alpha/ });
  await user.type(screen.getByRole("searchbox", { name: "Search nodes" }), "alpha");
  expect(screen.queryByRole("link", { name: /Beta/ })).toBeNull();
  const viewport = () => screen.getByRole("heading", { name: "Nodes", level: 1 }).closest<HTMLElement>(`.${ui.page}`)!;
  viewport().scrollTop = 240;
  fireEvent.scroll(viewport());

  await user.click(screen.getByRole("link", { name: /Alpha/ }));
  await screen.findByRole("heading", { name: "Alpha" });
  await act(() => router.navigate(-1));

  await screen.findByRole("link", { name: /Alpha/ });
  expect(screen.getByRole("searchbox", { name: "Search nodes" })).toHaveProperty("value", "alpha");
  expect(screen.queryByRole("link", { name: /Beta/ })).toBeNull();
  expect(viewport().scrollTop).toBe(240);

  await act(() => router.navigate(1));
  await user.click(await screen.findByRole("link", { name: "Back to nodes" }));
  expect(screen.getByRole("searchbox", { name: "Search nodes" })).toHaveProperty("value", "alpha");
  expect(viewport().scrollTop).toBe(240);
});

it("restores the workflow filter and scroll after opening a workflow and going back", async () => {
  const user = userEvent.setup();
  const router = createMemoryRouter([
    { path: "/workflows", element: <Workflows /> },
    { path: "/edit/workflow/*", element: <WorkflowEditor /> },
  ], { initialEntries: ["/workflows"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });

  await screen.findByRole("link", { name: /Hotfix/ });
  await user.type(screen.getByRole("searchbox", { name: "Search workflows" }), "production");
  expect(screen.queryByRole("link", { name: /Feature/ })).toBeNull();
  const viewport = () => screen.getByRole("heading", { name: "Workflows", level: 1 }).closest<HTMLElement>(`.${ui.page}`)!;
  viewport().scrollTop = 240;
  fireEvent.scroll(viewport());

  await user.click(screen.getByRole("link", { name: /Hotfix/ }));
  await screen.findByRole("heading", { name: "Hotfix" });
  await act(() => router.navigate(-1));

  await screen.findByRole("link", { name: /Hotfix/ });
  expect(screen.getByRole("searchbox", { name: "Search workflows" })).toHaveProperty("value", "production");
  expect(screen.queryByRole("link", { name: /Feature/ })).toBeNull();
  expect(viewport().scrollTop).toBe(240);

  await act(() => router.navigate(1));
  await user.click(await screen.findByRole("link", { name: "Back to workflows" }));
  expect(screen.getByRole("searchbox", { name: "Search workflows" })).toHaveProperty("value", "production");
  expect(viewport().scrollTop).toBe(240);
});

it("opens New Node from Nodes and returns to the catalog", async () => {
  const user = userEvent.setup();
  const router = createMemoryRouter([
    { path: "/nodes", element: <Nodes /> },
    { path: "/nodes/new", element: <NodeEditor newTemplate /> },
  ], { initialEntries: ["/nodes"] });
  render(<RouterProvider router={router} />, { wrapper: Providers });

  await user.click(await screen.findByRole("button", { name: "New Node" }));
  await screen.findByRole("heading", { name: "New Node", level: 1 });
  await user.click(await screen.findByRole("link", { name: "Back to nodes" }));
  await screen.findByRole("heading", { name: "Nodes", level: 1 });
});

it("opens New Workflow from Workflows and returns to the catalog", async () => {
  const user = userEvent.setup();
  const router = createMemoryRouter([
    { path: "/workflows", element: <Workflows /> },
    { path: "/workflows/new", element: <WorkflowEditor newTemplate /> },
  ], { initialEntries: ["/workflows"] });
  render(<RouterProvider router={router} />, { wrapper: Providers });

  await user.click(await screen.findByRole("button", { name: "New Workflow" }));
  await screen.findByRole("heading", { name: "New Workflow", level: 1 });
  await user.click(await screen.findByRole("link", { name: "Back to workflows" }));
  await screen.findByRole("heading", { name: "Workflows", level: 1 });
});
