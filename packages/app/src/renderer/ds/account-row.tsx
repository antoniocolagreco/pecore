import type { AiLogo as AiLogoName } from "@pecore/schemas";
import type { ReactNode } from "react";
import { AiLogo } from "./ai-logo";
import { Switch } from "./choice";
import { Avatar, Item } from "./data";

function initials(name: string): string {
  return name.split(/[\s·-]+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join("");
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
