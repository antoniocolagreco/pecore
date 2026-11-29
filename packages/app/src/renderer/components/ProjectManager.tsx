import type { ProjectManagerIdentity } from "@pecore/schemas";
import type { CSSProperties, ReactNode } from "react";
import { SparkIcon } from "../ds/icons";
import s from "./ProjectManager.module.css";

function light(color: string): boolean {
  const [r, g, b] = [1, 3, 5].map((index) => {
    const channel: number = parseInt(color.slice(index, index + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45;
}

function Avatar({ color, compact = false, children }: { color: string; compact?: boolean; children: ReactNode }) {
  return (
    <span className={[s.avatar, compact && s.compact, light(color) && s.light].filter(Boolean).join(" ")}
      style={{ "--pm": color } as CSSProperties} aria-hidden>
      {children}
    </span>
  );
}

export function ProjectManagerAvatar({ pm, compact = false }: { pm: ProjectManagerIdentity; compact?: boolean }) {
  return <Avatar color={pm.color} compact={compact}>{pm.name.slice(0, 1).toUpperCase()}</Avatar>;
}

export function AssistantAvatar({ compact = false }: { compact?: boolean }) {
  return <Avatar color="var(--accent)" compact={compact}><SparkIcon /></Avatar>;
}
