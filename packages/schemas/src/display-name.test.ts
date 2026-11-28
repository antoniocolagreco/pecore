import { describe, expect, it } from "vitest";
import { displayName } from "./display-name";

describe("displayName", () => {
  it("formats a model, dropping the provider path", () => {
    expect(displayName("opencode-go/deepseek-v4.1-flash")).toBe("Deepseek v4.1 Flash");
    expect(displayName("openrouter/qwen/qwen3-max")).toBe("Qwen3 Max");
    expect(displayName("gpt-6.2-sol")).toBe("GPT 6.2 Sol");
    expect(displayName("gpt-6.2-sol[medium]")).toBe("GPT 6.2 Sol Medium");
  });

  it("joins version numbers split by dashes, but not dates", () => {
    expect(displayName("claude-opus-5-5")).toBe("Claude Opus 5.5");
    expect(displayName("claude-haiku-4-5-20251001")).toBe("Claude Haiku 4.5 20251001");
  });

  it("formats companies, harnesses and efforts with the dictionary or a capital first letter", () => {
    expect(displayName("openai")).toBe("OpenAI");
    expect(displayName("opencode")).toBe("OpenCode");
    expect(displayName("opencode-go")).toBe("OpenCode Go");
    expect(displayName("anthropic")).toBe("Anthropic");
    expect(displayName("claude-code")).toBe("Claude Code");
    expect(displayName("high")).toBe("High");
    expect(displayName("xhigh")).toBe("XHigh");
    expect(displayName("")).toBe("");
  });
});
