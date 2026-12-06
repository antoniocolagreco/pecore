import type { PullRequestState } from "@pecore/schemas";

export type PullRequestChange =
  | { kind: "restart"; reason: "changes_requested" | "conflict"; feedback: string }
  | { kind: "merged"; url: string }
  | { kind: "closed"; url: string }
  | { kind: "none" };

function commentsText(state: PullRequestState): string {
  return state.comments.map(({ author, body }) => `${author ?? "Someone"}: ${body}`).join("\n\n");
}

export function samePullRequestState(first: PullRequestState, second: PullRequestState): boolean {
  return JSON.stringify({ ...first, checkedAt: 0 }) === JSON.stringify({ ...second, checkedAt: 0 });
}

export function pullRequestChange(previous: PullRequestState | null, current: PullRequestState): PullRequestChange {
  if (current.state === "merged") return { kind: "merged", url: current.url };
  if (current.state === "closed") return previous?.state === "closed" ? { kind: "none" } : { kind: "closed", url: current.url };
  const changesRequested: boolean = current.review === "changes_requested" && previous?.review !== "changes_requested";
  const conflict: boolean = current.mergeable === "conflicting" && previous?.mergeable !== "conflicting";
  if (!changesRequested && !conflict) return { kind: "none" };
  const parts: string[] = [];
  if (conflict) parts.push(`The pull request conflicts with ${current.base}.`);
  if (changesRequested) {
    const comments: string = commentsText(current);
    parts.push(comments ? `The pull request review requests changes.\n\n${comments}` : "The pull request review requests changes.");
  }
  return { kind: "restart", reason: conflict ? "conflict" : "changes_requested", feedback: parts.join("\n\n") };
}
