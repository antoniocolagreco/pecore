import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { JobControls } from "./job-controls";
import type { JobControlAction } from "./job-controls";

afterEach(cleanup);

const disabled: Record<JobControlAction, boolean> = {
  pauseJob: false,
  playJob: false,
  stopJob: false,
  resumeJob: false,
  restartJob: false,
  realignJob: false,
  archiveJob: false,
  deleteJob: false,
};

it("sets the error flag only for a real error", () => {
  const { rerender } = render(<JobControls job={{ title: "Fix login", target: "main" }} connected busy={false} enabled={disabled}
    error={null} hasInspectError={false} inspectError={<span>Still loading</span>} onRun={async () => true} onClear={() => undefined} />);
  expect(document.querySelector("[data-job-controls]")?.getAttribute("data-error")).toBeNull();
  rerender(<JobControls job={{ title: "Fix login", target: "main" }} connected busy={false} enabled={disabled}
    error={null} hasInspectError inspectError={<span>Could not read the workflow</span>} onRun={async () => true} onClear={() => undefined} />);
  expect(document.querySelector("[data-job-controls]")?.getAttribute("data-error")).toBe("true");
});

it("closes the dialog after the action even when it fails", async () => {
  const user = userEvent.setup();
  const onRun = vi.fn(async () => false);
  render(<JobControls job={{ title: "Fix login", target: "main" }} connected busy={false} enabled={{ ...disabled, deleteJob: true }}
    error="Delete failed." hasInspectError={false} onRun={onRun} onClear={() => undefined} />);
  await user.click(screen.getByRole("button", { name: "More actions" }));
  await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
  expect(await screen.findByRole("dialog", { name: "Delete “Fix login”?" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Delete “Fix login”?" })).toBeNull());
  expect(onRun).toHaveBeenCalledWith("deleteJob", undefined);
});

it("asks before restarting and then runs the restart action", async () => {
  const user = userEvent.setup();
  const onRun = vi.fn(async () => true);
  render(<JobControls job={{ title: "Fix login", target: "main" }} connected busy={false} enabled={{ ...disabled, restartJob: true }}
    error={null} hasInspectError={false} onRun={onRun} onClear={() => undefined} />);
  await user.click(screen.getByRole("button", { name: "More actions" }));
  await user.click(await screen.findByRole("menuitem", { name: "Restart" }));
  expect(await screen.findByRole("dialog", { name: "Restart “Fix login”?" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Restart" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Restart “Fix login”?" })).toBeNull());
  expect(onRun).toHaveBeenCalledWith("restartJob", undefined);
});
