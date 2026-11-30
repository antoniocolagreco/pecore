import type { PrerequisiteView } from "@pecore/schemas";
import { CommitAuthor } from "@pecore/schemas";
import { codeCommitIdentity } from "../../accounts/forges";
import { readGitAuthor } from "../../workdir/git-as";
import { checkPrerequisites } from "../../home/prerequisites";
import type { Prerequisite } from "../../home/prerequisites";
import type { Engine } from "../../main";
import { NotFoundError } from "../../main";
import { HttpError } from "../server";
import type { Handlers } from "../server";

const prerequisiteSetting: Record<string, string> = { compose: "servicesRuntime", gh: "accounts", glab: "accounts", aws: "accounts", sudo: "protectedMode", setfacl: "protectedMode" };

async function prerequisites(engine: Engine): Promise<Prerequisite[]> {
  const { settings, accounts } = engine.global();
  const services = settings.servicesRuntime !== null || [...engine.projects.values()].some(({ ctx }) => ctx.project.services !== null);
  return checkPrerequisites({ accounts: accounts.accounts, protectedMode: settings.protectedMode, services, servicesRuntime: settings.servicesRuntime });
}

async function conflictOn<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof HttpError || e instanceof NotFoundError) throw e;
    throw new HttpError("conflict", (e as Error).message);
  }
}

export function systemHandlers(engine: Engine) {
  return {
    setProtectedMode: async ({ body }) => {
      await conflictOn(() => engine.setProtectedMode(body.on, body.removeUser));
      return { ok: true };
    },
    listLogins: async () => engine.loginViews(),
    getActiveJira: async () => engine.activeJira(),
    getForgeAccountDefaults: async ({ query }) => {
      const [git, codeCommit] = await Promise.all([readGitAuthor(), query.awsProfile ? codeCommitIdentity(query.awsProfile) : null]);
      return { author: CommitAuthor.safeParse(git).data ?? { name: git.name, email: "" }, codeCommit };
    },
    startHarnessLogin: async ({ params, body }) => ({ loginId: await conflictOn(() => engine.startHarnessLogin(params.connector, body.provider, body.loginId)) }),
    startTrackerLogin: async ({ params }) => ({ loginId: await conflictOn(() => engine.startTrackerLogin(params.server)) }),
    loginCode: async ({ params, body }) => {
      await conflictOn(async () => engine.sendLoginCode(params.id, body.code));
      return { ok: true };
    },
    stopLogin: async ({ params }) => {
      await conflictOn(() => engine.stopLogin(params.id));
      return { ok: true };
    },
    recheckLogin: async ({ params }) => engine.recheckLogin(params.id),
    recheckAccount: async ({ params }) => ({ state: await engine.recheckAccount(params.id) }),
    getAccountStates: async () => engine.accountStates(),
    startAccountLogin: async ({ params }) => ({ loginId: await conflictOn(() => engine.startAccountLogin(params.id)) }),
    startForgeLogin: async ({ body }) => conflictOn(() => engine.startForgeLogin(body.host)),
    ensureForgeAccount: async ({ body }) => conflictOn(() => engine.ensureForgeAccount(body.host)),
    accountOptions: async ({ params, query }) => engine.accountOptions(params.id, query.model ?? null),
    refreshAccountOptions: async ({ params }) => engine.accountOptions(params.id, null, true),
    checkPrerequisites: async (): Promise<PrerequisiteView[]> => (await prerequisites(engine)).map((p) => ({ ...p, setting: prerequisiteSetting[p.tool] ?? null })),
    getSetup: async () => engine.setupView(),
    getAccountDiscovery: async () => engine.accountDiscovery(),
    discoverAccounts: async () => {
      await engine.discoverAccounts();
      return { ok: true };
    },
    loginProviders: async ({ params, query }) => conflictOn(() => engine.loginProviders(params.connector, query.loginId)),
  } satisfies Partial<Handlers>;
}
