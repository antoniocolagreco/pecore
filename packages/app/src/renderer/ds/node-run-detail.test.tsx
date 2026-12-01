import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { NodeRunDetail } from "./node-run-detail";

afterEach(cleanup);

it("renders the run summary, attempts and artifacts", () => {
  render(<NodeRunDetail
    summary={{ title: "write-code · Round 1", duration: "2m 10s", state: "completed", outcome: "success", failure: null, waiting: null }}
    nodeName="write-code" icons={undefined} connected
    earlier={[]} hasEarlier={false} earlierPages={null} onSelectRun={() => undefined}
    attempts={[{ id: "attempt-1", label: "Attempt 1", profile: "Claude Code", model: "opus", tokens: "12,400 in · 1,830 out", cost: "$0.21", endReason: "success" }]}
    hasAttempts attemptPages={null}
    artifacts={[{ key: "artifact-1", label: "diff" }]} hasArtifacts artifactPages={null} selectedArtifact={null} onSelectArtifact={() => undefined}
    artifactContent={<span>Artifact content</span>} log={<span>Attempt log</span>} />);
  expect(screen.getByText("write-code · Round 1")).toBeTruthy();
  expect(screen.getAllByText("success").length).toBeGreaterThan(0);
  expect(screen.getByText("Attempt 1")).toBeTruthy();
  expect(screen.getByRole("button", { name: "diff" })).toBeTruthy();
  expect(screen.getByText("Artifact content")).toBeTruthy();
  expect(screen.getByText("Attempt log")).toBeTruthy();
});

it("keeps groups from full lists when the current page is empty", () => {
  render(<NodeRunDetail
    summary={{ title: "write-code · Round 1", duration: "2m 10s", state: "running", outcome: null, failure: null, waiting: null }}
    nodeName="write-code" icons={undefined} connected
    earlier={[]} hasEarlier earlierPages={null} onSelectRun={() => undefined}
    attempts={[]} hasAttempts attemptPages={null}
    artifacts={[]} hasArtifacts artifactPages={null} selectedArtifact={null} onSelectArtifact={() => undefined} />);
  expect(screen.getByText("Earlier runs")).toBeTruthy();
  expect(screen.getByText("Artifacts")).toBeTruthy();
  expect(screen.queryByText("No attempts for this run.")).toBeNull();
});
