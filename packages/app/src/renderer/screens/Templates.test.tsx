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
import { Templates } from "./Templates";

const api = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => true, onLive: () => () => undefined, useLive: () => undefined }));

const nodes: DefinitionEntry[] = [
  { path: "templates/nodes/alpha.json", sha256: "alpha", value: { name: "alpha", kind: "agent", tags: ["first"], wait: { intervalSec: 30, timeoutSec: 1800 } }, errors: [] },
  { path: "templates/nodes/beta.json", sha256: "beta", value: { name: "beta", kind: "command", tags: ["second"] }, errors: [] },
];

function Providers({ children }: { children: ReactNode }) {
  return <TooltipProvider><ViewHistoryProvider>{children}</ViewHistoryProvider></TooltipProvider>;
}

beforeEach(() => {
  api.call.mockImplementation(async (route: string, input?: { query: { dir: string } }) => {
    if (route === "listDefinitions") return input?.query.dir === "templates/nodes" ? nodes : [];
    if (route === "getAgents") return { value: { agents: [] } };
    if (route === "getDefinition") return { content: JSON.stringify(nodes[0]!.value), sha256: "alpha" };
    if (route === "getNodeTemplateUsage") return [];
    if (route === "validateDefinition") return { errors: [], warnings: [] };
    throw new Error(`Unexpected route: ${route}`);
  });
});

afterEach(cleanup);

it("shows the wait clock and tooltip only on nodes that wait", async () => {
  const user = userEvent.setup();
  const router = createMemoryRouter([{ path: "/templates", element: <Templates /> }], { initialEntries: ["/templates"] });
  render(<RouterProvider router={router} />, { wrapper: Providers });

  const alpha: HTMLElement = await screen.findByRole("link", { name: /Alpha/ });
  const clock: HTMLElement = within(alpha).getByLabelText("Checks every 30 s, up to 30 min");
  expect(clock.querySelector("svg")).not.toBeNull();
  const beta: HTMLElement = screen.getByRole("link", { name: /Beta/ });
  expect(within(beta).queryByLabelText(/^Checks every/)).toBeNull();

  await user.hover(clock);
  expect(await screen.findByText("Checks every 30 s, up to 30 min", {}, { timeout: 2000 })).toBeTruthy();
});

it("filters recipe templates by name or description", async () => {
  const user = userEvent.setup();
  const recipes: DefinitionEntry[] = [
    { path: "templates/recipes/feature.json", sha256: "feature", value: { name: "feature", description: "Builds a feature" }, errors: [] },
    { path: "templates/recipes/hotfix.json", sha256: "hotfix", value: { name: "hotfix", description: "Patches production" }, errors: [] },
  ];
  api.call.mockImplementation(async (route: string, input?: { query: { dir: string } }) => {
    if (route === "listDefinitions") return input?.query.dir === "templates/recipes" ? recipes : nodes;
    if (route === "getAgents") return { value: { agents: [] } };
    throw new Error(`Unexpected route: ${route}`);
  });
  const router = createMemoryRouter([{ path: "/templates", element: <Templates /> }], { initialEntries: ["/templates?tab=recipes"] });
  render(<RouterProvider router={router} />, { wrapper: Providers });

  await screen.findByRole("link", { name: /Hotfix/ });
  await user.type(screen.getByRole("searchbox", { name: "Search recipes" }), "production");
  expect(screen.getByRole("link", { name: /Hotfix/ })).toBeTruthy();
  expect(screen.queryByRole("link", { name: /Feature/ })).toBeNull();
  await user.clear(screen.getByRole("searchbox", { name: "Search recipes" }));
  await user.type(screen.getByRole("searchbox", { name: "Search recipes" }), "nothing");
  expect(screen.getByText("No recipes match your search.")).toBeTruthy();
});

it("restores the node filter and scroll after opening a node and going back", async () => {
  const user = userEvent.setup();
  const router = createMemoryRouter([
    { path: "/templates", element: <Templates /> },
    { path: "/edit/node/*", element: <NodeEditor /> },
  ], { initialEntries: ["/templates"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });

  await screen.findByRole("link", { name: /Alpha/ });
  await user.type(screen.getByRole("searchbox", { name: "Search nodes" }), "alpha");
  expect(screen.queryByRole("link", { name: /Beta/ })).toBeNull();
  const viewport = () => screen.getByRole("heading", { name: "Templates", level: 1 }).closest<HTMLElement>(`.${ui.page}`)!;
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
  await user.click(await screen.findByRole("link", { name: "Back to templates" }));
  expect(screen.getByRole("searchbox", { name: "Search nodes" })).toHaveProperty("value", "alpha");
  expect(viewport().scrollTop).toBe(240);
});
