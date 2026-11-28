const nameWords: ReadonlyMap<string, string> = new Map<string, string>([
  ["ai", "AI"],
  ["aws", "AWS"],
  ["deepseek", "DeepSeek"],
  ["github", "GitHub"],
  ["glm", "GLM"],
  ["gpt", "GPT"],
  ["huggingface", "Hugging Face"],
  ["mimo", "MiMo"],
  ["minimax", "MiniMax"],
  ["moonshotai", "Moonshot AI"],
  ["nvidia", "NVIDIA"],
  ["openai", "OpenAI"],
  ["opencode", "OpenCode"],
  ["openrouter", "OpenRouter"],
  ["oss", "OSS"],
  ["typesafe", "TypeSafe"],
  ["xai", "xAI"],
  ["xhigh", "XHigh"],
  ["zai", "Z.ai"],
]);

export function displayName(name: string): string {
  const words: string[] = [];
  for (const word of (name.split("/").at(-1) ?? "").split(/[\s_[\]-]+/).filter((part) => part && !/^\d{8}$/.test(part))) {
    const last: string | undefined = words.at(-1);
    if (last !== undefined && /^\d{1,2}$/.test(word) && /^\d{1,2}(\.\d{1,2})*$/.test(last)) words[words.length - 1] = `${last}.${word}`;
    else words.push(word);
  }
  return words.map((word) => nameWords.get(word.toLowerCase()) ?? (/^v\d/.test(word) ? word : word.charAt(0).toUpperCase() + word.slice(1))).join(" ");
}

export function isLatestModel(model: string): boolean {
  return !/[\d/]/.test(model);
}

export function modelName(model: string, latestName?: string): string {
  if (model === "default") return "Default";
  if (!isLatestModel(model)) return displayName(model);
  return latestName || `${displayName(model)} (latest)`;
}

export type AiLogo =
  | "claude" | "opencode" | "pi" | "antigravity" | "github" | "gitlab" | "aws" | "git" | "jira" | "linear" | "grok" | "deepseek"
  | "openai" | "anthropic" | "openrouter" | "moonshot" | "qwen" | "kimi" | "zhipu" | "minimax" | "gemini" | "mistral";

const harnessLogos: ReadonlyMap<string, AiLogo> = new Map([
  ["claude-code", "claude"],
  ["codex", "openai"],
  ["opencode", "opencode"],
  ["pi", "pi"],
  ["antigravity", "antigravity"],
  ["copilot", "github"],
  ["deepseek", "deepseek"],
  ["grok", "grok"],
]);

const providerLogos: ReadonlyMap<string, AiLogo> = new Map([
  ["anthropic", "anthropic"],
  ["openai", "openai"],
  ["openrouter", "openrouter"],
  ["moonshot", "moonshot"],
  ["moonshotai", "moonshot"],
  ["google", "gemini"],
  ["gemini", "gemini"],
  ["xai", "grok"],
  ["grok", "grok"],
  ["zai", "zhipu"],
  ["zhipu", "zhipu"],
  ["deepseek", "deepseek"],
  ["qwen", "qwen"],
  ["kimi", "kimi"],
  ["minimax", "minimax"],
  ["mistral", "mistral"],
  ["mistralai", "mistral"],
  ["opencode", "opencode"],
  ["opencodego", "opencode"],
  ["pi", "pi"],
  ["codex", "openai"],
  ["openaicodex", "openai"],
  ["githubcopilot", "github"],
  ["claudecode", "claude"],
  ["claude", "claude"],
]);

const modelFamilies: readonly [RegExp, AiLogo][] = [
  [/(?:^|[^a-z])(?:claude|opus|sonnet|haiku|fable)/i, "claude"],
  [/(?:^|[^a-z])(?:gpt|o[1-9](?=$|[^a-z0-9]))/i, "openai"],
  [/(?:^|[^a-z])deepseek/i, "deepseek"],
  [/(?:^|[^a-z])qwen/i, "qwen"],
  [/(?:^|[^a-z])kimi/i, "kimi"],
  [/(?:^|[^a-z])glm/i, "zhipu"],
  [/(?:^|[^a-z])minimax/i, "minimax"],
  [/(?:^|[^a-z])gemini/i, "gemini"],
  [/(?:^|[^a-z])grok/i, "grok"],
  [/(?:^|[^a-z])mistral/i, "mistral"],
];

export function harnessLogo(connector: string): AiLogo | null {
  return harnessLogos.get(connector) ?? null;
}

export function providerLogo(provider: string): AiLogo | null {
  return providerLogos.get(provider.toLowerCase().replace(/[^a-z0-9]/g, "")) ?? modelLogo(provider);
}

export function modelLogo(model: string, fallback: AiLogo | null = null): AiLogo | null {
  if (model.trim() === "" || model === "default") return fallback;
  for (const [pattern, logo] of modelFamilies) if (pattern.test(model)) return logo;
  return fallback;
}
