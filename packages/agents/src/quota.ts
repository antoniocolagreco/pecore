import type { UsageWindow } from "@pecore/schemas";
import { startSession } from "./session";
import type { Login, Quota, ResolvedConnector, Spawn } from "./types";

/** Local commands exposed by the pinned harness adapters. They use the existing login. */
const quotaCommands: Readonly<Record<string, string>> = {
  "claude-code": "/usage",
  codex: "/status",
};

const quotaTimeoutMs = 30_000;

export function hasQuotaSource(connector: string): boolean {
  return quotaCommands[connector] !== undefined;
}

function percent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

function windowKind(label: string): "five_hour" | "weekly" | null {
  const text: string = label.toLowerCase();
  if (/(^|\s)5h(\s|$)|5[- ]hour/.test(text)) return "five_hour";
  if (/weekly|7[- ]day|(^|\s)7d(\s|$)/.test(text)) return "weekly";
  return null;
}

function resetAt(text: string | null): number | null {
  // Adapter reset text often omits the year, e.g. "Nov 18, 7:30 PM". Date.parse would assume the current year.
  if (!text || !/\b\d{4}\b/.test(text)) return null;
  const parsed: number = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : null;
}

function windowOf(kind: "five_hour" | "weekly", usedPercent: number, reset: string | null): UsageWindow {
  return {
    kind,
    usedPercent: percent(usedPercent),
    resetsAt: resetAt(reset),
    resetText: reset,
    consumedTokens: null,
    remainingTokens: null,
  };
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
      consumedTokens: null,
      remainingTokens: null,
    });
  }
  return windows;
}

function codexGroup(label: string, kind: "five_hour" | "weekly"): string {
  const text: string = label.replace(/:$/, "").trim();
  const suffix: RegExp = kind === "five_hour"
    ? /\s*(?:5h|5[- ]hour)(?:\s+limit)?$/i
    : /\s*(?:weekly|7[- ]day|7d)(?:\s+limit)?$/i;
  return text.replace(suffix, "").trim().toLowerCase();
}

function codexWindow(line: string): { group: string; window: UsageWindow } | null {
  const match: RegExpExecArray | null = /^\*\*(.+?)\*\*\s*:?\s*(\d+(?:\.\d+)?)%\s*left(?:\s*\(resets\s+([^)]+)\))?/i.exec(line);
  if (!match) return null;
  const kind = windowKind(match[1]!);
  if (!kind) return null;
  // Codex reports the percentage left; the screen always shows the used percentage.
  return { group: codexGroup(match[1]!, kind), window: windowOf(kind, 100 - Number(match[2]), match[3]?.trim() ?? null) };
}

function parseCodex(text: string): UsageWindow[] {
  // /status can print more than one limit group; only the main codex group is the account quota.
  const groups = new Map<string, Map<"five_hour" | "weekly", UsageWindow>>();
  for (const raw of text.split(/\r?\n/)) {
    const parsed = codexWindow(raw.trim());
    if (!parsed) continue;
    let group = groups.get(parsed.group);
    if (!group) {
      group = new Map();
      groups.set(parsed.group, group);
    }
    group.set(parsed.window.kind, parsed.window);
  }
  const principal = groups.get("codex") ?? groups.values().next().value;
  if (!principal) return [];
  return (["five_hour", "weekly"] as const).flatMap((kind) => principal.has(kind) ? [principal.get(kind)!] : []);
}

export function parseQuotaText(connector: string, text: string): UsageWindow[] {
  if (connector === "codex") return parseCodex(text);
  if (connector !== "claude-code") return [];
  const found = new Map<"five_hour" | "weekly", UsageWindow>();
  for (const raw of text.split(/\r?\n/)) {
    const line: string = raw.trim();
    if (!line) continue;
    const match: RegExpExecArray | null = /^\*\*(.+?)\*\*\s*—\s*\*\*(\d+(?:\.\d+)?)%\*\*(.*)$/.exec(line);
    if (!match) continue;
    const label: string = match[1]!;
    const kind = windowKind(label);
    if (!kind) continue;
    if (kind === "weekly" && !/all models/i.test(label)) continue;
    const reset: string | null = /(?:^|\s)Resets\s+(.+)$/.exec(match[3]!)?.[1]?.trim() ?? null;
    found.set(kind, windowOf(kind, Number(match[2]), reset));
  }
  return (["five_hour", "weekly"] as const).flatMap((kind) => found.has(kind) ? [found.get(kind)!] : []);
}

export type QuotaReadParams = {
  connector: ResolvedConnector;
  login: Login;
  spawn: Spawn;
  cwd: string;
  timeoutMs?: number;
};

export async function readQuota(p: QuotaReadParams): Promise<UsageWindow[] | null> {
  const command: string | undefined = quotaCommands[p.connector.name];
  if (!command) return null;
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
    const parsed: UsageWindow[] = parseQuotaText(p.connector.name, result.text || result.finalText);
    if (parsed.length) return parsed;
    if (result.quota) return windowsFromQuota(result.quota);
    return [];
  } finally {
    if (timer) clearTimeout(timer);
    if (session) await session.close();
  }
}
