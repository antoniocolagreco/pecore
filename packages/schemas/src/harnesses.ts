import { z } from "zod";

export const HexColor = z.string().regex(/^#[0-9A-F]{6}$/, "a colour like #FFDE38");

export type HarnessInfo = { readonly id: string; readonly name: string; readonly color: string; readonly supported: boolean };

export const harnesses: readonly HarnessInfo[] = [
  { id: "claude-code", name: "Claude Code", color: "#D97757", supported: true },
  { id: "codex", name: "Codex", color: "#000000", supported: true },
  { id: "opencode", name: "OpenCode", color: "#000000", supported: true },
  { id: "pi", name: "Pi", color: "#000000", supported: true },
  { id: "antigravity", name: "Antigravity CLI", color: "#FFFFFF", supported: false },
  { id: "copilot", name: "GitHub Copilot CLI", color: "#000000", supported: false },
  { id: "deepseek", name: "DeepSeek", color: "#4D6BFE", supported: false },
  { id: "grok", name: "Grok", color: "#000000", supported: false },
];

export function harnessColor(id: string): string {
  return harnesses.find((harness) => harness.id === id)?.color ?? "#64748B";
}
