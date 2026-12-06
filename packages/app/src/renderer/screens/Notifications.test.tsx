import { cleanup, render, screen } from "@testing-library/react";
import type { JobView, PendingQuestionView, QueueItemView } from "@pecore/schemas";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { Notifications } from "./Notifications";

const api = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => true, onLive: () => () => undefined }));

const job: JobView = {
  id: "job-1", title: "Fix login", projectId: "demo", workflow: "bugfix", state: "waiting", waitingReason: "human",
  failureReason: null, parentJobId: null, baseBranch: "main", base: null, target: "main", branch: "factory/job-1",
  archived: false, mergedAt: null, createdAt: 1, updatedAt: 2,
};
const review: QueueItemView = {
  id: "review-1", projectId: "demo", jobId: "job-1", kind: "human-node", subject: { interface: "decision" }, subjectHash: "review",
  choices: ["approved", "rejected"], state: "open", choice: null, note: null, createdAt: 1000, resolvedAt: null,
};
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
