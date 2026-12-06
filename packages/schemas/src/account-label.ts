import { forgeServices } from "./accounts";
import type { ForgeAccount, ServiceAccount } from "./accounts";

const placeholders = new Set(["atlassian account", "linear account"]);

function join(parts: (string | null | undefined)[]): string {
  return parts.map((part) => part?.trim()).filter((part): part is string => !!part).join(" · ");
}

function serviceProvider(account: ServiceAccount): string | undefined {
  if (account.tool === "linear") return "Linear";
  if (account.tool === "atlassian" || account.tool === "acli") return "Jira";
  return account.service.trim() || undefined;
}

function serviceTechnology(account: ServiceAccount): string | undefined {
  if (account.tool === "atlassian" || account.tool === "linear") return "MCP";
  if (account.tool === "acli") return "CLI";
  return undefined;
}

function serviceParts(account: ServiceAccount): { name: string | undefined; site: string | undefined } {
  if (account.tool !== "linear" || account.site) return { name: knownName(account.user), site: account.site };
  const [name, ...workspace] = account.user.split(" @ ");
  return { name: knownName(name), site: workspace.join(" @ ") || undefined };
}

function knownName(name: string | undefined): string | undefined {
  return name && !placeholders.has(name.trim().toLowerCase()) ? name : undefined;
}

export function accountLabel(account: ForgeAccount | ServiceAccount): string {
  if (account.kind === "forge") {
    const name: string = account.forge === "codecommit" ? account.user || account.awsProfile || "" : account.user;
    const technology: string = account.forge === "bitbucket" ? "Git credentials" : "CLI";
    return join([forgeServices[account.forge].label, technology, name, account.host]);
  }
  const { name, site } = serviceParts(account);
  return join([serviceProvider(account), serviceTechnology(account), name, site]);
}

export function activeJiraAccountLabel(site: string | null | undefined): string {
  return join(["Jira", "CLI", "active login", site]);
}
