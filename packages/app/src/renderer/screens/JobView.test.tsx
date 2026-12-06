import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { Workflow } from "@pecore/schemas";
import type { JobDetail } from "@pecore/schemas";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { JobView } from "./JobView";

const api = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => true, onLive: () => () => undefined }));

afterEach(() => {
  cleanup();
  api.call.mockReset();
});

it("shows branch delivery for a Delivery step that produces no pull request URL", async () => {
  const workflow = Workflow.parse({
    name: "branch", description: "Deliver a branch", start: "delivery",
    nodes: { delivery: { use: "delivery" } }, edges: [],
    ends: [{ from: "delivery", on: "success", result: "succeeded" }],
  });
  const detail: JobDetail = {
    job: {
      id: "job-1", projectId: "demo", title: "Deliver the branch", workflow: "branch", state: "succeeded",
      waitingReason: null, failureReason: null, parentJobId: null, baseBranch: "main", base: "0".repeat(40),
      target: "main", branch: "factory/job-1", archived: false, mergedAt: null, createdAt: 1, updatedAt: 2,
    },
    request: "Deliver the branch",
    jobRequest: { key: "job-1", title: "Deliver the branch", workflow: "branch", request: "Deliver the branch", dependsOn: [] },
    requestHash: "a".repeat(64),
    nodeRuns: [{
      id: "job-1/delivery#0", node: "delivery", round: 0, state: "completed", outcome: "success", waitingReason: null,
      resetAt: null, queueItemId: null, auth: null, failureReason: null, startedAt: 1, endedAt: 2,
    }],
    attempts: [],
    artifacts: [],
  };
  api.call.mockImplementation(async (route: string, input?: { params?: { path?: string } }) => {
    if (route === "getJob") return detail;
    if (route === "listJobs") return [];
    if (route === "whyJob") return { jobId: "job-1", state: "succeeded", reasons: [] };
    if (route === "getDefinition") {
      if (input?.params?.path === "projects/demo/workflows/branch.json") return { path: input.params.path, content: JSON.stringify(workflow), sha256: "workflow" };
    }
    if (route === "getAgents") return { value: { agents: [] }, sha256: "agents" };
    if (route === "listDefinitions") return [];
    if (route === "checkMerge") return { merged: false };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/jobs/:id", element: <JobView /> }], { initialEntries: ["/jobs/job-1"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const section = await screen.findByRole("group", { name: "Delivery" });
  expect(within(section).getByText("factory/job-1")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Check merge" })).toBeTruthy();
});

it("loads graph icons and agents only after the workflow is available", async () => {
  const detail: JobDetail = {
    job: {
      id: "job-1", projectId: "demo", title: "Fix login", workflow: "branch", state: "running",
      waitingReason: null, failureReason: null, parentJobId: null, baseBranch: "main", base: "0".repeat(40),
      target: "main", branch: "factory/job-1", archived: false, mergedAt: null, createdAt: 1, updatedAt: 2,
    },
    request: "Fix login",
    jobRequest: { key: "job-1", title: "Fix login", workflow: "branch", request: "Fix login", dependsOn: [] },
    requestHash: "a".repeat(64),
    nodeRuns: [],
    attempts: [],
    artifacts: [],
  };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getJob") return detail;
    if (route === "whyJob") return { jobId: "job-1", state: "running", reasons: [] };
    if (route === "getDefinition") return new Promise(() => undefined);
    if (route === "getAgents") return { value: { agents: [] }, sha256: "agents" };
    if (route === "listDefinitions") return [];
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/jobs/:id", element: <JobView /> }], { initialEntries: ["/jobs/job-1"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  expect(await screen.findByRole("heading", { name: "Fix login" })).toBeTruthy();
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("whyJob", { params: { id: "job-1" } }));
  expect(api.call.mock.calls.some(([route]) => route === "getAgents")).toBe(false);
  expect(api.call.mock.calls.some(([route]) => route === "listDefinitions")).toBe(false);
});
