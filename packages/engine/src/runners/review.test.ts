import { describe, expect, it } from "vitest";
import type { CodeReviewArtifact, Review } from "@pecore/schemas";
import { addReview, advanceBaseSha, composeCodeReview, emptyCodeReview, humanReview, markChangeRequestsAddressed, parseCodeReview, shouldSkipReview } from "./review";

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

let ids = 0;
const newId = () => `new-${++ids}`;

describe("code review versions", () => {
  it("parses a full artifact and rejects an old or malformed one", () => {
    expect(parseCodeReview(JSON.stringify(artifact))).toEqual(artifact);
    expect(parseCodeReview(JSON.stringify({ body: "", comments: [] }))).toBeNull();
    expect(parseCodeReview("{")).toBeNull();
  });

  it("adds a human review without moving baseSha or clearing the risky snippets", () => {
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
  });

  it("moves baseSha only when the engine advances it and records the approved commit on the approval", () => {
    const humanApproved = addReview(artifact, review({ id: "human-1", author: { id: "user", name: "Ash", type: "human" }, verdict: "approved", changeRequests: [] }));
    const advanced = advanceBaseSha(humanApproved, "c".repeat(40), "human-1");
    expect(advanced).toMatchObject({ baseSha: "c".repeat(40), riskSnippets: [] });
    expect(advanced.reviews.at(-1)).toMatchObject({ id: "human-1", headSha: "c".repeat(40), verdict: "approved" });
  });

  it("marks every open change request addressed once and leaves resolved ones alone", () => {
    expect(markChangeRequestsAddressed(emptyCodeReview(base))).toBeNull();
    const addressed = markChangeRequestsAddressed(artifact);
    expect(addressed?.reviews.flatMap(({ changeRequests }) => changeRequests.map(({ status }) => status))).toEqual(["addressed"]);
    expect(markChangeRequestsAddressed(addressed!)).toBeNull();
  });

  it("skips only when the setting is on and the current artifact has no risky snippets", () => {
    expect(shouldSkipReview(null, true)).toBe(false);
    expect(shouldSkipReview(artifact, false)).toBe(false);
    expect(shouldSkipReview(artifact, true)).toBe(false);
    expect(shouldSkipReview({ ...artifact, riskSnippets: [] }, true)).toBe(true);
  });
});

describe("producer output", () => {
  it("keeps every trusted review and adds only the producer's own review with engine identity", () => {
    const output: CodeReviewArtifact = {
      ...artifact,
      baseSha: "c".repeat(40),
      reviews: [review({ id: "agent-2", author: { id: "human", name: "Human", type: "agent" }, headSha: "c".repeat(40), verdict: "approved", changeRequests: [], createdAt: "1999-01-01T00:00:00.000Z" })],
      riskSnippets: [],
    };
    const composed = composeCodeReview({
      trusted: artifact, output, baseSha: base, headSha: head, producer: { id: "code-review", name: "Code Review" },
      createdAt: "2026-12-05T12:00:00.000Z", newId,
    });
    expect(composed).toMatchObject({ ok: true });
    if (!composed.ok) return;
    expect(composed.value.baseSha).toBe(base);
    expect(composed.value.reviews).toHaveLength(2);
    expect(composed.value.reviews[0]).toEqual(artifact.reviews[0]);
    expect(composed.value.reviews[1]).toMatchObject({
      author: { id: "code-review", name: "Code Review", type: "agent" },
      headSha: head,
      verdict: "approved",
      createdAt: "2026-12-05T12:00:00.000Z",
    });
  });

  it("refuses a producer that adds or changes a human review", () => {
    const output: CodeReviewArtifact = {
      ...artifact,
      reviews: [review({ id: "human", author: { id: "user", name: "Ash", type: "human" }, verdict: "approved" })],
    };
    expect(composeCodeReview({
      trusted: artifact, output, baseSha: base, headSha: head, producer: { id: "code-review", name: "Code Review" },
      createdAt: "2026-12-05T12:00:00.000Z", newId,
    })).toEqual({ ok: false, errors: ["A code review producer cannot add or change a human review."] });
  });

  it("keeps trusted reviews and applies change-request status and location updates by description", () => {
    const moved = { ...location, startLine: 9, endLine: 10 };
    const output: CodeReviewArtifact = {
      ...artifact,
      reviews: [review({ id: "agent-2", changeRequests: [{ ...review().changeRequests[0]!, location: moved, status: "resolved" }] })],
    };
    const composed = composeCodeReview({
      trusted: artifact, output, baseSha: base, headSha: head, producer: { id: "review", name: "Review" },
      createdAt: "2026-12-05T12:00:00.000Z", newId,
    });
    expect(composed).toMatchObject({ ok: true });
    if (!composed.ok) return;
    expect(composed.value.reviews[0]?.changeRequests[0]).toMatchObject({ description: "Validate the input", reason: "The new path accepts any value.", location: moved, status: "resolved" });
    expect(composed.value.reviews[1]?.changeRequests).toEqual([]);
  });
});
