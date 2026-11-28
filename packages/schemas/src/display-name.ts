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
  for (const word of (name.split("/").at(-1) ?? "").split(/[\s_[\]-]+/).filter(Boolean)) {
    const last: string | undefined = words.at(-1);
    if (last !== undefined && /^\d{1,2}$/.test(word) && /^\d{1,2}(\.\d{1,2})*$/.test(last)) words[words.length - 1] = `${last}.${word}`;
    else words.push(word);
  }
  return words.map((word) => nameWords.get(word.toLowerCase()) ?? (/^v\d/.test(word) ? word : word.charAt(0).toUpperCase() + word.slice(1))).join(" ");
}
