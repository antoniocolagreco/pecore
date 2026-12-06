import { expect, it } from "vitest";
import { ArtifactType, CodeReviewArtifact, NodeOutputType, PullRequestArtifact, ReviewDraft, ShaArtifact, SpecArtifact } from "./artifacts";

it("accepts a BDD scenario and rejects a spec with no scenarios or actions", () => {
  const scenario = { name: "Restore session", given: ["A saved session"], when: "The app starts", then: ["The session is restored"], examples: [{ mode: "dark" }] };
  expect(SpecArtifact.safeParse({ feature: "Restore sessions", scenarios: [scenario] }).success).toBe(true);
  expect(SpecArtifact.safeParse({ feature: "Restore sessions", scenarios: [] }).success).toBe(false);
  expect(SpecArtifact.safeParse({ feature: "Restore sessions", scenarios: [{ ...scenario, when: "" }] }).success).toBe(false);
});

const sha = "c".repeat(40);
const location = { path: "src/app.ts", side: "head" as const, startLine: 3, endLine: 3 };
const review = {
  id: "review-1",
  author: { id: "code-review", name: "Code Review", type: "agent" as const },
  headSha: sha,
  verdict: "changes_requested" as const,
  summary: "One defect.",
  comments: [{ id: "comment-1", location, body: "Use the existing schema." }],
  changeRequests: [{ id: "change-1", location, description: "Validate the input", reason: "The new path accepts any value.", status: "open" as const }],
  createdAt: "2026-12-05T10:00:00.000Z",
};

it("validates the code review artifact and its review, snippet and change request shapes", () => {
  const artifact = { baseSha: sha, reviews: [review], riskSnippets: [{ location: { ...location, endLine: 4 }, description: "Validation change", riskAnalysis: "Changes API validation." }] };
  expect(CodeReviewArtifact.safeParse(artifact).success).toBe(true);
  expect(CodeReviewArtifact.safeParse({ ...artifact, reviews: [{ ...review, verdict: "rejected" }] }).success).toBe(false);
  expect(CodeReviewArtifact.safeParse({ ...artifact, riskSnippets: [{ location: { ...location, side: "both" }, description: "x", riskAnalysis: "y" }] }).success).toBe(false);
  expect(CodeReviewArtifact.safeParse({ ...artifact, reviews: [{ ...review, changeRequests: [{ ...review.changeRequests[0], status: "fixed" }] }] }).success).toBe(false);
  expect(CodeReviewArtifact.safeParse({ ...artifact, reviews: [{ ...review, comments: [{ ...review.comments[0], location: { ...location, endLine: 2 } }] }] }).success).toBe(false);
});

it("accepts a human review draft with optional line comments", () => {
  expect(ReviewDraft.parse({})).toEqual({ summary: "", comments: [] });
  expect(ReviewDraft.safeParse({ summary: "Looks good", comments: [{ location: null, body: "General note" }] }).success).toBe(true);
});

it("allows a PR draft without a URL and reserves Diff for the engine", () => {
  expect(PullRequestArtifact.safeParse({ title: "Update API", body: "Use the request schema." }).success).toBe(true);
  expect(PullRequestArtifact.safeParse({ title: "", body: "", url: "branch" }).success).toBe(false);
  expect(ShaArtifact.safeParse(sha).success).toBe(true);
  expect(ShaArtifact.safeParse("c".repeat(64)).success).toBe(true);
  expect(ShaArtifact.safeParse("feature").success).toBe(false);
  expect(ArtifactType.safeParse("diff").success).toBe(true);
  expect(NodeOutputType.safeParse("diff").success).toBe(false);
  expect(NodeOutputType.options).toEqual(["spec", "code_review", "sha", "pull_request", "feedback", "log"]);
  expect(ArtifactType.safeParse("pull_request_state").success).toBe(true);
});
