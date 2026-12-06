import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { DiffView } from "./diff";

afterEach(cleanup);

function ControlledDiff({ content, onComment }: {
  content: string;
  onComment?: ((line: { path: string; side: "base" | "head"; startLine: number; endLine: number }) => void) | undefined;
}) {
  const [collapsedFiles, setCollapsedFiles] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [limit, setLimit] = useState(30);
  return <DiffView content={content} onComment={onComment}
    state={{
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

function file(name: string, line: string): string {
  return `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -0,0 +1 @@\n+${line}\n`;
}

function files(count: number): string {
  return Array.from({ length: count }, (_, index) => file(`file-${index}.ts`, `export const value${index} = ${index};`)).join("");
}

function expanded(name: string): string | null {
  return screen.getByRole("button", { name: new RegExp(name) }).getAttribute("aria-expanded");
}

it("passes the file and line for every line chosen for review", async () => {
  const content: string = "diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -0,0 +1,2 @@\n+const first = 1;\n+const second = 2;\n";
  const onComment = vi.fn<(line: { path: string; side: "base" | "head"; startLine: number; endLine: number }) => void>();
  render(<ControlledDiff content={content} onComment={onComment} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Comment on line 1" }));
  await user.click(screen.getByRole("button", { name: "Comment on line 2" }));
  expect(onComment.mock.calls).toEqual([[{ path: "app.ts", side: "head", startLine: 1, endLine: 1 }], [{ path: "app.ts", side: "head", startLine: 2, endLine: 2 }]]);
});

it("collapses each file independently", async () => {
  const content: string = [file("index.ts", "export const index = 1;"), file("style.css", "body { margin: 0; }"), file("app.ts", "export const app = 1;")].join("");
  render(<ControlledDiff content={content} />);
  const user = userEvent.setup();

  await user.click(screen.getByRole("button", { name: /index.ts/ }));
  expect(expanded("index.ts")).toBe("false");
  expect(expanded("style.css")).toBe("true");
  expect(expanded("app.ts")).toBe("true");

  await user.click(screen.getByRole("button", { name: /style.css/ }));
  expect(expanded("index.ts")).toBe("false");
  expect(expanded("style.css")).toBe("false");
  expect(expanded("app.ts")).toBe("true");

  await user.click(screen.getByRole("button", { name: /index.ts/ }));
  expect(expanded("index.ts")).toBe("true");
  expect(expanded("style.css")).toBe("false");
  expect(expanded("app.ts")).toBe("true");
});

it("keeps a collapsed file collapsed when the patch reorders files", async () => {
  const first: string = [file("index.ts", "export const index = 1;"), file("style.css", "body { margin: 0; }"), file("app.ts", "export const app = 1;")].join("");
  const second: string = [file("style.css", "body { margin: 0; }"), file("index.ts", "export const index = 1;"), file("app.ts", "export const app = 1;")].join("");
  const { rerender } = render(<ControlledDiff content={first} />);
  const user = userEvent.setup();

  await user.click(screen.getByRole("button", { name: /style.css/ }));
  rerender(<ControlledDiff content={second} />);
  expect(expanded("style.css")).toBe("false");
  expect(expanded("index.ts")).toBe("true");
  expect(expanded("app.ts")).toBe("true");
});

it("shows the next group of files when the limit is raised", async () => {
  render(<ControlledDiff content={files(31)} />);
  const user = userEvent.setup();
  expect(screen.getAllByRole("button", { name: /file-\d+\.ts/ })).toHaveLength(30);
  expect(screen.queryByRole("button", { name: /file-30\.ts/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Show 1 more files" }));
  expect(screen.getAllByRole("button", { name: /file-\d+\.ts/ })).toHaveLength(31);
  expect(screen.getByRole("button", { name: /file-30\.ts/ })).toBeTruthy();
});

it("puts hunks with risky snippets first and names the risk", () => {
  const content: string = [file("safe.ts", "const safe = 1;"), file("risky.ts", "const risky = 2;")].join("");
  render(<DiffView content={content} risk={[{
    location: { path: "risky.ts", side: "head", startLine: 1, endLine: 1 },
    description: "Data change",
    riskAnalysis: "Changes stored data.",
  }]} state={{
    collapsedFiles: new Set<string>(),
    onCollapseChange: () => undefined,
    limit: 30,
    onLimitChange: () => undefined,
  }} />);
  const names = screen.getAllByRole("button", { name: /\.ts/ }).map((button) => button.textContent);
  expect(names[0]).toContain("risky.ts");
  expect(screen.getByText(/Risky · Data change/)).toBeTruthy();
});
