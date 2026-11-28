import type { AiLogo as AiLogoName } from "@pecore/schemas";
import type { CSSProperties } from "react";
import anthropic from "../assets/ai/anthropic.svg";
import antigravity from "../assets/ai/antigravity-color.svg";
import claude from "../assets/ai/claude-color.svg";
import deepseek from "../assets/ai/deepseek-color.svg";
import gemini from "../assets/ai/gemini-color.svg";
import githubcopilot from "../assets/ai/githubcopilot.svg";
import grok from "../assets/ai/grok.svg";
import minimax from "../assets/ai/minimax-color.svg";
import mistral from "../assets/ai/mistral-color.svg";
import moonshot from "../assets/ai/moonshot.svg";
import openai from "../assets/ai/openai.svg";
import openrouter from "../assets/ai/openrouter-color.svg";
import pi from "../assets/ai/pi.svg";
import qwen from "../assets/ai/qwen-color.svg";
import zhipu from "../assets/ai/zhipu-color.svg";
import s from "./AiLogo.module.css";

type ImageLogo = Exclude<AiLogoName, "kimi" | "opencode">;

const logos: Readonly<Record<ImageLogo, { src: string; color: boolean }>> = {
  claude: { src: claude, color: true },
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
  zhipu: { src: zhipu, color: true },
  minimax: { src: minimax, color: true },
  gemini: { src: gemini, color: true },
  mistral: { src: mistral, color: true },
};

function KimiLogo({ size }: { size: "sm" | "md" }) {
  return <svg className={s.logo} data-ai-logo="kimi" data-size={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path fill="#1783FF" d="M21.846 0a1.923 1.923 0 110 3.846H20.15a.226.226 0 01-.227-.226V1.923C19.923.861 20.784 0 21.846 0z" />
    <path fill="currentColor" d="M11.065 11.199l7.257-7.2c.137-.136.06-.41-.116-.41H14.3a.164.164 0 00-.117.051l-7.82 7.756c-.122.12-.302.013-.302-.179V3.82c0-.127-.083-.23-.185-.23H3.186c-.103 0-.186.103-.186.23V19.77c0 .128.083.23.186.23h2.69c.103 0 .186-.102.186-.23v-3.25c0-.069.025-.135.069-.178l2.424-2.406a.158.158 0 01.205-.023l6.484 4.772a7.677 7.677 0 003.453 1.283c.108.012.2-.095.2-.23v-3.06c0-.117-.07-.212-.164-.227a5.028 5.028 0 01-2.027-.807l-5.613-4.064c-.117-.078-.132-.279-.028-.381z" />
  </svg>;
}

function OpenCodeLogo({ size }: { size: "sm" | "md" }) {
  return <svg className={s.logo} data-ai-logo="opencode" data-size={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path fill="currentColor" fillOpacity="0.25" d="M16 18H8v-6h8v6z" />
    <path fill="currentColor" fillRule="evenodd" d="M16 6H8v12h8V6zm4 16H4V2h16v20z" />
  </svg>;
}

export function AiLogo({ logo, size = "sm" }: { logo: AiLogoName | null; size?: "sm" | "md" }) {
  if (!logo) return null;
  if (logo === "kimi") return <KimiLogo size={size} />;
  if (logo === "opencode") return <OpenCodeLogo size={size} />;
  const file = logos[logo];
  return file.color
    ? <img className={s.logo} data-ai-logo={logo} data-size={size} src={file.src} alt="" aria-hidden="true" />
    : <span className={`${s.logo} ${s.mono}`} data-ai-logo={logo} data-size={size}
      style={{ "--ai-logo-image": `url("${file.src}")` } as CSSProperties} aria-hidden="true" />;
}
