import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import type { Artifact, QueueItemView } from "@pecore/schemas";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
    createdAt: 1,
    resolvedAt: null,
  };
}

beforeEach(() => {
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "listQueue") return [item("a", "Approve item A"), item("b", "Approve item B")];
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
    createdAt: 1,
    resolvedAt: null,
  };
  return { item, diff };
}

it("sends the code-review summary and inline comments with the answer", async () => {
  const { item: review, diff } = reviewItem();
  const patch: string = "diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -0,0 +1 @@\n+export const app = 1;\n";
  api.call.mockImplementation(async (route: string, request?: { params?: { job?: string; run?: string; name?: string } }) => {
    if (route === "listQueue") return [review];
    if (route === "getArtifact") return { artifact: diff, content: patch };
    if (route === "answerQueue") return {};
    throw new Error(`Unexpected route ${route} ${JSON.stringify(request)}`);
  });
  const user = userEvent.setup();
  render(<MemoryRouter><ConfirmItem itemId="review" /></MemoryRouter>, { wrapper: ViewHistoryProvider });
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
  const { rerender } = render(<MemoryRouter><ConfirmItem itemId="a" /></MemoryRouter>);
  expect(await screen.findByText("Approve item A", { selector: "div" })).toBeTruthy();
  await user.type(screen.getByRole("textbox", { name: "Note" }), "Keep the old header");
  await user.click(screen.getByRole("button", { name: "Approve" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("answerQueue", expect.objectContaining({ params: { id: "a" } })));
  rerender(<MemoryRouter><ConfirmItem itemId="b" /></MemoryRouter>);
  expect(await screen.findByText("Approve item B", { selector: "div" })).toBeTruthy();
  expect(screen.queryByText(/Item resolved/)).toBeNull();
  expect((screen.getByRole("textbox", { name: "Note" }) as HTMLTextAreaElement).value).toBe("");
  expect(screen.queryByRole("list", { name: "Comments" })).toBeNull();
  expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
});
