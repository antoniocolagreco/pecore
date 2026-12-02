import type { UsageWindow } from "@pecore/schemas";
import { dateTime } from "../components/ui";
import { Progress } from "./feedback";
import s from "./quota.module.css";

function tokens(value: number): string {
  return new Intl.NumberFormat().format(value);
}

function reset(window: UsageWindow): string | null {
  if (window.resetsAt !== null) return `Resets ${dateTime(window.resetsAt)}`;
  if (window.resetText !== null) return `Resets ${window.resetText}`;
  return null;
}

function counts(window: UsageWindow): string | null {
  const parts: string[] = [];
  if (window.consumedTokens !== null) parts.push(`${tokens(window.consumedTokens)} consumed`);
  if (window.remainingTokens !== null) parts.push(`${tokens(window.remainingTokens)} remaining`);
  return parts.length ? parts.join(" · ") : null;
}

export function QuotaWindow({ label, window }: { label: string; window: UsageWindow | null }) {
  const resetText: string | null = window ? reset(window) : null;
  const countText: string | null = window ? counts(window) : null;
  return (
    <div className={s.window}>
      <div className={s.head}>
        <span className={s.label}>{label}</span>
        {window ? <span className={s.percent}>{Math.round(window.usedPercent)}% used</span> : <span className={s.unavailable}>Unavailable</span>}
      </div>
      {window && <Progress value={window.usedPercent} label={`${label} quota`} />}
      {(resetText || countText) && <div className={s.details}>
        {resetText && <span>{resetText}</span>}
        {countText && <span>{countText}</span>}
      </div>}
    </div>
  );
}

export function QuotaWindows({ windows, unavailable = "Quota unavailable" }: { windows: UsageWindow[]; unavailable?: string }) {
  const fiveHour: UsageWindow | null = windows.find((window) => window.kind === "five_hour") ?? null;
  const weekly: UsageWindow | null = windows.find((window) => window.kind === "weekly") ?? null;
  return (
    <div className={s.windows}>
      {windows.length === 0 && <span className={s.note}>{unavailable}</span>}
      <div className={s.grid}>
        <QuotaWindow label="5-hour" window={fiveHour} />
        <QuotaWindow label="Weekly" window={weekly} />
      </div>
    </div>
  );
}
