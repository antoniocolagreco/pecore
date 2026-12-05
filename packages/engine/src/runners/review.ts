import { CodeReviewArtifact } from "@pecore/schemas";
import type { ChangeRequest, Review, ReviewDraft } from "@pecore/schemas";

export function parseCodeReview(content: string | Buffer): CodeReviewArtifact | null {
  try {
    const parsed = CodeReviewArtifact.safeParse(JSON.parse(content.toString()));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function emptyCodeReview(baseSha: string): CodeReviewArtifact {
  return { baseSha, reviews: [], riskSnippets: [] };
}

export function reviewVerdict(choice: string): Review["verdict"] {
  return choice === "approved" ? "approved" : "changes_requested";
}

export function humanReview(input: {
  id: string;
  author: Review["author"];
  headSha: string;
  choice: string;
  draft: ReviewDraft;
  commentId(): string;
  createdAt: string;
}): Review {
  return {
    id: input.id,
    author: input.author,
    headSha: input.headSha,
    verdict: reviewVerdict(input.choice),
    summary: input.draft.summary,
    comments: input.draft.comments.map(({ location, body }) => ({ id: input.commentId(), location, body })),
    changeRequests: [],
    createdAt: input.createdAt,
  };
}

export function addReview(review: CodeReviewArtifact, added: Review): CodeReviewArtifact {
  return {
    baseSha: added.verdict === "approved" ? added.headSha : review.baseSha,
    reviews: [...review.reviews, added],
    riskSnippets: added.verdict === "approved" ? [] : review.riskSnippets,
  };
}

export function openChangeRequests(review: CodeReviewArtifact): ChangeRequest[] {
  return review.reviews.flatMap(({ changeRequests }) => changeRequests).filter(({ status }) => status === "open");
}

export function markChangeRequestsAddressed(review: CodeReviewArtifact): CodeReviewArtifact | null {
  if (openChangeRequests(review).length === 0) return null;
  return {
    ...review,
    reviews: review.reviews.map((entry) => ({
      ...entry,
      changeRequests: entry.changeRequests.map((request) => request.status === "open" ? { ...request, status: "addressed" as const } : request),
    })),
  };
}

export function approvedCommit(review: CodeReviewArtifact, sha: string): CodeReviewArtifact | null {
  const approved: boolean = review.reviews.some((entry) => entry.author.type === "human" && entry.verdict === "approved");
  if (!approved || review.baseSha === sha) return null;
  return { ...review, baseSha: sha, riskSnippets: [] };
}

export function shouldSkipReview(review: CodeReviewArtifact | null, skipWhenNoRiskSnippets: boolean): boolean {
  return skipWhenNoRiskSnippets && review !== null && review.riskSnippets.length === 0;
}
