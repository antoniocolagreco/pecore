import type { AiLogo as AiLogoName } from "@pecore/schemas";
import type { CSSProperties } from "react";
import anthropic from "../assets/ai/anthropic.svg";
import antigravity from "../assets/ai/antigravity-color.svg";
import claude from "../assets/ai/claude-color.svg";
import codex from "../assets/ai/codex-color.svg";
import deepseek from "../assets/ai/deepseek-color.svg";
import gemini from "../assets/ai/gemini-color.svg";
import githubcopilot from "../assets/ai/githubcopilot.svg";
import grok from "../assets/ai/grok.svg";
import kimi from "../assets/ai/kimi-color.svg";
import minimax from "../assets/ai/minimax-color.svg";
import mistral from "../assets/ai/mistral-color.svg";
import moonshot from "../assets/ai/moonshot.svg";
import openai from "../assets/ai/openai.svg";
import opencode from "../assets/ai/opencode.svg";
import openrouter from "../assets/ai/openrouter-color.svg";
import pi from "../assets/ai/pi.svg";
import qwen from "../assets/ai/qwen-color.svg";
import zhipu from "../assets/ai/zhipu-color.svg";
import s from "./AiLogo.module.css";

const logos: Readonly<Record<AiLogoName, { src: string; color: boolean }>> = {
  claude: { src: claude, color: true },
  codex: { src: codex, color: true },
  opencode: { src: opencode, color: false },
  pi: { src: pi, color: false },
  antigravity: { src: antigravity, color: true },
  githubcopilot: { src: githubcopilot, color: false },
  grok: { src: grok, color: false },
  deepseek: { src: deepseek, color: true },
  openai: { src: openai, color: false },
  anthropic: { src: anthropic, color: false },
  openrouter: { src: openrouter, color: true },
  moonshot: { src: moonshot, color: false },
  qwen: { src: qwen, color: true },
  kimi: { src: kimi, color: true },
  zhipu: { src: zhipu, color: true },
  minimax: { src: minimax, color: true },
  gemini: { src: gemini, color: true },
  mistral: { src: mistral, color: true },
};

export function AiLogo({ logo, size = "sm" }: { logo: AiLogoName | null; size?: "sm" | "md" }) {
  if (!logo) return null;
  const file = logos[logo];
  return file.color
    ? <img className={s.logo} data-ai-logo={logo} data-size={size} src={file.src} alt="" aria-hidden="true" />
    : <span className={`${s.logo} ${s.mono}`} data-ai-logo={logo} data-size={size}
      style={{ "--ai-logo-image": `url("${file.src}")` } as CSSProperties} aria-hidden="true" />;
}
