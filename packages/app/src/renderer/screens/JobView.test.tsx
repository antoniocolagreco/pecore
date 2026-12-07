import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Workflow } from "@pecore/schemas";
import type { JobDetail, WhyReason } from "@pecore/schemas";
import type { ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { ToastProvider, ToastViewport } from "../ds/overlay";
import { JobView } from "./JobView";

const api = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => true, onLive: () => () => undefined }));

function ToastViewportProvider({ children }: { children: ReactNode }) {
  return <ToastProvider><ViewHistoryProvider>{children}</ViewHistoryProvider><ToastViewport /></ToastProvider>;
}

afterEach(() => {
  cleanup();
  api.call.mockReset();
});

it("shows a pull request notice when the forge cannot retarget a child", async () => {
  const { detail, workflow } = completedJobWithDiff();
  const reason: WhyReason = {
    reason: "retarget_unsupported", text: "This forge cannot retarget the pull request to main.",
    nodeRunId: null, until: null, queueItemId: null, queueKind: null, queueEscalated: null, account: null, jobId: null,
  };
  const mock = jobViewMock(detail, workflow, async () => ({ artifact: detail.artifacts[0], content: "" }));
  api.call.mockImplementation(async (route: string, input?: { params?: { path?: string } }) => {
    if (route === "whyJob") return { jobId: "job-1", state: "succeeded", reasons: [reason] };
    return mock(route, input);
  });
  const router = createMemoryRouter([{ path: "/jobs/:id", element: <JobView /> }], { initialEntries: ["/jobs/job-1"] });
  render(<RouterProvider router={router} />, { wrapper: ToastViewportProvider });
  expect(await screen.findByRole("dialog", { name: "Pull request" })).toBeTruthy();
  expect(screen.getByText(reason.text)).toBeTruthy();
});

it("shows branch delivery for a Delivery step that produces no pull request URL", async () => {
  const workflow = Workflow.parse({
    name: "branch", description: "Deliver a branch", start: "delivery",
    nodes: { delivery: { use: "delivery" } }, edges: [],
    ends: [{ from: "delivery", on: "success", result: "succeeded" }],
  });
  const detail: JobDetail = {
    job: {
      id: "job-1", projectId: "demo", repositoryId: "repository", title: "Deliver the branch", workflow: "branch", state: "succeeded",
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

function completedJobWithDiff(): { detail: JobDetail; workflow: ReturnType<typeof Workflow.parse> } {
  const workflow = Workflow.parse({
    name: "branch", description: "Deliver a branch", start: "delivery",
    nodes: { delivery: { use: "delivery" } }, edges: [],
    ends: [{ from: "delivery", on: "success", result: "succeeded" }],
  });
  const detail: JobDetail = {
    job: {
      id: "job-1", projectId: "demo", repositoryId: "repository", title: "Deliver the branch", workflow: "branch", state: "succeeded",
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
    artifacts: [{ type: "diff", jobId: "job-1", run: "job-1/delivery#0", name: "diff", sha256: "b".repeat(64), filesHash: null }],
  };
  return { detail, workflow };
}

function jobViewMock(detail: JobDetail, workflow: ReturnType<typeof Workflow.parse>, readDiff: () => Promise<unknown>) {
  return async (route: string, input?: { params?: { path?: string } }) => {
    if (route === "getJob") return detail;
    if (route === "listJobs") return [];
    if (route === "whyJob") return { jobId: "job-1", state: "succeeded", reasons: [] };
    if (route === "getDefinition" && input?.params?.path === "projects/demo/workflows/branch.json") {
      return { path: input.params.path, content: JSON.stringify(workflow), sha256: "workflow" };
    }
    if (route === "getAgents") return { value: { agents: [] }, sha256: "agents" };
    if (route === "listDefinitions") return [];
    if (route === "checkMerge") return { merged: false };
    if (route === "getArtifact") return readDiff();
    throw new Error(`Unexpected route ${route}`);
  };
}

it("shows the empty files state for an empty result diff", async () => {
  const { detail, workflow } = completedJobWithDiff();
  api.call.mockImplementation(jobViewMock(detail, workflow, async () => ({ artifact: detail.artifacts[0], content: "" })));
  const router = createMemoryRouter([{ path: "/jobs/:id", element: <JobView /> }], { initialEntries: ["/jobs/job-1"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  expect(await screen.findByText("No changed files in the diff.")).toBeTruthy();
});

it("shows the artifact error when the result diff cannot be read", async () => {
  const user = userEvent.setup();
  const { detail, workflow } = completedJobWithDiff();
  const patch: string = "diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -0,0 +1 @@\n+export const app = 1;\n";
  let reads: number = 0;
  api.call.mockImplementation(jobViewMock(detail, workflow, async () => {
    reads += 1;
    if (reads === 1) return { artifact: detail.artifacts[0], content: patch };
    throw new Error("Could not read the diff");
  }));
  const router = createMemoryRouter([{ path: "/jobs/:id", element: <JobView /> }], { initialEntries: ["/jobs/job-1"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const section = await screen.findByRole("group", { name: "Files changed" });
  await user.click(within(section).getByRole("button", { name: "Diff" }));
  expect(await within(section).findByText("Could not read the diff")).toBeTruthy();
});

it("loads graph icons and agents only after the workflow is available", async () => {
  const detail: JobDetail = {
    job: {
      id: "job-1", projectId: "demo", repositoryId: "repository", title: "Fix login", workflow: "branch", state: "running",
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
