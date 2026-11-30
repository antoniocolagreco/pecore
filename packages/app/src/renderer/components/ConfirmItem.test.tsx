import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import type { QueueItemView } from "@pecore/schemas";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmItem } from "./ConfirmItem";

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
