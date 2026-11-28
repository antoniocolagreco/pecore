import { describe, expect, it } from "vitest";
import { harnesses } from "./harnesses";

describe("AI tools", () => {
  it("lists four working AI tools and four coming soon", () => {
    expect(harnesses.map(({ id, supported }) => [id, supported])).toEqual([
      ["claude-code", true], ["codex", true], ["opencode", true], ["pi", true],
      ["antigravity", false], ["copilot", false], ["deepseek", false], ["grok", false],
    ]);
    expect(harnesses.find(({ id }) => id === "pi")?.name).toBe("Pi");
  });
});
