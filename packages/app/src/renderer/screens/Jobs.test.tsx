import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { appName } from "@pecore/schemas";
import type { JobView, NodeRunView, RouteInput } from "@pecore/schemas";
import type { ReactNode } from "react";
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { ToastProvider, ToastViewport } from "../ds/overlay";
import { Factory } from "./Factory";
import { Jobs } from "./Jobs";
import { time } from "../ds/format";
import "../ds/tokens.css";

function TestProviders({ children }: { children: ReactNode }) {
  return <ToastProvider><ViewHistoryProvider>{children}</ViewHistoryProvider><ToastViewport /></ToastProvider>;
}

const api = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => true, onLive: () => () => undefined }));

const parent: JobView = {
  id: "parent", title: "Review login", projectId: "demo", repositoryId: "repository", workflow: "feature", state: "waiting", waitingReason: "human",
  failureReason: null, parentJobId: null, baseBranch: "main", base: null, target: "main", branch: "factory/parent",
  archived: false, mergedAt: null, createdAt: 1, updatedAt: 3000,
};

const child: JobView = {
  id: "child", title: "Update login docs", projectId: "demo", repositoryId: "repository", workflow: "feature", state: "queued", waitingReason: "parent_job",
  failureReason: null, parentJobId: "parent", baseBranch: "main", base: null, target: "factory/parent", branch: "factory/child",
  archived: false, mergedAt: null, createdAt: 2, updatedAt: 4000,
};

const failed: JobView = {
  id: "failed", title: "Build failed", projectId: "demo", repositoryId: "repository", workflow: "feature", state: "failed", waitingReason: null,
  failureReason: "INVALID_OUTPUT", parentJobId: null, baseBranch: "main", base: null, target: "main", branch: "factory/failed",
  archived: false, mergedAt: null, createdAt: 3, updatedAt: 5000,
};

beforeEach(() => {
  api.call.mockReset();
  let interrupted: number = 1;
  api.call.mockImplementation(async (route: string, input?: RouteInput<"getJob">) => {
    if (route === "listJobs") return [parent, child, failed];
    if (route === "listProjects") return [];
    if (route === "getJob") return { job: [parent, child, failed].find(({ id }) => id === input?.params.id), nodeRuns: [] };
    if (route === "getStatus") return { interrupted, notifications: 2 };
    if (route === "playInterrupted") { interrupted = 0; return { ok: true }; }
    if (route === "pauseJob" || route === "stopJob") return { ok: true };
    if (route === "whyJob") return { reasons: [{ queueItemId: "review-1" }] };
    throw new Error(`Unexpected route ${route}`);
  });
});

afterEach(cleanup);

it("shows a waiting node and its next check in the job list", async () => {
  const job: JobView = {
    id: "preview", title: "Wait for preview", projectId: "demo", repositoryId: "repository", workflow: "preview", state: "waiting", waitingReason: "node_wait",
    failureReason: null, parentJobId: null, baseBranch: "main", base: null, target: "main", branch: "factory/preview",
    archived: false, mergedAt: null, createdAt: 1, updatedAt: 3000,
  };
  const resetAt: number = new Date(2026, 10, 29, 14, 32).getTime();
  const run: NodeRunView = {
    id: "preview/probe#0", node: "probe", round: 0, state: "waiting", outcome: null, waitingReason: "node_wait",
    resetAt, queueItemId: null, auth: null, failureReason: null, startedAt: 1, endedAt: null,
  };
  api.call.mockImplementation(async (route: string) => {
    if (route === "listJobs") return [job];
    if (route === "listProjects") return [];
    if (route === "getJob") return { job, nodeRuns: [run] };
    throw new Error(`Unexpected route ${route}`);
  });
  render(<MemoryRouter><Jobs /></MemoryRouter>, { wrapper: TestProviders });
  const row: HTMLElement = await screen.findByRole("row", { name: /Wait for preview/ });
  expect(within(row).getByText("Waiting")).toBeTruthy();
  expect(await within(row).findByText(`next check ${time(resetAt)}`)).toBeTruthy();
});

