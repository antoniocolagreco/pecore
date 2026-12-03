import type { UsageWindow } from "@pecore/schemas";
import { readerFor } from "./readers";
import { startSession } from "./session";
import type { Login, Quota, ResolvedConnector, Spawn } from "./types";

const quotaTimeoutMs = 30_000;

function percent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

function windowsFromQuota(quota: Quota): UsageWindow[] {
  const windows: UsageWindow[] = [];
  for (const [key, kind] of [["five_hour", "five_hour"], ["seven_day", "weekly"]] as const) {
    const value = quota.windows?.[key];
    if (!value) continue;
    windows.push({
      kind,
      usedPercent: percent(value.utilization <= 1 ? value.utilization * 100 : value.utilization),
      resetsAt: Number.isFinite(value.resetAt) && value.resetAt > 0 ? value.resetAt : null,
      resetText: null,
    });
  }
  return windows;
}

export type QuotaReadParams = {
  connector: ResolvedConnector;
  login: Login;
  spawn: Spawn;
  cwd: string;
  timeoutMs?: number;
};

export async function readQuota(p: QuotaReadParams): Promise<UsageWindow[] | null> {
  const command: string | null = p.connector.quotaCommand;
  if (command === null) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut: boolean = false;
  let session: Awaited<ReturnType<typeof startSession>> | undefined;
  // The timer covers both opening the ACP session and the local quota command.
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      if (session) void session.cancel().catch(() => undefined);
      reject(new Error("quota read timed out"));
    }, p.timeoutMs ?? quotaTimeoutMs);
  });
  try {
    const opening = startSession({ connector: p.connector, login: p.login, spawn: p.spawn, cwd: p.cwd, model: "" });
    void opening.then((opened) => {
      if (timedOut) void opened.close().catch(() => undefined);
    }, () => undefined);
    session = await Promise.race([opening, timeout]);
    const result = await Promise.race([session.prompt(command), timeout]);
    if (result.error) throw new Error(result.error.kind === "auth" ? "not logged in" : "the harness did not report quota");
    const parsed: UsageWindow[] = readerFor(p.connector.reader).quota?.(result.text || result.finalText) ?? [];
    if (parsed.length) return parsed;
    if (result.quota) return windowsFromQuota(result.quota);
    return [];
  } finally {
    if (timer) clearTimeout(timer);
    if (session) await session.close();
  }
}
