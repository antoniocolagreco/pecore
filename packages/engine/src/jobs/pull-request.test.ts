import { expect, it } from "vitest";
import type { PullRequestState } from "@pecore/schemas";
import { pullRequestChange } from "./pull-request";

const base: PullRequestState = {
  url: "https://github.com/acme/shop/pull/1",
  state: "open",
  draft: "ready",
  mergeable: "clean",
  review: "none",
  base: "main",
  comments: [],
  checkedAt: 1,
};

it("restarts on a new change request and carries its comments as feedback", () => {
  const current = { ...base, review: "changes_requested" as const, comments: [{ id: "1", author: "ada", body: "Use the schema.", createdAt: null }] };
  expect(pullRequestChange(base, current)).toEqual({
    kind: "restart",
    reason: "changes_requested",
    feedback: "The pull request review requests changes.\n\nada: Use the schema.",
  });
  expect(pullRequestChange(current, current)).toEqual({ kind: "none" });
});

it("restarts on a new conflict and combines it with a change request in one restart", () => {
  expect(pullRequestChange(base, { ...base, mergeable: "conflicting" })).toMatchObject({ kind: "restart", reason: "conflict" });
  expect(pullRequestChange(base, { ...base, mergeable: "conflicting", review: "changes_requested" })).toMatchObject({
    kind: "restart", reason: "conflict", feedback: expect.stringContaining("conflicts with main"),
  });
});

it("ignores comments alone and a branch that is merely behind the target", () => {
  expect(pullRequestChange(base, { ...base, comments: [{ id: "1", author: "ada", body: "Looks good.", createdAt: null }] })).toEqual({ kind: "none" });
  expect(pullRequestChange(base, { ...base, mergeable: "unknown" })).toEqual({ kind: "none" });
});

it("starts nothing from a state the forge does not expose", () => {
  expect(pullRequestChange(base, { ...base, review: "unknown", mergeable: "unknown", draft: "unknown" })).toEqual({ kind: "none" });
  expect(pullRequestChange({ ...base, review: "changes_requested" }, { ...base, review: "unknown" })).toEqual({ kind: "none" });
});

it("completes on a merged or closed pull request", () => {
  expect(pullRequestChange(base, { ...base, state: "merged" })).toEqual({ kind: "merged", url: base.url });
  expect(pullRequestChange(base, { ...base, state: "closed" })).toEqual({ kind: "closed", url: base.url });
  expect(pullRequestChange(null, { ...base, state: "merged" })).toEqual({ kind: "merged", url: base.url });
});
