import { act, cleanup, render, screen } from "@testing-library/react";
import type { JobView, PendingQuestionView, QueueItemView } from "@pecore/schemas";
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { Notifications } from "./Notifications";

const api = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => true, onLive: () => () => undefined }));

const job: JobView = {
  id: "job-1", title: "Fix login", projectId: "demo", repositoryId: "repository", workflow: "bugfix", state: "waiting", waitingReason: "human",
  failureReason: null, parentJobId: null, baseBranch: "main", base: null, target: "main", branch: "factory/job-1",
  archived: false, mergedAt: null, createdAt: 1, updatedAt: 2,
};
const review: QueueItemView = {
  id: "review-1", projectId: "demo", jobId: "job-1", kind: "human-node", subject: { interface: "decision" }, subjectHash: "review",
  choices: ["approved", "rejected"], state: "open", choice: null, note: null, hasRemovedArtifacts: false, createdAt: 1000, resolvedAt: null,
};
const resolved: QueueItemView = { ...review, id: "resolved-1", subjectHash: "resolved", state: "resolved", choice: "approved" };
const asked: PendingQuestionView = { id: "action-1", projectId: "demo", jobId: null, kind: "pm-question", text: "Which database?", createdAt: 2000 };
const escalated: PendingQuestionView = { id: "question-1", projectId: "demo", jobId: "job-1", kind: "agent-question", text: "Which cache?", createdAt: 3000 };

beforeEach(() => {
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "listQueue") return [review];
    if (route === "listQuestions") return [asked, escalated];
    if (route === "listNotifications") return [];
    if (route === "listProjects") return [{ id: "demo", project: { name: "Demo" }, forge: null, creating: null, errors: [] }];
    if (route === "listJobs") return [job];
    throw new Error(`Unexpected route ${route}`);
  });
});

afterEach(cleanup);

it("shows Project Manager questions and opens each in its project chat", async () => {
  render(<MemoryRouter initialEntries={["/notifications"]}>
    <Routes><Route path="/notifications/:id?" element={<Notifications />} /></Routes>
  </MemoryRouter>, { wrapper: ViewHistoryProvider });

  expect(await screen.findByText("Project Manager question")).toBeTruthy();
  expect(screen.getByText("Agent question")).toBeTruthy();
  expect(screen.getByText("Human step")).toBeTruthy();
  expect(screen.getByText((_, element) => element?.tagName === "SPAN" && element.textContent === "Demo · Which database?")).toBeTruthy();
  expect(screen.getByText((_, element) => element?.tagName === "SPAN" && element.textContent === "Demo · Fix login · Which cache?")).toBeTruthy();
  expect(screen.getByRole("link", { name: /Project Manager question/ }).getAttribute("href")).toBe("/projects/demo?chatAction=action-1");
  expect(screen.getByRole("link", { name: /Agent question/ }).getAttribute("href")).toBe("/projects/demo?chatQuestion=question-1");
});

it("opens a loaded item in the side panel from the list it already fetched", async () => {
  render(<MemoryRouter initialEntries={["/notifications/review-1"]}>
    <Routes><Route path="/notifications/:id?" element={<Notifications />} /></Routes>
  </MemoryRouter>, { wrapper: ViewHistoryProvider });

  expect(await screen.findByRole("button", { name: "Approve" })).toBeTruthy();
  expect(screen.getByText("Decision")).toBeTruthy();
  expect(api.call.mock.calls.filter(([route]) => route === "listQueue")).toHaveLength(1);
});

it("shows a detail skeleton for a slow deep-linked item", async () => {
  let resolveQueue: ((value: QueueItemView[]) => void) | undefined;
  const fallback = api.call.getMockImplementation();
  if (!fallback) throw new Error("The queue mock is missing.");
  api.call.mockImplementation((route: string, input?: unknown) => route === "listQueue"
    ? new Promise((resolve) => { resolveQueue = resolve; })
    : fallback(route, input));
  render(<MemoryRouter initialEntries={["/notifications/review-1"]}>
    <Routes><Route path="/notifications/:id?" element={<Notifications />} /></Routes>
  </MemoryRouter>, { wrapper: ViewHistoryProvider });

  expect(await screen.findByText("Loading item…")).toBeTruthy();
  await act(async () => resolveQueue?.([review]));
  expect(await screen.findByRole("button", { name: "Approve" })).toBeTruthy();
  expect(screen.queryByText("Loading item…")).toBeNull();
});

it("switches selections without showing the previous item in the panel", async () => {
  const second: QueueItemView = {
    ...review,
    id: "review-2",
    subjectHash: "review-2",
    choices: ["rejected"],
  };
  const fallback = api.call.getMockImplementation();
  if (!fallback) throw new Error("The queue mock is missing.");
  api.call.mockImplementation((route: string, input?: unknown) => route === "listQueue" ? Promise.resolve([review, second]) : fallback(route, input));
  const router = createMemoryRouter([{ path: "/notifications/:id?", element: <Notifications /> }], { initialEntries: ["/notifications/review-1"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });

  expect(await screen.findByText("review", { selector: "code" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
  await act(async () => router.navigate("/notifications/review-2"));
  expect(screen.queryByText("review", { selector: "code" })).toBeNull();
  expect(await screen.findByText("review-2", { selector: "code" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  expect(await screen.findByRole("button", { name: "Reject" })).toBeTruthy();
  expect(screen.queryByText("Loading item…")).toBeNull();
});

it("keeps resolved items out of the notification list", async () => {
  const fallback = api.call.getMockImplementation();
  if (!fallback) throw new Error("The queue mock is missing.");
  api.call.mockImplementation((route: string, input?: unknown) => route === "listQueue" ? Promise.resolve([review, resolved]) : fallback(route, input));
  render(<MemoryRouter initialEntries={["/notifications"]}>
    <Routes><Route path="/notifications/:id?" element={<Notifications />} /></Routes>
  </MemoryRouter>, { wrapper: ViewHistoryProvider });

  expect(await screen.findByText("Human step")).toBeTruthy();
  expect(document.querySelector('a[href="/notifications/resolved-1"]')).toBeNull();
});

it("loads a resolved item by id when its link is opened", async () => {
  const fallback = api.call.getMockImplementation();
  if (!fallback) throw new Error("The queue mock is missing.");
  api.call.mockImplementation((route: string, input?: { query?: { id?: string } }) => route === "listQueue"
    ? Promise.resolve(input?.query?.id === resolved.id ? [resolved] : [review])
    : fallback(route, input));
  render(<MemoryRouter initialEntries={["/notifications/resolved-1"]}>
    <Routes><Route path="/notifications/:id?" element={<Notifications />} /></Routes>
  </MemoryRouter>, { wrapper: ViewHistoryProvider });

  expect(await screen.findByText("Item resolved (approved).")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  expect(api.call).toHaveBeenCalledWith("listQueue", { query: { id: "resolved-1" } });
});
