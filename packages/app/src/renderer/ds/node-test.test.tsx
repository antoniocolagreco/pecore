import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { NodeTestPanel } from "./node-test";

afterEach(cleanup);

it("renders test inputs, result, outputs and file changes", () => {
  render(<NodeTestPanel connected accountCommand={false} nodePresent sidecarReady
    inputs={[{ type: "spec", label: "Spec", description: "A feature and its scenarios.", required: true, value: "", mono: true }]}
    resetBusy={false} startBusy={false} stopBusy={false} answerBusy={false} canRun={false}
    missingError="Fill the Spec input." actionError={null} invalidNodeError={null} viewError={null}
    result={{ state: "completed", outcome: "success", failure: null, error: null, notice: null, question: null,
      outputs: [{ label: "Log", content: "Tests passed." }], files: [{ status: "M", path: "src/app.ts" }], diff: "diff --git a/src/app.ts b/src/app.ts" }}
    note="" onNoteChange={() => undefined} onInputChange={() => undefined} onRun={() => undefined} onStop={() => undefined}
    onReset={() => undefined} onAnswer={() => undefined} log={<span>Attempt log</span>} />);
  expect(screen.getByRole("heading", { name: "Test" })).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "Spec (required)" })).toBeTruthy();
  expect(screen.getByText("Completed")).toBeTruthy();
  expect(screen.getByText("Tests passed.")).toBeTruthy();
  expect(screen.getByText("src/app.ts")).toBeTruthy();
  expect(screen.getByText("Attempt log")).toBeTruthy();
});
