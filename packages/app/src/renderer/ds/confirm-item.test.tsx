import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { QueueItemView } from "@pecore/schemas";
import { afterEach, expect, it } from "vitest";
import { ConfirmItemDetail } from "./confirm-item";

afterEach(cleanup);

const item: QueueItemView = {
  id: "item-1",
  projectId: "shop",
  jobId: "job-1",
  kind: "human-node",
  subject: {
    interface: "decision",
    node: "review",
    description: "Approve the plan",
    notes: ["approved"],
    show: [],
    filesHash: "abc",
    job: { title: "Fix login timeout", request: "Keep the page after sign-in." },
  },
  subjectHash: "abc",
  choices: ["approved", "rejected"],
  state: "open",
  choice: null,
  note: null,
  createdAt: 1,
  resolvedAt: null,
};

it("renders a decision with its outcomes and snapshot hash", () => {
  render(<MemoryRouter><ConfirmItemDetail item={item} replacement={undefined} connected locked={false} submitted={null} title="Decision"
    line={null} comments={[]} inline="" note="" noteDescription="" acceptsNote busy={false} error={null}
    onComment={undefined} onCloseComment={() => undefined} onInlineChange={() => undefined} onAddComment={() => undefined}
    onRemoveComment={() => undefined} onNoteChange={() => undefined} onAnswer={() => undefined} renderArtifact={() => null} /></MemoryRouter>);
  expect(screen.getByText("Decision")).toBeTruthy();
  expect(screen.getByText("Node: review")).toBeTruthy();
  expect(screen.getByText("Approve")).toBeTruthy();
  expect(screen.getByText("Reject")).toBeTruthy();
  expect(screen.getByText(/SHA-256/)).toBeTruthy();
});

it("warns when the shown code review is out of date", () => {
  const stale: QueueItemView = {
    ...item,
    subject: {
      interface: "code-review",
      node: "human",
      description: "Review the change",
      notes: ["approved", "changes_requested", "rejected"],
      show: [],
      filesHash: "tree",
      staleReview: true,
    },
  };
  render(<MemoryRouter><ConfirmItemDetail item={stale} replacement={undefined} connected locked={false} submitted={null} title="Code review"
    line={null} comments={[]} inline="" note="" noteDescription="" acceptsNote busy={false} error={null}
    onComment={undefined} onCloseComment={() => undefined} onInlineChange={() => undefined} onAddComment={() => undefined}
    onRemoveComment={() => undefined} onNoteChange={() => undefined} onAnswer={() => undefined} renderArtifact={() => null} /></MemoryRouter>);
  expect(screen.getByText(/latest code review is out of date/)).toBeTruthy();
});
