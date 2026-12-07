import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { JobView, Workflow } from "@pecore/schemas";
import { Workflow as WorkflowSchema } from "@pecore/schemas";
import { JobControls } from "./JobControls";

const api = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => true, onLive: () => () => undefined }));

const workflow: Workflow = WorkflowSchema.parse({
  name: "jobs",
  description: "Runs one check",
  start: "check",
  nodes: { check: { use: "check-node" } },
  ends: [{ from: "check", on: "success", result: "succeeded" }],
});

const base: JobView = {
  id: "job-1",
  projectId: "demo",
  repositoryId: "repository",
  title: "Fix login",
  workflow: "jobs",
  state: "failed",
  waitingReason: null,
  failureReason: "COMMAND_NOT_FOUND",
  parentJobId: null,
  baseBranch: "main",
  base: "a".repeat(40),
  target: "main",
  branch: "factory/job-1",
  archived: false,
  mergedAt: null,
  createdAt: 1,
  updatedAt: 2,
};

beforeEach(() => {
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "getDefinition") return { path: "projects/demo/workflows/jobs.json", content: JSON.stringify(workflow), sha256: "workflow" };
    if (route === "listJobs") return [];
    throw new Error(`Unexpected route ${route}`);
  });
});

afterEach(cleanup);

async function restartItem(job: JobView): Promise<HTMLElement> {
  const user = userEvent.setup();
  render(<MemoryRouter><JobControls job={job} /></MemoryRouter>);
  await user.click(screen.getByRole("button", { name: "More actions" }));
  return screen.findByRole("menuitem", { name: "Restart" });
}

it("offers Restart for a final job", async () => {
  const item = await restartItem(base);
  expect(item.getAttribute("aria-disabled")).not.toBe("true");
});

it("disables Restart before the job is final", async () => {
  const item = await restartItem({ ...base, state: "running", failureReason: null });
  expect(item.getAttribute("aria-disabled")).toBe("true");
});
