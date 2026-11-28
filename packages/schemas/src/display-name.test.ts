import { describe, expect, it } from "vitest";
import { displayName, harnessLogo, isLatestModel, modelLogo, modelName, providerLogo } from "./display-name";

describe("displayName", () => {
  it("formats a model, dropping the provider path", () => {
    expect(displayName("opencode-go/deepseek-v4.1-flash")).toBe("DeepSeek v4.1 Flash");
    expect(displayName("opencode-go/glm-5.3")).toBe("GLM 5.3");
    expect(displayName("openai/gpt-oss-120b")).toBe("GPT OSS 120b");
    expect(displayName("openrouter/qwen/qwen3-max")).toBe("Qwen3 Max");
    expect(displayName("gpt-6.2-sol")).toBe("GPT 6.2 Sol");
    expect(displayName("gpt-6.2-sol[medium]")).toBe("GPT 6.2 Sol Medium");
  });

  it("joins version numbers split by dashes and drops release dates", () => {
    expect(displayName("claude-opus-5-5")).toBe("Claude Opus 5.5");
    expect(displayName("claude-haiku-4-5-20251001")).toBe("Claude Haiku 4.5");
  });

  it("names a model that follows the latest version, the default model and a pinned version", () => {
    expect(modelName("opus")).toBe("Opus (latest)");
    expect(modelName("opus", "Opus 5.5")).toBe("Opus 5.5");
    expect(modelName("sonnet", "")).toBe("Sonnet (latest)");
    expect(modelName("default", "Default (recommended)")).toBe("Default");
    expect(modelName("claude-opus-4-8")).toBe("Claude Opus 4.8");
    expect(modelName("claude-opus-4-8", "Opus 4.8")).toBe("Claude Opus 4.8");
    expect(modelName("opencode/big-pickle")).toBe("Big Pickle");
    expect(isLatestModel("sonnet")).toBe(true);
    expect(isLatestModel("claude-sonnet-5")).toBe(false);
  });

  it("formats companies, harnesses and efforts with the dictionary or a capital first letter", () => {
    expect(displayName("openai")).toBe("OpenAI");
    expect(displayName("opencode")).toBe("OpenCode");
    expect(displayName("opencode-go")).toBe("OpenCode Go");
    expect(displayName("anthropic")).toBe("Anthropic");
    expect(displayName("moonshotai")).toBe("Moonshot AI");
    expect(displayName("zai")).toBe("Z.ai");
    expect(displayName("huggingface")).toBe("Hugging Face");
    expect(displayName("claude-code")).toBe("Claude Code");
    expect(displayName("high")).toBe("High");
    expect(displayName("xhigh")).toBe("XHigh");
    expect(displayName("")).toBe("");
  });
});

describe("AI logos", () => {
  it("maps each AI tool", () => {
    expect(["claude-code", "codex", "opencode", "pi", "antigravity", "copilot", "deepseek", "grok"].map(harnessLogo))
      .toEqual(["claude", "openai", "opencode", "pi", "antigravity", "githubcopilot", "deepseek", "grok"]);
    expect(harnessLogo("unknown")).toBeNull();
  });

  it.each([
    ["claude-opus-4-8", "claude"],
    ["opus", "claude"],
    ["sonnet", "claude"],
    ["haiku", "claude"],
    ["fable", "claude"],
    ["gpt-6.2-sol", "openai"],
    ["openai/gpt-oss-120b", "openai"],
    ["o3-mini", "openai"],
    ["deepseek-v4.1-flash", "deepseek"],
    ["qwen3-max", "qwen"],
    ["kimi-k3", "kimi"],
    ["glm-5.3", "zhipu"],
    ["minimax-m2", "minimax"],
    ["gemini-3-pro", "gemini"],
    ["grok-4", "grok"],
    ["mistral-large", "mistral"],
  ])("maps the model family of %s to %s", (model, logo) => {
    expect(modelLogo(model)).toBe(logo);
  });

  it("maps provider companies and falls back for unknown models", () => {
    expect(["anthropic", "OpenAI", "openrouter", "moonshotai", "deepseek", "qwen", "kimi", "zai", "minimax", "google", "xai", "mistralai"].map(providerLogo))
      .toEqual(["anthropic", "openai", "openrouter", "moonshot", "deepseek", "qwen", "kimi", "zhipu", "minimax", "gemini", "grok", "mistral"]);
    expect(["opencode", "opencode-go", "pi", "codex", "openai-codex", "github-copilot", "claude-code"].map(providerLogo))
      .toEqual(["opencode", "opencode", "pi", "openai", "openai", "githubcopilot", "claude"]);
    expect(providerLogo("unknown")).toBeNull();
    expect(providerLogo("constructor")).toBeNull();
    expect(harnessLogo("constructor")).toBeNull();
    expect(modelLogo("default", "pi")).toBe("pi");
    expect(modelLogo("opencode/big-pickle", "opencode")).toBe("opencode");
    expect(modelLogo("default")).toBeNull();
  });
});
