import type { ReactNode } from "react";
import s from "./text.module.css";

export function Text({ tone, size, weight, mono, truncate, role, children }: {
  tone?: "muted" | "faint" | "neutral" | "accent" | "success" | "warning" | "danger"; size?: "sm" | "md" | "lg"; weight?: "medium" | "strong"; mono?: boolean; truncate?: boolean; role?: "status"; children: ReactNode;
}) {
  const className: string = [s.text, tone && s[tone], size && s[size], weight && s[weight], mono && s.mono, truncate && s.truncate].filter(Boolean).join(" ");
  return <span className={className} role={role}>{children}</span>;
}

export function BulletList({ label, children }: { label?: string; children: ReactNode }) {
  return <ul className={s.bullets} aria-label={label}>{children}</ul>;
}

export function VisuallyHidden({ role, children }: { role?: "status"; children: ReactNode }) {
  return <span role={role} className={s.visuallyHidden}>{children}</span>;
}

export function IconText({ icon, children, tone, size, mono }: { icon: ReactNode; children: ReactNode; tone?: "muted" | "faint"; size?: "sm" | "md"; mono?: boolean }) {
  return <span className={s.iconText}>{icon}<Text tone={tone} size={size} mono={mono}>{children}</Text></span>;
}