it("collapses stacked jobs, searches titles and shows a failed job's reason", async () => {
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
  render(<MemoryRouter><Jobs /></MemoryRouter>, { wrapper: TestProviders });
  expect(await screen.findByRole("button", { name: "Update login docs" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Collapse stacked jobs" }));
  expect(screen.queryByRole("button", { name: "Update login docs" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Expand stacked jobs" }));
  expect(screen.getByRole("button", { name: "Update login docs" })).toBeTruthy();

  const search: HTMLElement = screen.getByPlaceholderText("Search job titles");
  await user.type(search, "build");
  expect(screen.getByRole("button", { name: "Build failed" })).toBeTruthy();
  expect(screen.getByText("Invalid output")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Review login" })).toBeNull();
  await user.type(search, " impossible");
  expect(screen.getByText("No jobs match these filters.")).toBeTruthy();
});

it("offers recovery after a restart and takes a pending review to Notifications", async () => {
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
  render(<MemoryRouter>
    <Routes>
      <Route path="/" element={<Factory />} />
      <Route path="/notifications/review-1" element={<p>Review opened</p>} />
    </Routes>
  </MemoryRouter>, { wrapper: TestProviders });
  expect(await screen.findByRole("button", { name: "Review login" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Build failed" })).toBeNull();
  const toast: HTMLElement = await screen.findByRole("dialog", { name: `Jobs were interrupted when ${appName} closed` });
  expect(within(toast).getByText("1 job is waiting to continue.")).toBeTruthy();
  await user.click(within(toast).getByRole("button", { name: "Play interrupted jobs" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Play interrupted jobs" })).toBeNull());
  await user.click(screen.getByRole("button", { name: "Review login" }));
  expect(await screen.findByText("Review opened")).toBeTruthy();
  expect(api.call).toHaveBeenCalledWith("whyJob", { params: { id: "parent" } });
});

it("opens an escalated agent question in its Project Manager chat", async () => {
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
  const asking: JobView = { ...parent, id: "agent", title: "Ask database" };
  api.call.mockImplementation(async (route: string) => {
    if (route === "listJobs") return [asking];
    if (route === "listProjects") return [];
    if (route === "getStatus") return { interrupted: 0, notifications: 1 };
    if (route === "whyJob") return { reasons: [{ queueItemId: "question-1", queueKind: "agent-question", queueEscalated: true }] };
    throw new Error(`Unexpected route ${route}`);
  });
  function ProjectChat() {
    const location = useLocation();
    return <p>Chat opened{location.search}</p>;
  }
  render(<MemoryRouter initialEntries={["/"]}>
    <Routes>
      <Route path="/" element={<Factory />} />
      <Route path="/projects/:id" element={<ProjectChat />} />
    </Routes>
  </MemoryRouter>, { wrapper: TestProviders });
  await user.click(await screen.findByRole("button", { name: "Ask database" }));
  expect(await screen.findByText("Chat opened?chatQuestion=question-1")).toBeTruthy();
});

it("indents stacked jobs at two depths", async () => {
  const grandchild: JobView = {
    ...child,
    id: "grandchild",
    title: "Add login tests",
    parentJobId: "child",
    updatedAt: 2000,
  };
  api.call.mockImplementation(async (route: string, input?: RouteInput<"getJob">) => {
    if (route === "listJobs") return [parent, child, grandchild];
    if (route === "listProjects") return [];
    if (route === "getJob") return { job: [parent, child, grandchild].find(({ id }) => id === input?.params.id), nodeRuns: [] };
    throw new Error(`Unexpected route ${route}`);
  });
  render(<MemoryRouter><Jobs /></MemoryRouter>, { wrapper: ViewHistoryProvider });
  const childCell = (await screen.findByRole("button", { name: "Update login docs" })).closest("td")!;
  const grandchildCell = screen.getByRole("button", { name: "Add login tests" }).closest("td")!;
  expect(childCell.style.getPropertyValue("--tree-depth")).toBe("1");
  expect(grandchildCell.style.getPropertyValue("--tree-depth")).toBe("2");
  const step = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--space-4"));
  expect(Number.parseFloat(getComputedStyle(grandchildCell).paddingInlineStart) - Number.parseFloat(getComputedStyle(childCell).paddingInlineStart)).toBeCloseTo(step);
});

it("restores job filters and collapsed stacks after opening a job", async () => {
  const user = userEvent.setup();
  const router = createMemoryRouter([
    { path: "/jobs", element: <Jobs /> },
    { path: "/jobs/:id", element: <h1>Job opened</h1> },
  ], { initialEntries: ["/jobs"] });
  render(<RouterProvider router={router} />, { wrapper: TestProviders });
  await screen.findByRole("button", { name: "Review login" });
  await user.type(screen.getByPlaceholderText("Search job titles"), "login");
  await user.click(screen.getByRole("button", { name: "Collapse stacked jobs" }));
  await user.click(screen.getByRole("button", { name: "Review login" }));
  await screen.findByRole("heading", { name: "Job opened" });
  await act(() => router.navigate(-1));
  expect((await screen.findByPlaceholderText("Search job titles"))).toHaveProperty("value", "login");
  expect(await screen.findByRole("button", { name: "Expand stacked jobs" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Update login docs" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Build failed" })).toBeNull();
});
