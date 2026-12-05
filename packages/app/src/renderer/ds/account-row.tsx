import type { AiLogo as AiLogoName } from "@pecore/schemas";
import type { ReactNode } from "react";
import { AiLogo } from "./ai-logo";
import { Switch } from "./choice";
import { Avatar, Item } from "./data";
import { Badge, StatusDot } from "./feedback";
import type { Tone } from "./feedback";

function initials(name: string): string {
  return name.split(/[\s·-]+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join("");
}

const stateText: Record<string, string> = {
  logged_out: "Logged out",
  not_installed: "Not installed",
  no_models: "No models",
  error: "Error",
  unknown: "Unknown",
  coming_soon: "Coming soon",
};

export function AccountStateBadge({ state, tone }: { state: string | null; tone?: Tone }) {
  if (state === "disabled") return <Badge>Disabled</Badge>;
  if (state === "unchecked" || state === "not_checked" || state === null) return <Badge tone={tone}>Not checked</Badge>;
  if (state === "logged_in") return <StatusDot label="Logged in" />;
  const text: string = stateText[state] ?? state;
  const resolved: Tone = tone ?? (state === "no_models" ? "warning" : state === "logged_out" || state === "error" ? "danger" : "neutral");
  return <Badge tone={resolved} dot={resolved !== "neutral"}>{text}</Badge>;
}

export function AccountRow({ name, detail, badges, actions, logo, muted, enabled, switchLabel, onEnabledChange, toggleDisabled, children }: {
  name: string; detail?: ReactNode; badges?: ReactNode; actions?: ReactNode; logo?: AiLogoName | null; muted?: boolean;
  enabled?: boolean; switchLabel?: string; onEnabledChange?(enabled: boolean): void; toggleDisabled?: boolean; children?: ReactNode;
}) {
  const toggle: ReactNode = enabled !== undefined && onEnabledChange && switchLabel
    ? <Switch ariaLabel={switchLabel} checked={enabled} disabled={toggleDisabled} onCheckedChange={onEnabledChange} />
    : null;
  return <Item
    muted={muted}
    leading={<Avatar>{logo ? <AiLogo logo={logo} size="md" /> : initials(name)}</Avatar>}
    title={name}
    badges={badges}
    detail={detail}
    actions={(actions || toggle) ? <>{actions}{toggle}</> : undefined}
  >
    {children}
  </Item>;
}
