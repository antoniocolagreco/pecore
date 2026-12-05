import type { AiLogo as AiLogoName, HarnessStatus } from "@pecore/schemas";
import type { ReactNode } from "react";
import { AiLogo } from "./ai-logo";
import { Switch } from "./choice";
import { Avatar, Item } from "./data";
import { Badge, StatusDot } from "./feedback";

function initials(name: string): string {
  return name.split(/[\s·-]+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join("");
}

const stateText: Record<string, string> = {
  logged_out: "Logged out",
  not_installed: "Not installed",
  error: "Error",
  unknown: "Unknown",
  coming_soon: "Coming soon",
};

export function AccountStateBadge({ state }: { state: string | null }) {
  if (state === "disabled") return <Badge>Disabled</Badge>;
  if (state === "unchecked" || state === "not_checked" || state === null) return <Badge>Not checked</Badge>;
  if (state === "logged_in") return <StatusDot label="Logged in" />;
  const text: string = stateText[state] ?? state;
  if (state === "logged_out" || state === "error") return <Badge tone="danger" dot>{text}</Badge>;
  return <Badge>{text}</Badge>;
}

export function HarnessStatusBadge({ status }: { status: HarnessStatus }) {
  if (status.state === "ready") return <StatusDot label="Ready" />;
  if (status.state === "no_models") return <Badge tone="warning" dot>No models</Badge>;
  return <Badge tone="danger" dot>Not ready</Badge>;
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
