import type { AiLogo as AiLogoName } from "@pecore/schemas";
import type { CSSProperties } from "react";
import anthropic from "../assets/ai/anthropic.svg";
import antigravity from "../assets/ai/antigravity-color.svg";
import claude from "../assets/ai/claude-color.svg";
import deepseek from "../assets/ai/deepseek-color.svg";
import gemini from "../assets/ai/gemini-color.svg";
import git from "../assets/ai/git-color.svg";
import github from "../assets/ai/github.svg";
import gitlab from "../assets/ai/gitlab-color.svg";
import jira from "../assets/ai/jira-color.svg";
import linear from "../assets/ai/linear.svg";
import minimax from "../assets/ai/minimax-color.svg";
import mistral from "../assets/ai/mistral-color.svg";
import moonshot from "../assets/ai/moonshot.svg";
import openai from "../assets/ai/openai.svg";
import openrouter from "../assets/ai/openrouter-color.svg";
import pi from "../assets/ai/pi.svg";
import grok from "../assets/ai/xai.svg";
import qwen from "../assets/ai/qwen-color.svg";
import zhipu from "../assets/ai/zhipu-color.svg";
import s from "./ai-logo.module.css";

type ImageLogo = Exclude<AiLogoName, "kimi" | "opencode" | "aws">;

const logos: Readonly<Record<ImageLogo, { src: string; color: boolean }>> = {
  claude: { src: claude, color: true },
  pi: { src: pi, color: false },
  antigravity: { src: antigravity, color: true },
  github: { src: github, color: false },
  gitlab: { src: gitlab, color: true },
  git: { src: git, color: true },
  jira: { src: jira, color: true },
  linear: { src: linear, color: false },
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

function AwsLogo({ size }: { size: "sm" | "md" }) {
  return <svg className={s.logo} data-ai-logo="aws" data-size={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path fill="currentColor" d="M6.763 11.212c0 .296.032.535.088.71.064.176.144.368.256.576.04.063.056.127.056.183 0 .08-.048.16-.152.24l-.503.335a.383.383 0 01-.208.072c-.08 0-.16-.04-.239-.112a2.47 2.47 0 01-.287-.375 6.18 6.18 0 01-.248-.471c-.622.734-1.405 1.101-2.347 1.101-.67 0-1.205-.191-1.596-.574-.39-.384-.59-.894-.59-1.533 0-.678.24-1.23.726-1.644.487-.415 1.133-.623 1.955-.623.272 0 .551.024.846.064.296.04.6.104.918.176v-.583c0-.607-.127-1.03-.375-1.277-.255-.248-.686-.367-1.3-.367-.28 0-.568.031-.863.103-.295.072-.583.16-.862.272a2.4 2.4 0 01-.28.104.488.488 0 01-.127.023c-.112 0-.168-.08-.168-.247v-.391c0-.128.016-.224.056-.28a.597.597 0 01.224-.167 4.577 4.577 0 011.005-.36 4.84 4.84 0 011.246-.151c.95 0 1.644.216 2.091.647.44.43.662 1.085.662 1.963v2.586h.016zm-3.24 1.214c.263 0 .534-.048.822-.144a1.78 1.78 0 00.758-.51 1.27 1.27 0 00.272-.512c.047-.191.08-.423.08-.694v-.335a6.66 6.66 0 00-.735-.136 6.02 6.02 0 00-.75-.048c-.535 0-.926.104-1.19.32-.263.215-.39.518-.39.917 0 .375.095.655.295.846.191.2.47.296.838.296zm6.41.862c-.144 0-.24-.024-.304-.08-.064-.048-.12-.16-.168-.311L7.586 6.726a1.398 1.398 0 01-.072-.32c0-.128.064-.2.191-.2h.783c.151 0 .255.025.31.08.065.048.113.16.16.312l1.342 5.284 1.245-5.284c.04-.16.088-.264.151-.312a.549.549 0 01.32-.08h.638c.152 0 .256.025.32.08.063.048.12.16.151.312l1.261 5.348 1.381-5.348c.048-.16.104-.264.16-.312a.52.52 0 01.311-.08h.743c.127 0 .2.065.2.2 0 .04-.009.08-.017.128a1.137 1.137 0 01-.056.2l-1.923 6.17c-.048.16-.104.263-.168.311a.51.51 0 01-.303.08h-.687c-.15 0-.255-.024-.32-.08-.063-.056-.119-.16-.15-.32L12.32 7.747l-1.23 5.14c-.04.16-.087.264-.15.32-.065.056-.177.08-.32.08l-.686.001zm10.256.215c-.415 0-.83-.048-1.229-.143-.399-.096-.71-.2-.918-.32-.128-.071-.215-.151-.247-.223a.563.563 0 01-.048-.224v-.407c0-.167.064-.247.183-.247.048 0 .096.008.144.024.048.016.12.048.2.08.271.12.566.215.878.279.32.064.63.096.95.096.502 0 .894-.088 1.165-.264a.86.86 0 00.415-.758.777.777 0 00-.215-.559c-.144-.151-.416-.287-.807-.415l-1.157-.36c-.583-.183-1.014-.454-1.277-.813a1.902 1.902 0 01-.4-1.158c0-.335.073-.63.216-.886.144-.255.335-.479.575-.654.24-.184.51-.32.83-.415.32-.096.655-.136 1.006-.136.175 0 .36.008.535.032.183.024.35.056.518.088.16.04.312.08.455.127.144.048.256.096.336.144a.69.69 0 01.24.2.43.43 0 01.071.263v.375c0 .168-.064.256-.184.256a.83.83 0 01-.303-.096 3.652 3.652 0 00-1.532-.311c-.455 0-.815.071-1.062.223-.248.152-.375.383-.375.71 0 .224.08.416.24.567.16.152.454.304.877.44l1.134.358c.574.184.99.44 1.237.767.247.327.367.702.367 1.117 0 .343-.072.655-.207.926a2.157 2.157 0 01-.583.703c-.248.2-.543.343-.886.447-.36.111-.734.167-1.142.167z" />
    <path fill="#F90" d="M.378 15.475c3.384 1.963 7.56 3.153 11.877 3.153 2.914 0 6.114-.607 9.06-1.852.44-.2.814.287.383.607-2.626 1.94-6.442 2.969-9.722 2.969-4.598 0-8.74-1.7-11.87-4.526-.247-.223-.024-.527.272-.351zm23.531-.2c.287.36-.08 2.826-1.485 4.007-.215.184-.423.088-.327-.151l.175-.439c.343-.88.802-2.198.52-2.555-.336-.43-2.22-.207-3.074-.103-.255.032-.295-.192-.063-.36 1.5-1.053 3.967-.75 4.254-.399z" />
  </svg>;
}

export function AiLogo({ logo, size = "sm" }: { logo: AiLogoName | null; size?: "sm" | "md" }) {
  if (!logo) return null;
  if (logo === "kimi") return <KimiLogo size={size} />;
  if (logo === "aws") return <AwsLogo size={size} />;
  if (logo === "opencode") return <OpenCodeLogo size={size} />;
  const file = logos[logo];
  return file.color
    ? <img className={s.logo} data-ai-logo={logo} data-size={size} src={file.src} alt="" aria-hidden="true" />
    : <span className={`${s.logo} ${s.mono}`} data-ai-logo={logo} data-size={size}
      style={{ "--ai-logo-image": `url("${file.src}")` } as CSSProperties} aria-hidden="true" />;
}
