import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import type { Artifact, QueueItemView } from "@pecore/schemas";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Data } from "../api/hooks";
import { ConfirmItem } from "./ConfirmItem";
import { ViewHistoryProvider } from "./ViewHistoryProvider";

const api = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => true, onLive: () => () => undefined, useLive: () => undefined }));

function item(id: string, title: string): QueueItemView {
  return {
    id,
    projectId: "shop",
    jobId: `job-${id}`,
    kind: "human-node",
    subject: {
      interface: "decision",
      node: "review",
      description: title,
      notes: ["approved"],
      show: [],
      filesHash: "abc",
      job: { title, request: "Keep the page after sign-in." },
    },
    subjectHash: id,
    choices: ["approved", "rejected"],
    state: "open",
    choice: null,
    note: null,
    hasRemovedArtifacts: false,
    createdAt: 1,
    resolvedAt: null,
  };
}

function queueOf(items: QueueItemView[]): Data<QueueItemView[]> {
  return { data: items, error: null, loading: false, reload: async () => undefined };
}

function pendingQueue(): Data<QueueItemView[]> {
  return { data: undefined, error: null, loading: true, reload: async () => undefined };
}

beforeEach(() => {
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "answerQueue") return {};
    throw new Error(`Unexpected route ${route}`);
  });
});

afterEach(cleanup);

function reviewItem(): { item: QueueItemView; diff: Artifact } {
  const diff: Artifact = { type: "diff", jobId: "job-review", run: "review-0", name: "review.patch", sha256: "1".repeat(64), filesHash: "tree" };
  const item: QueueItemView = {
    id: "review",
    projectId: "shop",
    jobId: "job-review",
    kind: "human-node",
    subject: {
      interface: "code-review",
      node: "human",
      description: "Review the change",
      notes: ["approved", "changes_requested", "rejected"],
      show: [diff],
      filesHash: "tree",
      job: { title: "Review the login", request: "Keep the page after sign-in." },
    },
    subjectHash: "review-hash",
    choices: ["approved", "changes_requested", "rejected"],
    state: "open",
    choice: null,
    note: null,
    hasRemovedArtifacts: false,
    createdAt: 1,
    resolvedAt: null,
  };
  return { item, diff };
}

