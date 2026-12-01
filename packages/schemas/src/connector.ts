import { z } from "zod";
import { Argv, platformValue } from "./common";

export const ErrorRule = z
  .object({
    pattern: z.string().min(1),
    in: z.enum(["error", "text"]),
    kind: z.enum(["quota", "rate_limit", "auth", "other"]),
    resetAt: z.string().nullable().default(null),
    resetFormat: z.enum(["epoch", "iso", "seconds"]).optional(),
  })
  .strict()
  .superRefine((r, ctx) => {
    try {
      new RegExp(r.pattern);
    } catch {
      ctx.addIssue({ code: "custom", path: ["pattern"], message: "invalid regular expression" });
    }
    if (r.resetAt !== null && r.resetFormat === undefined) ctx.addIssue({ code: "custom", path: ["resetFormat"], message: "required with resetAt" });
  });
export type ErrorRule = z.infer<typeof ErrorRule>;

const SessionConfigEntry = z.tuple([z.string().min(1), z.string()]);

export const ProviderSource = z
  .object({
    command: platformValue(Argv),
    path: z.string().min(1).nullable().default(null),
    defaultPath: z.string().min(1).nullable().default(null),
    pattern: z.string().min(1).nullable().default(null),
  })
  .strict()
  .superRefine((providers, ctx) => {
    if ((providers.path === null) !== (providers.defaultPath === null)) {
      ctx.addIssue({ code: "custom", path: [providers.path === null ? "path" : "defaultPath"], message: "required with the other path" });
    }
    if (providers.pattern !== null) {
      try {
        new RegExp(providers.pattern);
      } catch {
        ctx.addIssue({ code: "custom", path: ["pattern"], message: "invalid regular expression" });
      }
    }
  });
export type ProviderSource = z.infer<typeof ProviderSource>;

export const LoginCheckKind = z.enum(["identity", "models"]);

export const LoginCheck = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("identity") }).strict(),
  z
    .object({
      kind: z.literal("models"),
      source: z.enum(["command", "session"]),
      command: platformValue(Argv).nullable().default(null),
      pattern: z.string().min(1).nullable().default(null),
    })
    .strict()
    .superRefine((check, ctx) => {
      if (check.source === "command") {
        if (check.command === null) ctx.addIssue({ code: "custom", path: ["command"], message: "required when source is command" });
        if (check.pattern === null) {
          ctx.addIssue({ code: "custom", path: ["pattern"], message: "required when source is command" });
        } else {
          try {
            new RegExp(check.pattern);
          } catch {
            ctx.addIssue({ code: "custom", path: ["pattern"], message: "invalid regular expression" });
          }
        }
      } else if (check.command !== null || check.pattern !== null) {
        ctx.addIssue({ code: "custom", path: ["command"], message: "only with source command" });
      }
    }),
]);
export type LoginCheck = z.infer<typeof LoginCheck>;

export const Connector = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9-]*$/),
    title: z.string().min(1),
    kind: z.enum(["native", "adapter"]),
    harness: z
      .object({
        program: z.string().min(1),
        versionArgs: z.array(z.string()),
        versionRange: z.string().min(1),
      })
      .strict(),
    command: Argv,
    env: z.record(z.string(), z.string()).default({}),
    configDirEnv: z.string().nullable().default(null),
    configDirFiles: z.array(z.object({ path: z.string().min(1), content: z.string(), protectedContent: z.string().nullable().default(null) }).strict()).default([]),
    sessionConfig: z.array(SessionConfigEntry).default([]),
    sessionMeta: z.record(z.string(), z.unknown()).nullable().default(null),
    reader: z.enum(["claude-code", "codex", "opencode", "pi"]).nullable().default(null),
    errors: z.array(ErrorRule).default([]),
    loginCommand: platformValue(Argv).nullable().default(null),
    loginUrlPattern: z.string().nullable().default(null),
    loginReadsCode: z.boolean().default(false),
    loginCodeEnd: z.enum(["\n", "\r"]).default("\n"),
    loginProviders: z.object({ command: platformValue(Argv), pattern: z.string().min(1) }).strict().nullable().default(null),
    providers: ProviderSource.nullable().default(null),
    loginCheck: LoginCheck.default({ kind: "identity" }),
    beforeLogin: platformValue(z.array(Argv)).optional(),
    beforeStart: platformValue(z.array(Argv)).optional(),
    identityCommand: Argv.nullable().default(null),
    identityField: z.string().nullable().default(null),
    identityLoggedOutText: z.string().min(1).optional(),
  })
  .strict();
export type Connector = z.infer<typeof Connector>;
