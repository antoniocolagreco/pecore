import { describe, expect, it } from "vitest";
import { Node } from "@pecore/schemas";
import type { Artifact, HumanNode } from "@pecore/schemas";
import { humanArtifacts, humanItem, humanResult } from "./human";

const log: Artifact = { type: "log", jobId: "job", run: "check", name: "log.txt", sha256: "b".repeat(64), filesHash: "tree" };
const diff: Artifact = { type: "diff", jobId: "job", run: "build", name: "diff.patch", sha256: "c".repeat(64), filesHash: "tree" };
const review: Artifact = { type: "code_review", jobId: "job", run: "review", name: "code_review.json", sha256: "d".repeat(64), filesHash: "tree" };
const outdatedReview: Artifact = { type: "code_review", jobId: "job", run: "old-review", name: "code_review.json", sha256: "e".repeat(64), filesHash: "old-tree" };
const spec: Artifact = { type: "spec", jobId: "job", run: "spec", name: "spec.json", sha256: "f".repeat(64), filesHash: "tree" };

function human(fields: Record<string, unknown>): HumanNode {
  const node = Node.parse({ name: "review", description: "Review the job", kind: "human", interface: "code-review",
    outcomes: ["approved", "changes_requested", "rejected"],
    outputs: { approved: "code_review", changes_requested: "code_review", rejected: "code_review" }, ...fields });
  if (node.kind !== "human") throw new Error("Expected a human node");
  return node;
}

describe("human interfaces", () => {
  it("shows the job diff and the latest code review for a code review", () => {
    expect(humanArtifacts(human({}), diff, [log, outdatedReview, review, spec], review)).toEqual([diff, review]);
    expect(humanArtifacts(human({}), undefined, [review], review)).toEqual([]);
  });

  it("shows only the diff when the latest code review is for another tree", () => {
    expect(humanArtifacts(human({}), diff, [outdatedReview], undefined)).toEqual([diff]);
  });

  it("shows what the read nodes produced for a report review and a decision", () => {
    expect(humanArtifacts(human({ interface: "report-review", outputs: { changes_requested: "feedback" } }), diff, [spec, log, diff], undefined)).toEqual([spec, log]);
    expect(humanArtifacts(human({ interface: "decision", outcomes: ["yes", "no"], outputs: {} }), diff, [spec], undefined)).toEqual([spec]);
  });

  it("puts the interface, the shown files and the outcomes that take a note in the item", () => {
    const item = humanItem("run", "review", human({}), [diff, review], "tree");
    const stale = humanItem("run", "review", human({}), [diff], "tree", undefined, undefined, true);
    expect(item.subject).toMatchObject({ interface: "code-review", show: [diff, review], notes: ["approved", "changes_requested", "rejected"], description: "Review the job" });
    expect(stale.subject).toMatchObject({ show: [diff], staleReview: true });
    expect(item.choices).toEqual(["approved", "changes_requested", "rejected"]);
  });

  it("asks the decision's question", () => {
    const item = humanItem("run", "pick", human({ interface: "decision", outcomes: ["yes", "no"], outputs: {} }), [], "tree", " Ship it? ");
    expect(item.subject).toMatchObject({ interface: "decision", description: "Ship it?", notes: [] });
  });

  it("keeps the note only on outcomes that produce text", () => {
    const report = human({ interface: "report-review", outputs: { changes_requested: "feedback" } });
    expect(humanResult(report, "changes_requested", "rename x")).toEqual({ outcome: "changes_requested", userNote: "rename x" });
    expect(humanResult(human({}), "approved", "looks good")).toEqual({ outcome: "approved", userNote: null });
    expect(() => humanResult(human({}), "merge", null)).toThrow();
  });
});
