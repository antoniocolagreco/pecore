import { z } from "zod";

const AccountId = z.string().regex(/^[a-z][a-z0-9-]*$/);

export const ModelAccount = z
  .object({
    id: AccountId,
    kind: z.literal("model"),
    provider: z.string().min(1),
    connector: z.string().min(1),
    login: z.enum(["subscription", "api-key"]),
    email: z.email().nullable().default(null),
    maxParallel: z.number().int().positive().default(2),
    enabled: z.boolean().optional(),
  })
  .strict();

export const ForgeKind = z.enum(["github", "gitlab", "bitbucket", "codecommit", "git"]);
export type ForgeKind = z.infer<typeof ForgeKind>;
export const forgeServices = {
  github: { host: "github.com", tool: "gh", label: "GitHub" },
  gitlab: { host: "gitlab.com", tool: "glab", label: "GitLab" },
  bitbucket: { host: "bitbucket.org", tool: "git", label: "Bitbucket" },
  codecommit: { host: "", tool: "aws", label: "AWS CodeCommit" },
  git: { host: "", tool: "git", label: "Private Git server" },
} as const;

export const CommitAuthor = z.object({ name: z.string(), email: z.union([z.email(), z.literal("")]) }).strict();
export type CommitAuthor = z.infer<typeof CommitAuthor>;

export const ForgeAccount = z
  .object({
    id: AccountId,
    kind: z.literal("forge"),
    forge: ForgeKind,
    host: z.string().min(1),
    tool: z.enum(["gh", "glab", "aws", "git"]),
    user: z.string(),
    awsProfile: z.string().trim().min(1).optional(),
    author: CommitAuthor,
    enabled: z.boolean().optional(),
  })
  .strict()
  .superRefine((account, ctx) => {
    if (account.forge === "codecommit" && account.awsProfile === undefined) {
      ctx.addIssue({ code: "custom", path: ["awsProfile"], message: "Choose the AWS CLI profile for CodeCommit." });
    }
  });

export function forgeHost(host: string): string {
  const trimmed: string = host.trim();
  const scp: RegExpExecArray | null = /^[^@/]+@([^:/]+):/.exec(trimmed);
  if (scp) return scp[1]!.toLowerCase();
  return trimmed.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^[^@/]*@/, "").split("/")[0]!.toLowerCase();
}

export function forgeForHost(host: string): ForgeKind {
  const normalized: string = forgeHost(host).replace(/:\d+$/, "");
  if (normalized === "github.com") return "github";
  if (normalized === "gitlab.com") return "gitlab";
  if (normalized === "bitbucket.org") return "bitbucket";
  if (/^git-codecommit(?:-fips)?\.[a-z0-9-]+\.amazonaws\.com(?:\.cn)?$/.test(normalized)) return "codecommit";
  return "git";
}

export const ServiceAccount = z
  .object({
    id: AccountId,
    kind: z.literal("service"),
    service: z.string().min(1),
    tool: z.string().min(1),
    user: z.string().min(1),
    site: z.string().min(1).max(253).optional(),
    enabled: z.boolean().optional(),
  })
  .strict();

export const Account = z.discriminatedUnion("kind", [ModelAccount, ForgeAccount, ServiceAccount]);
export type Account = z.infer<typeof Account>;

export function accountEnabled(account: Account): boolean {
  return account.enabled !== false;
}
export type ModelAccount = z.infer<typeof ModelAccount>;
export type ForgeAccount = z.infer<typeof ForgeAccount>;

export function codeCommitProfile(account: ForgeAccount): string {
  if (!account.awsProfile) throw new Error(`CodeCommit account ${account.id} has no AWS profile`);
  return account.awsProfile;
}

export function nextForgeAccountId(tool: ForgeAccount["tool"], hint: string, taken: ReadonlySet<string>): string {
  const base: string = `${tool}-${hint.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "account"}`;
  let id: string = base;
  for (let suffix: number = 2; taken.has(id); suffix++) id = `${base}-${suffix}`;
  return id;
}
export type ServiceAccount = z.infer<typeof ServiceAccount>;
export const atlassianAccount: ServiceAccount = {
  id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "Atlassian account",
};
export const linearAccount: ServiceAccount = {
  id: "linear", kind: "service", service: "Linear", tool: "linear", user: "Linear account",
};

export const Accounts = z
  .object({
    accounts: z.array(Account).default([]),
  })
  .strict()
  .superRefine((a, ctx) => {
    const seen = new Set<string>();
    for (const [i, acc] of a.accounts.entries()) {
      if (seen.has(acc.id)) ctx.addIssue({ code: "custom", path: ["accounts", i, "id"], message: `duplicate id ${acc.id}` });
      seen.add(acc.id);
    }
  });
export type Accounts = z.infer<typeof Accounts>;

export function withForgeHosts(file: Accounts): Accounts {
  return { ...file, accounts: file.accounts.map((account) => account.kind === "forge" ? { ...account, host: forgeHost(account.host) } : account) };
}
