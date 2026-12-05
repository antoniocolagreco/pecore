import { describe, expect, it } from "vitest";
import type { CodeReviewArtifact, Review } from "@pecore/schemas";
import { addReview, approvedCommit, emptyCodeReview, humanReview, markChangeRequestsAddressed, openChangeRequests, parseCodeReview, shouldSkipReview } from "./review";

const base = "a".repeat(40);
const head = "b".repeat(40);
const location = { path: "src/app.ts", side: "head" as const, startLine: 4, endLine: 5 };

function review(overrides: Partial<Review> = {}): Review {
  return {
    id: "review-1",
    author: { id: "code-review", name: "Code Review", type: "agent" },
    headSha: head,
    verdict: "changes_requested",
    summary: "One defect.",
    comments: [],
    changeRequests: [{
      id: "change-1",
      location,
      description: "Validate the input",
      reason: "The new path accepts any value.",
      status: "open",
    }],
    createdAt: "2026-12-05T10:00:00.000Z",
    ...overrides,
  };
}

const artifact: CodeReviewArtifact = {
  baseSha: base,
  reviews: [review()],
  riskSnippets: [{ location, description: "Validation change", riskAnalysis: "Changes API validation." }],
};

describe("code review versions", () => {
  it("parses a full artifact and rejects an old or malformed one", () => {
    expect(parseCodeReview(JSON.stringify(artifact))).toEqual(artifact);
    expect(parseCodeReview(JSON.stringify({ body: "", comments: [] }))).toBeNull();
    expect(parseCodeReview("{")).toBeNull();
  });

  it("adds a full human review and moves baseSha only on approval", () => {
    const changes = humanReview({
      id: "human-1",
      author: { id: "user", name: "Ash", type: "human" },
      headSha: head,
      choice: "changes_requested",
      draft: { summary: "Fix it", comments: [{ location: null, body: "General note" }] },
      commentId: () => "comment-1",
      createdAt: "2026-12-05T11:00:00.000Z",
    });
    expect(changes).toMatchObject({ verdict: "changes_requested", summary: "Fix it", comments: [{ id: "comment-1", location: null, body: "General note" }] });
    const changed = addReview(artifact, changes);
    expect(changed.baseSha).toBe(base);
    expect(changed.reviews).toHaveLength(2);
    expect(changed.riskSnippets).toEqual(artifact.riskSnippets);

    const approved = addReview(artifact, { ...changes, id: "human-2", verdict: "approved", headSha: "c".repeat(40) });
    expect(approved.baseSha).toBe("c".repeat(40));
    expect(approved.riskSnippets).toEqual([]);
  });

  it("marks every open change request addressed once and leaves resolved ones alone", () => {
    expect(markChangeRequestsAddressed(emptyCodeReview(base))).toBeNull();
    const resolved = addReview(artifact, review({ id: "review-2", changeRequests: [{ ...review().changeRequests[0]!, status: "resolved" }] }));
    expect(openChangeRequests(resolved)).toEqual([artifact.reviews[0]!.changeRequests[0]]);
    const addressed = markChangeRequestsAddressed(artifact);
    expect(addressed?.reviews.flatMap(({ changeRequests }) => changeRequests.map(({ status }) => status))).toEqual(["addressed"]);
    expect(markChangeRequestsAddressed(addressed!)).toBeNull();
  });

  it("moves baseSha to the approved commit without changing an unapproved review", () => {
    expect(approvedCommit(artifact, "c".repeat(40))).toBeNull();
    const humanApproved = addReview(artifact, review({ id: "human-1", author: { id: "user", name: "Ash", type: "human" }, verdict: "approved", headSha: head, changeRequests: [] }));
    expect(approvedCommit(humanApproved, "c".repeat(40))).toMatchObject({ baseSha: "c".repeat(40), riskSnippets: [] });
    expect(approvedCommit(humanApproved, "c".repeat(40))?.reviews).toHaveLength(2);
  });

  it("skips only when the setting is on and the latest artifact has no risky snippets", () => {
    expect(shouldSkipReview(null, true)).toBe(false);
    expect(shouldSkipReview(artifact, false)).toBe(false);
    expect(shouldSkipReview(artifact, true)).toBe(false);
    expect(shouldSkipReview({ ...artifact, riskSnippets: [] }, true)).toBe(true);
  });
});
