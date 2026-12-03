import type { UsageWindow } from "@pecore/schemas";

export function quotaPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

export function quotaWindow(kind: UsageWindow["kind"], usedPercent: number, resetText: string | null): UsageWindow {
  // Adapter reset text often omits the year, e.g. "Nov 18, 7:30 PM". Date.parse would assume the current year.
  const resetsAt: number | null = resetText && /\b\d{4}\b/.test(resetText) ? Date.parse(resetText) : null;
  return {
    kind,
    usedPercent: quotaPercent(usedPercent),
    resetsAt: Number.isFinite(resetsAt) ? resetsAt : null,
    resetText,
  };
}

export function quotaWindowKind(label: string): UsageWindow["kind"] | null {
  const text: string = label.toLowerCase();
  if (/(^|\s)5h(\s|$)|5[- ]hour/.test(text)) return "five_hour";
  if (/weekly|7[- ]day|(^|\s)7d(\s|$)/.test(text)) return "weekly";
  return null;
}

export function orderedWindows(found: Map<UsageWindow["kind"], UsageWindow>): UsageWindow[] {
  return (["five_hour", "weekly"] as const).flatMap((kind) => found.has(kind) ? [found.get(kind)!] : []);
}