it("sends the code-review summary and inline comments with the answer", async () => {
  const { item: review, diff } = reviewItem();
  const patch: string = "diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -0,0 +1 @@\n+export const app = 1;\n";
  api.call.mockImplementation(async (route: string, request?: { params?: { job?: string; run?: string; name?: string } }) => {
    if (route === "getArtifact") return { artifact: diff, content: patch };
    if (route === "answerQueue") return {};
    throw new Error(`Unexpected route ${route} ${JSON.stringify(request)}`);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><ConfirmItem itemId="review" queue={queueOf([review])} /></MemoryRouter>, { wrapper: ViewHistoryProvider });
  expect(await screen.findByText("Review the change")).toBeTruthy();
  expect(screen.getByText("Optional: the review summary")).toBeTruthy();
  await user.click(await screen.findByRole("button", { name: "Comment on line 1" }));
  await user.type(screen.getByRole("textbox", { name: "Comment" }), "Use the parsed URL.");
  await user.click(screen.getByRole("button", { name: "Add comment" }));
  await user.type(screen.getByRole("textbox", { name: "Note" }), "One fix before approval.");
  await user.click(screen.getByRole("button", { name: "Request changes" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("answerQueue", expect.objectContaining({
    params: { id: "review" },
    body: {
      choice: "changes_requested",
      note: "One fix before approval.",
      hash: "review-hash",
      input: {
        summary: "One fix before approval.",
        comments: [{ location: { path: "app.ts", side: "head", startLine: 1, endLine: 1 }, body: "Use the parsed URL." }],
      },
    },
  })));
});

it("starts item B open with empty comments and note after answering item A", async () => {
  const user = userEvent.setup();
  const queue = queueOf([item("a", "Approve item A"), item("b", "Approve item B")]);
  const { rerender } = render(<MemoryRouter><ConfirmItem itemId="a" queue={queue} /></MemoryRouter>);
  expect(await screen.findByText("Approve item A", { selector: "div" })).toBeTruthy();
  await user.type(screen.getByRole("textbox", { name: "Note" }), "Keep the old header");
  await user.click(screen.getByRole("button", { name: "Approve" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("answerQueue", expect.objectContaining({ params: { id: "a" } })));
  rerender(<MemoryRouter><ConfirmItem itemId="b" queue={queue} /></MemoryRouter>);
  expect(await screen.findByText("Approve item B", { selector: "div" })).toBeTruthy();
  expect(screen.queryByText(/Item resolved/)).toBeNull();
  expect(screen.queryByText("Approve item A", { selector: "div" })).toBeNull();
  expect((screen.getByRole("textbox", { name: "Note" }) as HTMLTextAreaElement).value).toBe("");
  expect(screen.queryByRole("list", { name: "Comments" })).toBeNull();
  expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
});

it("shows a detail skeleton while the selected item loads", async () => {
  const { rerender } = render(<MemoryRouter><ConfirmItem itemId="a" queue={pendingQueue()} /></MemoryRouter>);
  expect(await screen.findByText("Loading item…")).toBeTruthy();
  rerender(<MemoryRouter><ConfirmItem itemId="a" queue={queueOf([item("a", "Approve item A")])} /></MemoryRouter>);
  expect(await screen.findByText("Approve item A", { selector: "div" })).toBeTruthy();
  expect(screen.queryByText("Loading item…")).toBeNull();
});

it("replaces the previous item with a skeleton while the next one loads", async () => {
  const first = item("a", "Approve item A");
  api.call.mockImplementation((route: string) => route === "listQueue"
    ? new Promise(() => undefined)
    : Promise.reject(new Error(`Unexpected route ${route}`)));
  const { rerender } = render(<MemoryRouter><ConfirmItem itemId="a" queue={queueOf([first])} /></MemoryRouter>);
  expect(screen.getByText("Approve item A", { selector: "div" })).toBeTruthy();
  rerender(<MemoryRouter><ConfirmItem itemId="b" queue={{ data: [first], error: null, loading: true, reload: async () => undefined }} /></MemoryRouter>);
  expect(screen.queryByText("Approve item A", { selector: "div" })).toBeNull();
  expect(await screen.findByText("Loading item…")).toBeTruthy();
});

it("loads a resolved item by id when the open list does not contain it", async () => {
  const resolved: QueueItemView = { ...item("resolved", "Resolved item"), state: "resolved", choice: "approved" };
  api.call.mockImplementation(async (route: string, input?: { query?: { id?: string } }) => {
    if (route === "listQueue" && input?.query?.id === "resolved") return [resolved];
    throw new Error(`Unexpected route ${route}`);
  });
  render(<MemoryRouter><ConfirmItem itemId="resolved" queue={queueOf([])} /></MemoryRouter>);
  expect(await screen.findByText("Item resolved (approved).")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  expect(api.call).toHaveBeenCalledWith("listQueue", { query: { id: "resolved" } });
});

it("keeps the answered item visible while the open list drops it", async () => {
  const user = userEvent.setup();
  const first = item("a", "Approve item A");
  const queue = queueOf([first]);
  api.call.mockImplementation((route: string) => {
    if (route === "answerQueue") return Promise.resolve({});
    if (route === "listQueue") return new Promise(() => undefined);
    return Promise.reject(new Error(`Unexpected route ${route}`));
  });
  const { rerender } = render(<MemoryRouter><ConfirmItem itemId="a" queue={queue} /></MemoryRouter>);
  await user.click(screen.getByRole("button", { name: "Approve" }));
  expect(await screen.findByText("Item resolved (approved).")).toBeTruthy();
  rerender(<MemoryRouter><ConfirmItem itemId="a" queue={{ ...queue, data: [] }} /></MemoryRouter>);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
  expect(screen.getByText("Item resolved (approved).")).toBeTruthy();
  expect(screen.queryByText("Loading item…")).toBeNull();
});

it("shows not found when the lookup finishes empty after the item disappears", async () => {
  const user = userEvent.setup();
  const first = item("a", "Approve item A");
  const queue = queueOf([first]);
  api.call.mockImplementation((route: string) => {
    if (route === "answerQueue") return Promise.resolve({});
    if (route === "listQueue") return Promise.resolve([]);
    return Promise.reject(new Error(`Unexpected route ${route}`));
  });
  const { rerender } = render(<MemoryRouter><ConfirmItem itemId="a" queue={queue} /></MemoryRouter>);
  await user.click(screen.getByRole("button", { name: "Approve" }));
  expect(await screen.findByText("Item resolved (approved).")).toBeTruthy();
  rerender(<MemoryRouter><ConfirmItem itemId="a" queue={{ ...queue, data: [] }} /></MemoryRouter>);
  expect(await screen.findByText("Item not found")).toBeTruthy();
  expect(screen.queryByText("Item resolved (approved).")).toBeNull();
});

it("keeps the selected item visible during a background refresh", async () => {
  const first = item("a", "Approve item A");
  const queue = queueOf([first]);
  const { rerender } = render(<MemoryRouter><ConfirmItem itemId="a" queue={queue} /></MemoryRouter>);
  expect(screen.getByText("Approve item A", { selector: "div" })).toBeTruthy();
  rerender(<MemoryRouter><ConfirmItem itemId="a" queue={{ ...queue, loading: true }} /></MemoryRouter>);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
  expect(screen.getByText("Approve item A", { selector: "div" })).toBeTruthy();
  expect(screen.queryByText("Loading item…")).toBeNull();
});

it("shows the empty and error states only after the request finishes", async () => {
  let resolveLookup: ((value: QueueItemView[]) => void) | undefined;
  api.call.mockImplementation((route: string) => route === "listQueue"
    ? new Promise((resolve) => { resolveLookup = resolve; })
    : Promise.reject(new Error(`Unexpected route ${route}`)));
  const { rerender } = render(<MemoryRouter><ConfirmItem itemId="missing" queue={queueOf([])} /></MemoryRouter>);
  expect(screen.queryByText("Item not found")).toBeNull();
  expect(await screen.findByText("Loading item…")).toBeTruthy();
  await act(async () => resolveLookup?.([]));
  expect(await screen.findByText("Item not found")).toBeTruthy();
  expect(screen.queryByText("Loading item…")).toBeNull();

  rerender(<MemoryRouter><ConfirmItem itemId="a" queue={{ data: undefined, error: new Error("Queue unavailable"), loading: true, reload: async () => undefined }} /></MemoryRouter>);
  expect(screen.queryByText("Queue unavailable")).toBeNull();
  expect(await screen.findByText("Loading item…")).toBeTruthy();
  rerender(<MemoryRouter><ConfirmItem itemId="a" queue={{ data: undefined, error: new Error("Queue unavailable"), loading: false, reload: async () => undefined }} /></MemoryRouter>);
  expect(screen.getByText("Queue unavailable")).toBeTruthy();
  expect(screen.queryByText("Item not found")).toBeNull();
  expect(screen.queryByText("Loading item…")).toBeNull();
});

it("locks a cancelled code review without loading its removed artifacts and links to the newest open item", async () => {
  const cancelled = { ...reviewItem().item, id: "old", state: "cancelled" as const, hasRemovedArtifacts: true };
  const newest = { ...reviewItem().item, id: "new", jobId: cancelled.jobId };
  render(<MemoryRouter><ConfirmItem itemId="old" queue={queueOf([cancelled, newest])} /></MemoryRouter>, { wrapper: ViewHistoryProvider });
  expect(await screen.findByText("Item cancelled.")).toBeTruthy();
  expect(screen.getByText("This item was cancelled. Its files and artifacts are not shown here.")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open newest item" }).getAttribute("href")).toBe("/notifications/new");
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  expect(api.call.mock.calls.some(([route]) => route === "getArtifact")).toBe(false);
});

it("shows the artifacts of a code review cancelled without a restart", async () => {
  const { item: review, diff } = reviewItem();
  const cancelled: QueueItemView = { ...review, state: "cancelled" };
  const patch: string = "diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -0,0 +1 @@\n+export const app = 1;\n";
  api.call.mockImplementation(async (route: string) => {
    if (route === "getArtifact") return { artifact: diff, content: patch };
    throw new Error(`Unexpected route ${route}`);
  });
  render(<MemoryRouter><ConfirmItem itemId="review" queue={queueOf([cancelled])} /></MemoryRouter>, { wrapper: ViewHistoryProvider });
  expect(await screen.findByText("Item cancelled.")).toBeTruthy();
  expect(await screen.findByText("1 file changed")).toBeTruthy();
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("getArtifact", expect.objectContaining({ params: expect.objectContaining({ job: "job-review" }) })));
  expect(screen.queryByText(/files and artifacts are not shown/)).toBeNull();
});

it("does not load artifacts removed by a restart for a resolved item", async () => {
  const { item: review } = reviewItem();
  const restarted: QueueItemView = { ...review, state: "resolved", choice: "approved", hasRemovedArtifacts: true };
  render(<MemoryRouter><ConfirmItem itemId="review" queue={queueOf([restarted])} /></MemoryRouter>, { wrapper: ViewHistoryProvider });
  expect(await screen.findByText("Item resolved (approved).")).toBeTruthy();
  expect(screen.getByText("This item is from before a restart. Its files and artifacts are not shown here.")).toBeTruthy();
  expect(screen.queryByText("1 file changed")).toBeNull();
  expect(api.call.mock.calls.some(([route]) => route === "getArtifact")).toBe(false);
});

it("keeps the artifacts of a resolved code review", async () => {
  const { item: review, diff } = reviewItem();
  const resolved: QueueItemView = { ...review, state: "resolved", choice: "approved" };
  const patch: string = "diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -0,0 +1 @@\n+export const app = 1;\n";
  api.call.mockImplementation(async (route: string) => {
    if (route === "getArtifact") return { artifact: diff, content: patch };
    throw new Error(`Unexpected route ${route}`);
  });
  render(<MemoryRouter><ConfirmItem itemId="review" queue={queueOf([resolved])} /></MemoryRouter>, { wrapper: ViewHistoryProvider });
  expect(await screen.findByText("Item resolved (approved).")).toBeTruthy();
  expect(await screen.findByText("1 file changed")).toBeTruthy();
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("getArtifact", expect.objectContaining({ params: expect.objectContaining({ job: "job-review" }) })));
  expect(screen.queryByText(/This item was cancelled/)).toBeNull();
});

it("keeps the artifacts of a submitted code review", async () => {
  const { item: review, diff } = reviewItem();
  const patch: string = "diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -0,0 +1 @@\n+export const app = 1;\n";
  api.call.mockImplementation(async (route: string) => {
    if (route === "getArtifact") return { artifact: diff, content: patch };
    if (route === "answerQueue") return {};
    throw new Error(`Unexpected route ${route}`);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><ConfirmItem itemId="review" queue={queueOf([review])} /></MemoryRouter>, { wrapper: ViewHistoryProvider });
  expect(await screen.findByText("Review the change")).toBeTruthy();
  expect(await screen.findByText("1 file changed")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Approve" }));
  expect(await screen.findByText("Item resolved (approved).")).toBeTruthy();
  expect(screen.getByText("1 file changed")).toBeTruthy();
  expect(screen.queryByText(/This item was cancelled/)).toBeNull();
});
