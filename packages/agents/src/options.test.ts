import { describe, expect, it } from "vitest";
import { matchProviderModels } from "./index";

const models: string[] = ["opencode/beam-free", "opencode-go/deepseek-v4.1-flash", "openai/gpt-6", "openrouter/qwen/qwen3-max"];

describe("matchProviderModels", () => {
  it("matches model prefixes against stable provider IDs", () => {
    expect(matchProviderModels(models, ["OpenCode Console", "OpenRouter"], ["opencode", "openrouter"])).toEqual({
      models: ["opencode/beam-free", "openrouter/qwen/qwen3-max"],
      complete: true,
    });
  });

  it("falls back to display names when the source has no stable IDs", () => {
    expect(matchProviderModels(models, ["OpenCode Go", "OpenRouter"])).toEqual({
      models: ["opencode-go/deepseek-v4.1-flash", "openrouter/qwen/qwen3-max"],
      complete: true,
    });
  });

  it("reports an uncertain display-name match when no provider matches", () => {
    expect(matchProviderModels(models, ["OpenCode Console"])).toEqual({ models: [], complete: false });
  });

  it("treats a verified empty provider list as no available models", () => {
    expect(matchProviderModels(models, [])).toEqual({ models: [], complete: true });
    expect(matchProviderModels(models, [], [])).toEqual({ models: [], complete: true });
  });

  it("does not fall back to display names when stable IDs are present", () => {
    expect(matchProviderModels(models, ["OpenCode Go"], [])).toEqual({ models: [], complete: true });
  });
});
