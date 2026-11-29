import { createElement } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { splitMarkdownBlocks } from "./markdownBlocks";

function render(source: string): string {
  return renderToStaticMarkup(createElement(ReactMarkdown, {
    skipHtml: true,
    disallowedElements: ["img"],
    remarkPlugins: [remarkGfm],
  }, source)).replace(/>\s+</g, "><").trim();
}

const texts: string[] = [
  "# Title\n\nFirst paragraph with `code` and **bold**.\n\nSecond [link](https://example.com).",
  "## Step 1: Install\n\n## Done:\n\nText.",
  "```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nafter\n\n~~~\nx\n\n~~~~\n\ny\n~~~\n\nend",
  "```a``` is inline.\n\nprose\n\n```\none\n\ntwo\n```\n\nafter",
  "a\n\n```\nb\n\nc\n```\n\n- d\n\n- e\n\nf",
  "1. first\n\n2. second\n\nText\n\n3) restarted",
  "> quote\n\n> another quote\n\n> [!NOTE]\n> alert",
  "| a | b |\n| - | - |\n| 1 | 2 |\n\nAfter the table.",
  "para\n\n    indented code\n\nnext",
  "Setext\n===\n\nnext\n---\n\n- [ ] task\n- [x] done",
  "intro\n\n---\n\noutro",
];

it.each(texts)("renders every streamed prefix as the whole text: %j", (text) => {
  for (let end = 0; end <= text.length; end++) {
    const source: string = text.slice(0, end);
    const blocks: string[] = splitMarkdownBlocks(source) ?? [source];
    expect(blocks.join("")).toBe(source);
    expect(blocks.map(render).join("")).toBe(render(source));
  }
});

it("splits paragraphs at blank lines", () => {
  expect(splitMarkdownBlocks("First paragraph.\n\nSecond paragraph.")).toEqual([
    "First paragraph.\n\n",
    "Second paragraph.",
  ]);
});

it("splits only between closed blocks", () => {
  expect(splitMarkdownBlocks("a\n\n```\nb\n\nc\n```\n\n- d\n\n- e\n\nf")).toEqual([
    "a\n\n",
    "```\nb\n\nc\n```\n\n- d\n\n- e\n\n",
    "f",
  ]);
  expect(splitMarkdownBlocks("a\n\n---\n\nb")).toEqual(["a\n\n", "---\n\n", "b"]);
});

it.each([
  "[ref]\n\n[ref]: /later",
  "a[^x]\n\n[^x]: note",
  "<details>\n\nbody\n\n</details>",
  ":::note\n\ncontent\n\n:::",
  "$$\na\n\nb\n$$",
  "a\r\n\r\nb",
  "\ufeff# Setup\n\nText",
])("keeps text with document-wide syntax whole: %j", (text) => {
  expect(splitMarkdownBlocks(text)).toBeNull();
});
