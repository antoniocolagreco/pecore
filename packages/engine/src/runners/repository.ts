import { join } from "node:path";
import type { ForgeAccount, ForgeOperation, JobDefinitions, AccountCommand, ProjectRepository } from "@pecore/schemas";
import { hasCommandAccount, isForgeOperation } from "@pecore/schemas";
import { loadNodeFile } from "../definitions/load";
import { snapshotNode } from "../definitions/snapshot";
import type { ProjectContext } from "../graph/executor";
import { loadForgeDefaults } from "../projects/defaults";
import { credentialSettings, forgeEnv } from "./forge-env";

export function repositoryAccount(ctx: ProjectContext, node: Pick<AccountCommand, "name" | "account" | "script">, repository: ProjectRepository | undefined): ForgeAccount {
  const id: string | undefined = node.account === "project.account" || (!node.script && isForgeOperation(node.name))
    ? repository?.remote?.account
    : ctx.project.credentials?.[node.account] ?? node.account;
  const account: ForgeAccount | undefined = id === undefined ? undefined : ctx.forgeAccount(id);
  if (!account) throw new Error(`${node.name}: choose a Git hosting account in Settings → Accounts or in the node editor.`);
  return account;
}

export async function repositoryDefinition(
  ctx: ProjectContext, node: AccountCommand, account: ForgeAccount, contents?: Readonly<Record<string, string>>,
): Promise<JobDefinitions["nodes"][string] & { definition: AccountCommand }> {
  if (!isForgeOperation(node.name) || node.script) {
    return snapshotNode({ ...node, account: account.id }, ctx.defs.nodeDir, contents);
  }
  return forgeOperationDefinition(ctx, node.name, account, node.description);
}

export function repositorySetupDefinition(ctx: ProjectContext, repository: ProjectRepository): ReturnType<typeof forgeOperationDefinition> {
  const account: ForgeAccount = repositoryAccount(ctx, { name: "create-repo", account: "project.account", script: "" }, repository);
  return forgeOperationDefinition(ctx, "create-repo", account);
}

async function forgeOperationDefinition(
  ctx: ProjectContext, name: ForgeOperation, account: ForgeAccount, description?: string,
): Promise<JobDefinitions["nodes"][string] & { definition: AccountCommand }> {
  const forge = await loadForgeDefaults(ctx.templates, account.forge);
  const implementation: string | null = forge.createRepo;
  if (!implementation) throw new Error("This Git hosting provider requires an existing repository.");
  const dir: string = join(ctx.templates, "forges", "nodes");
  const { value } = await loadNodeFile(join(dir, implementation + ".json"));
  if (!hasCommandAccount(value) || !value.script) throw new Error("This operation is unavailable for the project's Git hosting provider.");
  return snapshotNode({ ...value, name, description: description ?? value.description, account: account.id }, dir);
}

export async function repositoryEnv(ctx: ProjectContext, account: ForgeAccount, repository: ProjectRepository): Promise<Record<string, string>> {
  const { credentialHelper } = await loadForgeDefaults(ctx.templates, account.forge);
  const settings: [string, string][] = [["core.hooksPath", "/dev/null"], ["core.fsmonitor", "false"]];
  if (credentialHelper) settings.push(...credentialSettings(credentialHelper));
  return {
    ...await forgeEnv(account),
    PECORE_PROJECT_UPDATE_BRANCHES: repository.updateBranches,
    GIT_TERMINAL_PROMPT: "0",
    GIT_ASKPASS: "/bin/false",
    GCM_INTERACTIVE: "never",
    GIT_CONFIG_COUNT: String(settings.length),
    ...Object.fromEntries(settings.flatMap(([key, value], index) => [[`GIT_CONFIG_KEY_${index}`, key], [`GIT_CONFIG_VALUE_${index}`, value]])),
  };
}
