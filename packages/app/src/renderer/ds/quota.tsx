import type { UsageWindow } from "@pecore/schemas";
import { dateTime } from "../components/ui";
import { Progress } from "./feedback";
import { Columns, Inline, Stack } from "./layout";
import { Text } from "./text";

function reset(window: UsageWindow): string | null {
  if (window.resetsAt !== null) return `Resets ${dateTime(window.resetsAt)}`;
  if (window.resetText !== null) return `Resets ${window.resetText}`;
  return null;
}

export function QuotaWindow({ label, window }: { label: string; window: UsageWindow | null }) {
  const resetText: string | null = window ? reset(window) : null;
  const percent: number | null = window ? Math.round(window.usedPercent) : null;
  const tone: "info" | "warning" | "error" = percent !== null && percent >= 90 ? "error"
    : percent !== null && percent >= 75 ? "warning" : "info";
  return (
    <Stack gap="item">
      <Inline justify="between">
        <Text size="sm" tone="muted">{label}</Text>
        {percent !== null
          ? <Text size="sm" weight="strong">{percent}% used</Text>
          : <Text size="sm" tone="muted">Unavailable</Text>}
      </Inline>
      {window && <Progress value={window.usedPercent} label={`${label} quota`} size="thick" tone={tone} />}
      {resetText && <Text size="sm" tone="muted">{resetText}</Text>}
    </Stack>
  );
}

export function QuotaWindows({ windows, unavailable = "Quota unavailable" }: { windows: UsageWindow[]; unavailable?: string }) {
  if (windows.length === 0) return <Text size="sm" tone="muted">{unavailable}</Text>;
  const fiveHour: UsageWindow | null = windows.find((window) => window.kind === "five_hour") ?? null;
  const weekly: UsageWindow | null = windows.find((window) => window.kind === "weekly") ?? null;
  return (
    <Columns>
      <QuotaWindow label="5-hour" window={fiveHour} />
      <QuotaWindow label="Weekly" window={weekly} />
    </Columns>
  );
}
