import type { UsageWindow } from "@pecore/schemas";
import type { Usage } from "../types";
import { genericReader, obj } from "./claude-code";
import type { Reader } from "./claude-code";
import { orderedWindows, quotaWindow, quotaWindowKind } from "./quota";

function group(label: string, kind: UsageWindow["kind"]): string {
  const text: string = label.replace(/:$/, "").trim();
  const suffix: RegExp = kind === "five_hour"
    ? /\s*(?:5h|5[- ]hour)(?:\s+limit)?$/i
    : /\s*(?:weekly|7[- ]day|7d)(?:\s+limit)?$/i;
  return text.replace(suffix, "").trim().toLowerCase();
}

function readWindow(line: string): { group: string; window: UsageWindow } | null {
  const match: RegExpExecArray | null = /^\*\*(.+?)\*\*\s*:?\s*(\d+(?:\.\d+)?)%\s*left(?:\s*\(resets\s+([^)]+)\))?/i.exec(line);
  if (!match) return null;
  const kind = quotaWindowKind(match[1]!);
  if (!kind) return null;
  // Codex reports the percentage left; the screen always shows the used percentage.
  return { group: group(match[1]!, kind), window: quotaWindow(kind, 100 - Number(match[2]), match[3]?.trim() ?? null) };
}

export const codexReader: Reader = {
  quota(text) {
    // /status can print more than one limit group; only the main codex group is the account quota.
    const groups = new Map<string, Map<UsageWindow["kind"], UsageWindow>>();
    for (const raw of text.split(/\r?\n/)) {
      const parsed = readWindow(raw.trim());
      if (!parsed) continue;
      let windows = groups.get(parsed.group);
      if (!windows) {
        windows = new Map();
        groups.set(parsed.group, windows);
      }
      windows.set(parsed.window.kind, parsed.window);
    }
    const principal = groups.get("codex") ?? groups.values().next().value;
    return principal ? orderedWindows(principal) : [];
  },
  notification(method, params) {
    if (method !== "_auth/status_update") return {};
    const status: ReturnType<typeof obj> = obj(obj(params)?.authStatus);
    if (status?.kind === "none") return { account: { state: "logged_out" } };
    if (status?.kind !== "account") return {};
    const account: ReturnType<typeof obj> = obj(status.account);
    if (typeof account?.email !== "string" || !account.email) return {};
    const plan: unknown = account.plan;
    return { account: { state: "logged_in", email: account.email, ...(typeof plan === "string" ? { plan } : {}) } };
  },
  usage(result) {
    const usage: Usage = genericReader.usage(result);
    return { ...usage, input: Math.max(0, usage.input - usage.cacheRead) };
  },
  model(result) {
    const meta: ReturnType<typeof obj> = obj(obj(result)?._meta);
    const models: unknown = obj(meta?.quota)?.model_usage;
    if (!Array.isArray(models) || models.length !== 1) return undefined;
    const model: unknown = obj(models[0])?.model;
    return typeof model === "string" && model ? model : undefined;
  },
};
