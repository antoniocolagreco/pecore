import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { DiffView } from "./diff";

afterEach(cleanup);

function ControlledDiff({ content, onComment }: {
  content: string;
  onComment?: ((line: { file: string; line: number }) => void) | undefined;
}) {
  const [collapsedFiles, setCollapsedFiles] = useState<ReadonlySet<number>>(() => new Set<number>());
  const [limit, setLimit] = useState(30);
  return <DiffView content={content} onComment={onComment}
    collapsedFiles={collapsedFiles}
    onCollapseChange={(index, collapsed) => setCollapsedFiles((current) => {
      const next = new Set(current);
      if (collapsed) next.add(index);
      else next.delete(index);
      return next;
    })}
    limit={limit}
    onLimitChange={setLimit} />;
}

function file(name: string, line: string): string {
  return `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -0,0 +1 @@\n+${line}\n`;
}

function files(count: number): string {
  return Array.from({ length: count }, (_, index) => file(`file-${index}.ts`, `export const value${index} = ${index};`)).join("");
}

it("passes the file and line for every line chosen for review", async () => {
  const content: string = "diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -0,0 +1,2 @@\n+const first = 1;\n+const second = 2;\n";
  const onComment = vi.fn<(line: { file: string; line: number }) => void>();
  render(<ControlledDiff content={content} onComment={onComment} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Comment on line 1" }));
  await user.click(screen.getByRole("button", { name: "Comment on line 2" }));
  expect(onComment.mock.calls).toEqual([[{ file: "app.ts", line: 1 }], [{ file: "app.ts", line: 2 }]]);
});

it("collapses each file independently", async () => {
  const content: string = [file("index.ts", "export const index = 1;"), file("style.css", "body { margin: 0; }"), file("app.ts", "export const app = 1;")].join("");
  render(<ControlledDiff content={content} />);
  const user = userEvent.setup();
  const expanded = (name: string): string | null => screen.getByRole("button", { name: new RegExp(name) }).getAttribute("aria-expanded");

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

it("shows the next group of files when the limit is raised", async () => {
  render(<ControlledDiff content={files(31)} />);
  const user = userEvent.setup();
  expect(screen.getAllByRole("button", { name: /file-\d+\.ts/ })).toHaveLength(30);
  expect(screen.queryByRole("button", { name: /file-30\.ts/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Show 1 more files" }));
  expect(screen.getAllByRole("button", { name: /file-\d+\.ts/ })).toHaveLength(31);
  expect(screen.getByRole("button", { name: /file-30\.ts/ })).toBeTruthy();
});
