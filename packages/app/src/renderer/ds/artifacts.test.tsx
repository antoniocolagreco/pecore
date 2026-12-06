import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import type { Artifact } from "@pecore/schemas";
import { afterEach, expect, it } from "vitest";
import { ArtifactView, PullRequestLink } from "./artifacts";

afterEach(cleanup);

function ControlledArtifact({ artifact, content }: { artifact: Pick<Artifact, "type">; content: string }) {
  const [pages, setPages] = useState<Readonly<Record<string, number>>>({});
  const [collapsedFiles, setCollapsedFiles] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [limit, setLimit] = useState(30);
  return <ArtifactView artifact={artifact} content={content} view="artifact"
    state={{
      pages,
      onPageChange: (list, page) => setPages((current) => ({ ...current, [list]: page })),
      collapsedFiles,
      onCollapseChange: (name, collapsed) => setCollapsedFiles((current) => {
        const next = new Set(current);
        if (collapsed) next.add(name);
        else next.delete(name);
        return next;
      }),
      limit,
      onLimitChange: setLimit,
    }} />;
}

it("keeps a disconnected pull request URL as plain text", () => {
  const { container } = render(<PullRequestLink url="https://github.com/ada/shop/pull/42" linked={false} />);
  const text = container.firstElementChild!;
  expect(text.textContent).toBe("https://github.com/ada/shop/pull/42");
  expect(text.tagName).toBe("SPAN");
  expect(text.getAttribute("class")).toBeNull();
});

it("links an https pull request URL when connected", () => {
  const { container } = render(<PullRequestLink url="https://github.com/ada/shop/pull/42" />);
  const link = container.querySelector("a")!;
  expect(link.getAttribute("href")).toBe("https://github.com/ada/shop/pull/42");
});

it("pages long artifact lists and returns to the first page", async () => {
  const content: string = JSON.stringify({
    feature: "Many scenarios",
    scenarios: Array.from({ length: 51 }, (_, index) => ({
      name: `Scenario ${index}`,
      given: ["a starting state"],
      when: "the user acts",
      then: ["the result is visible"],
    })),
  });
  const user = userEvent.setup();
  render(<ControlledArtifact artifact={{ type: "spec" }} content={content} />);
  expect(screen.getByText("Scenario 0")).toBeTruthy();
  expect(screen.queryByText("Scenario 50")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Show more" }));
  expect(screen.getByText("Scenario 50")).toBeTruthy();
  expect(screen.queryByText("Scenario 0")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Previous" }));
  expect(screen.getByText("Scenario 0")).toBeTruthy();
});

it("shows every review, its change requests and the risky snippets", () => {
  const content: string = JSON.stringify({
    baseSha: "a".repeat(40),
    reviews: [{
      id: "review-1",
      author: { id: "code-review", name: "Code Review", type: "agent" },
      headSha: "b".repeat(40),
      verdict: "changes_requested",
      summary: "One defect before approval.",
      comments: [{ id: "comment-1", location: { path: "src/app.ts", side: "head", startLine: 4, endLine: 4 }, body: "Use the schema." }],
      changeRequests: [{
        id: "change-1",
        location: { path: "src/app.ts", side: "head", startLine: 4, endLine: 5 },
        description: "Validate the input",
        reason: "Any value is accepted.",
        status: "open",
      }],
      createdAt: "2026-12-05T10:00:00.000Z",
    }],
    riskSnippets: [{
      location: { path: "src/app.ts", side: "head", startLine: 4, endLine: 5 },
      description: "Validation change",
      riskAnalysis: "Changes API validation.",
    }],
  });
  render(<ControlledArtifact artifact={{ type: "code_review" }} content={content} />);
  expect(screen.getByText("Code Review · changes_requested")).toBeTruthy();
  expect(screen.getByText("One defect before approval.")).toBeTruthy();
  expect(screen.getByText("Validate the input")).toBeTruthy();
  expect(screen.getByText("open")).toBeTruthy();
  expect(screen.getByText("Changes API validation.")).toBeTruthy();
});
