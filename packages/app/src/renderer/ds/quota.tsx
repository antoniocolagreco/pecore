import type { UsageWindow } from "@pecore/schemas";
import { dateTime } from "../components/ui";
import { Progress } from "./feedback";
import { ReadOnlyField } from "./field";
import { Columns, Stack } from "./layout";
import { Text } from "./text";

function reset(window: UsageWindow): string | null {
  if (window.resetsAt !== null) return `Resets ${dateTime(window.resetsAt)}`;
  if (window.resetText !== null) return `Resets ${window.resetText}`;
  return null;
}

export function QuotaWindow({ label, window }: { label: string; window: UsageWindow | null }) {
  const resetText: string | null = window ? reset(window) : null;
  return (
    <ReadOnlyField label={label} block>
      {window
        ? <Stack gap="item">
          <Text size="sm" weight="strong">{Math.round(window.usedPercent)}% used</Text>
          <Progress value={window.usedPercent} label={`${label} quota`} />
          {resetText && <Text size="sm" tone="muted">{resetText}</Text>}
        </Stack>
        : <Text size="sm" tone="faint">Unavailable</Text>}
    </ReadOnlyField>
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
