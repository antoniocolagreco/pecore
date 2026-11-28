import { z } from "zod";

export const HexColor = z.string().regex(/^#[0-9A-F]{6}$/, "a colour like #FFDE38");

export type HarnessInfo = { readonly id: string; readonly name: string; readonly supported: boolean };

export const harnesses: readonly HarnessInfo[] = [
  { id: "claude-code", name: "Claude Code", supported: true },
  { id: "codex", name: "Codex", supported: true },
  { id: "opencode", name: "OpenCode", supported: true },
  { id: "pi", name: "Pi", supported: true },
  { id: "antigravity", name: "Antigravity CLI", supported: false },
  { id: "copilot", name: "GitHub Copilot CLI", supported: false },
  { id: "deepseek", name: "DeepSeek", supported: false },
  { id: "grok", name: "Grok", supported: false },
];
