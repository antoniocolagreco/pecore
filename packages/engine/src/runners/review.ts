import { CodeReviewArtifact } from "@pecore/schemas";
import type { ChangeRequest, Review, ReviewDraft, Snippet } from "@pecore/schemas";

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
  return { ...review, reviews: [...review.reviews, added] };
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

export function advanceBaseSha(review: CodeReviewArtifact, sha: string, approvalId: string): CodeReviewArtifact {
  return {
    baseSha: sha,
    riskSnippets: [],
    reviews: review.reviews.map((entry) => entry.id === approvalId ? { ...entry, headSha: sha } : entry),
  };
}

export function shouldSkipReview(review: CodeReviewArtifact | null, skipWhenNoRiskSnippets: boolean): boolean {
  return skipWhenNoRiskSnippets && review !== null && review.riskSnippets.length === 0;
}

export type ReviewProducer = { id: string; name: string };

export function composeCodeReview(input: {
  trusted: CodeReviewArtifact | null;
  output: CodeReviewArtifact;
  baseSha: string;
  headSha: string;
  producer: ReviewProducer;
  createdAt: string;
  newId(): string;
}): { ok: true; value: CodeReviewArtifact } | { ok: false; errors: string[] } {
  if (input.output.reviews.some(({ author }) => author.type === "human")) {
    return { ok: false, errors: ["A code review producer cannot add or change a human review."] };
  }
  const trusted: CodeReviewArtifact = input.trusted ?? emptyCodeReview(input.baseSha);
  const trustedIds: ReadonlySet<string> = new Set(trusted.reviews.map(({ id }) => id));
  const trustedDescriptions: ReadonlySet<string> = new Set(trusted.reviews.flatMap(({ changeRequests }) => changeRequests.map(({ description }) => description)));
  const updates = new Map<string, { status: "open" | "resolved"; location: Snippet }>();
  for (const review of input.output.reviews) {
    for (const request of review.changeRequests) {
      if (request.status === "open" || request.status === "resolved") updates.set(request.description, { status: request.status, location: request.location });
    }
  }
  const reviews: Review[] = trusted.reviews.map((review) => ({
    ...review,
    changeRequests: review.changeRequests.map((request) => {
      const update = updates.get(request.description);
      return update ? { ...request, location: update.location, status: update.status } : request;
    }),
  }));
  for (const review of input.output.reviews) {
    if (trustedIds.has(review.id)) continue;
    reviews.push({
      id: input.newId(),
      author: { id: input.producer.id, name: input.producer.name, type: "agent" },
      headSha: input.headSha,
      verdict: review.verdict,
      summary: review.summary,
      comments: review.comments.map(({ location, body }) => ({ id: input.newId(), location, body })),
      changeRequests: review.changeRequests.filter(({ description }) => !trustedDescriptions.has(description)).map((request) => ({
        id: input.newId(),
        location: request.location,
        description: request.description,
        reason: request.reason,
        ...(request.suggestedCode === undefined ? {} : { suggestedCode: request.suggestedCode }),
        status: "open",
      })),
      createdAt: input.createdAt,
    });
  }
  return { ok: true, value: { baseSha: trusted.baseSha, reviews, riskSnippets: input.output.riskSnippets } };
}
