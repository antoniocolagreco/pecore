import { z } from "zod";

export const UsageWindowKind = z.enum(["five_hour", "weekly"]);
export type UsageWindowKind = z.infer<typeof UsageWindowKind>;

export const UsageWindow = z
  .object({
    kind: UsageWindowKind,
    usedPercent: z.number().min(0).max(100),
    resetsAt: z.number().int().positive().nullable(),
    resetText: z.string().min(1).nullable(),
    consumedTokens: z.number().int().nonnegative().nullable(),
    remainingTokens: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type UsageWindow = z.infer<typeof UsageWindow>;

export const UsageAccount = z
  .object({
    id: z.string().min(1),
    provider: z.string().min(1),
    email: z.string().nullable(),
    enabled: z.boolean(),
    connected: z.boolean(),
    state: z.enum(["logged_in", "logged_out", "unknown", "unchecked"]).nullable(),
    providers: z.array(z.string()),
    supported: z.boolean(),
    readAt: z.number().int().nonnegative().nullable(),
    stale: z.boolean(),
    windows: z.array(UsageWindow).max(2),
    error: z.string().min(1).nullable(),
  })
  .strict();
export type UsageAccount = z.infer<typeof UsageAccount>;

export const UsageHarness = z
  .object({
    connector: z.string().min(1),
    title: z.string().min(1),
    installed: z.boolean(),
    accounts: z.array(UsageAccount),
  })
  .strict();
export type UsageHarness = z.infer<typeof UsageHarness>;

export const UsageView = z.object({ harnesses: z.array(UsageHarness) }).strict();
export type UsageView = z.infer<typeof UsageView>;
