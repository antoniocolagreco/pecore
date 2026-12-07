import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, rename, rm } from "node:fs/promises";
import { cpus, homedir } from "node:os";
import { join } from "node:path";
import { definitionOperations } from "./api/routes/definitions";
import { globalFileHandlers } from "./api/routes/settings";
import { appName, assistantAgentId, BuiltInHarness, ChatForm, CommitAuthor, defaultAgentId, ForgeDiscovery, forgeForHost, forgeHost, forgeServices, freeProjectManager, Hue, maxJobLimit, nextForgeAccountId, projectManagerClash, projectManagers, TrackerDiscovery, withForgeHosts, accountEnabled } from "@pecore/schemas";
import { readQuota, satisfies } from "@pecore/agents";
import type { LoginState } from "@pecore/agents";
import type { Account, AccountCheckState, AccountCheckStates, AccountOptions, AccountState, Accounts, AgentDefinitions, ChatAgent, ForgeAccount, ForgeKind, HarnessStatus, JobState, LiveMessage, LoginView, NodeAgent, NodeAgentCatalog, NotificationTarget, PendingQuestionView, Project, ProjectForgeView, ProjectManagerAgent, Profiles, ProjectInput, ProjectManagerIdentity, ServiceAccount, Settings, SetupView, StoredProjectManager, Tiers, UsageAccount, UsageHarness, UsageView, WhyView } from "@pecore/schemas";
import type { AccountDiscovery } from "@pecore/schemas";
import type { ProjectRepository } from "@pecore/schemas";
import { HttpError } from "./api/server";
import type { CompleteProjectImportBody, ExportProjectBody, ExportProjectResult, ImportProjectBody, ImportProjectPreview, ImportProjectResult } from "@pecore/schemas";
import { AgentServices, spawnFor } from "./accounts/agents";
import type { AgentPaths, LoginInfo } from "./accounts/agents";
import { availableOptions } from "./accounts/model-availability";
import { UsageService, usageHarnessesFrom } from "./accounts/usage";
import { atlassianSite, checkTrackerBridge, hasTrackerTokens, setMcpHome, TrackerMcpAuthError, TrackerMcpUnavailableError, trackerIdentity } from "./accounts/atlassian";
import { activeJiraAccount } from "./accounts/jira";
import { LoginRunner } from "./accounts/login";
import type { TrackerBridge } from "./accounts/tracker-mcp";
import { trackerTimeoutMs } from "./accounts/tracker-mcp";
import { discoverForgeAccounts, forgeLoginUser, newForgeAccounts } from "./accounts/forges";
import { gitCredential, identityOk } from "./runners/forge-env";
import { loadProject, validateGlobal } from "./definitions/load";
import type { DefinitionError, Global } from "./definitions/load";
import { seedTemplates } from "./definitions/seed";
import { JobExecutor } from "./graph/executor";
import type { JobRow, ProjectContext } from "./graph/executor";
import { NodeTestManager } from "./node-tests/manager";
import { logEvents } from "./observability/log-events";
import { whyJob } from "./observability/why";
import type { Notification } from "./store/chats-db";
import { createJob } from "./jobs/create";
import { startWatch } from "./jobs/merge-watch";
import { resumeOrders } from "./jobs/plan";
import type { CreateJob } from "./jobs/create";
import { homePaths, initHome } from "./home/layout";
import { closeHome } from "./home/close";
import { detectHarness, ensureBuiltInAgents, findHarness, registerHarnessAccount, saveHarnessProfiles } from "./home/autosetup";
import { takeLock } from "./home/lock";
import { beginProject, cancelCreation, finishProject, isSetupJob, prepareRepo, readCreation, repoCreated, repoHost, setupJobId, writeCreation } from "./projects/create";
import { loadForgeDefaults } from "./projects/defaults";
import type { CreateOptions } from "./projects/create";
import { checkProjectFolder, removeStagedProjectFolder, restoreProjectFolder, stageProjectFolder } from "./projects/delete";
import type { StagedProjectFolder } from "./projects/delete";
import { readGitAuthor } from "./workdir/git-as";
import { ServicesRuntimeController } from "./services/runtime";
import { isFinal } from "./graph/job-machine";
import { Pools } from "./scheduler/pools";
import { ChatsDb } from "./store/chats-db";
import { Catalog } from "./store/catalog";
import { Configuration } from "./store/configuration";
import { ProjectDb } from "./store/project-db";
import { AgentChats } from "./chat/chat";
import { exportProject } from "./share/export";
import { InvalidArchive } from "./share/archive";
import { beginImport, previewImport } from "./share/import";
import { reviewProjectContents } from "./share/review";

export type EngineOptions = { home: string; templates: string; sampleProject?: string; downloads?: string; development?: boolean; agents?: AgentPaths; checkLogins?: boolean; discoverForges?: boolean; discoverTrackers?: boolean; waitForApi?: boolean; detectRuntime?: () => Promise<Settings["servicesRuntime"]>; notify?: (notification: Pick<Notification, "kind" | "title" | "body">) => void };

export class EngineStartError extends Error {
  constructor(readonly errors: DefinitionError[]) {
    super(errors.map((e) => `${e.file} ${e.path}: ${e.message}`).join("\n"));
  }
}

export class NotFoundError extends Error {}

type LoadedProject = { ctx: ProjectContext; executor: JobExecutor; deleting?: boolean };

export class Engine extends EventEmitter {
  readonly projects = new Map<string, LoadedProject>();
  readonly projectErrors = new Map<string, DefinitionError[]>();
  readonly creating = new Map<string, { step: number; error: string | null }>();
  private pools!: Pools;
  private settings!: Settings;
  private accounts!: Accounts;
  private profiles!: Profiles;
  private agentDefinitions!: AgentDefinitions;
  private tiers!: Tiers;
  agents: AgentServices | null = null;
  agentChats!: AgentChats;
  nodeTests!: NodeTestManager;
  private chats!: ChatsDb;
  configuration!: Configuration;
  catalog!: Catalog;
  private stoppingAgentChats: Promise<void> | null = null;
  private releaseLock!: () => Promise<void>;
  private stopMergeWatch: () => void = () => undefined;
  private stopNodeWaitWatch: () => void = () => undefined;
  private wakeNodeWaitWatch: () => void = () => undefined;
  private globalFilesPending: Promise<unknown> = Promise.resolve();
  private shuttingDown: boolean = false;
  private setupReady: boolean = false;
  private apiReady: boolean = false;
  private readonly options = new Map<string, Promise<AccountOptions | null>>();
  private readonly optionStates = new Map<string, { options: AccountOptions; sequence: number }>();
  private readonly failedModelReads = new Set<string>();
  private optionSequence: number = 0;
  private startupReads: Promise<void> = Promise.resolve();
  private readonly connectorChecks = new Map<string, Promise<void>>();
  private loginsChecked: Promise<void> = Promise.resolve();
  private runtimeDetection: Promise<void> = Promise.resolve();
  setupDone: Promise<void> = Promise.resolve();
  private modelSetupDone: Promise<void> = Promise.resolve();
  private readonly discovering = new Set<AccountDiscovery>();
  private readonly discoveries = new Map<AccountDiscovery, Promise<unknown>>();
  private readonly checkStates = new Map<string, AccountCheckState>();
  private readonly accountChecks = new Map<string, Promise<AccountState>>();
  private readonly usageService = new UsageService(async (account) => (await this.readUsageAccount(account)) ?? []);
  private jiraAccount: Awaited<ReturnType<typeof activeJiraAccount>> = null;
  private jiraRead: Promise<void> | null = null;
  private setupHarnesses: SetupView["harnesses"] = BuiltInHarness.options.map((connector) => ({ connector, installed: false, version: null, loggedIn: false, loginCheck: "identity" }));
  globalPause = false;
  private readonly loginRunner = new LoginRunner((p) => this.live({ type: "login.progress", ...p }));
  private readonly pausedByGlobal = new Set<string>();
  private readonly mergeReservations = new Set<string>();

  private constructor(readonly opts: EngineOptions) {
    super();
  }

  static async start(opts: EngineOptions): Promise<Engine> {
    const e = new Engine(opts);
    if (opts.notify) e.on("notify", opts.notify);
    await e.init();
    return e;
  }

  private async init(): Promise<void> {
    process.umask(0o077);
    setMcpHome(this.opts.home);
    const p = homePaths(this.opts.home);
    await initHome(this.opts.home);
    this.releaseLock = await takeLock(p.lock);
    await closeHome(this.opts.home);
    let global: Global;
    try {
      this.chats = new ChatsDb(p.chatsDb);
      this.configuration = new Configuration(this.chats.db);
      this.catalog = new Catalog(this.chats.db);
      await seedTemplates(this.catalog, this.opts.templates);
      global = this.configuration.read();
      const errors: DefinitionError[] = validateGlobal(global);
      if (errors.length) throw new EngineStartError(errors);
      if (ensureBuiltInAgents(this.configuration, false)) global = this.configuration.read();
    } catch (error) {
      this.chats?.close();
      await this.releaseLock();
      throw error;
    }
    this.applyConfiguration(global);
    if (this.opts.agents) {
      this.agents = new AgentServices(this.opts.agents, this.opts.home, () => this.accounts);
      for (const e of await this.agents.loadConnectors()) console.error(e);
    }
    this.pools = new Pools((pool) => {
      if (pool === "jobs") return Math.min(this.settings.limits.jobs, maxJobLimit(cpus().length));
      if (pool === "agents") return this.settings.limits.agents;
      return null;
    });
    this.agentChats = new AgentChats(this, this.chats, (message) => this.live(message));
    this.nodeTests = new NodeTestManager({
      home: this.opts.home,
      sampleProject: this.opts.sampleProject ?? join(this.opts.templates, "..", "test-project"),
      nodeDir: join(this.opts.templates, "nodes"),
      agents: () => this.agents,
      accountOptions: (id) => this.accountOptions(id),
      agentCard: (id) => this.catalogAgent(id),
      agentContext: (id) => this.agentContext(id),
      development: this.opts.development ?? false,
      live: (message) => this.live(message),
    });
    this.modelSetupDone = this.setupModels(BuiltInHarness.options, true).catch((error: unknown) => console.error("model setup:", error));
    const forgeSetup: Promise<void> = this.opts.discoverForges
      ? this.setupForges().catch((error: unknown) => console.error("forge setup:", error)) : Promise.resolve();
    const trackerSetup: Promise<void> = this.opts.discoverTrackers
      ? this.setupTrackers().catch((error: unknown) => console.error("tracker setup:", error)) : Promise.resolve();
    if (this.opts.discoverTrackers) void this.refreshActiveJira().catch((error: unknown) => console.error("Jira CLI read:", error));
    const toolSetup: Promise<void> = Promise.all([forgeSetup, trackerSetup]).then(() => undefined);
    this.setupDone = Promise.all([this.modelSetupDone, toolSetup]).then(() => undefined);
    if (this.opts.detectRuntime && this.settings.servicesRuntime === null) {
      this.runtimeDetection = this.detectServicesRuntime(this.opts.detectRuntime).catch((error: unknown) => console.error("services runtime detection:", error));
    }
    for (const id of (await readdir(p.projects).catch(() => [] as string[])).filter((entry) => !entry.startsWith(".")).sort()) {
      await this.openProject(id);
      if (this.projects.has(id)) await this.assignProjectManager(id).catch((e: unknown) => console.error(`project ${id} manager:`, e));
      const creation = await readCreation(this.projectDir(id));
      if (creation) this.creating.set(id, { step: creation.step, error: "the app quit during project creation" });
    }
    for (const { executor } of this.projects.values()) await executor.recoverAfterRestart();
    this.escalateOpenQuestions();
    for (const { ctx } of this.projects.values()) await resumeOrders(ctx);
    if (this.settings.servicesRuntime !== null && this.projects.size > 0) {
      const live = (jobId: string) => [...this.projects.values()].some(({ executor }) => executor.jobs().some((j) => j.id === jobId && !isFinal(j.state)));
      await new ServicesRuntimeController(this.settings.servicesRuntime).sweep((jobId) => !live(jobId)).catch((e: unknown) => console.error("services sweep:", e));
    }
    void this.setupDone.then(() => {
      this.setupReady = true;
      this.kick();
    });
    this.stopMergeWatch = startWatch(
      () => this.settings.pullRequestCheckSec * 1000,
      async () => {
        for (const { executor } of this.projects.values()) await executor.checkPullRequests();
      },
    ).stop;
    const nodeWaitWatch = startWatch(() => {
      if (this.globalPause || !this.apiAllowsJobs) return null;
      const next: number[] = [...this.projects.values()].flatMap(({ executor }) => executor.nextNodeCheck() ?? []);
      return next.length ? Math.min(2 ** 31 - 1, Math.min(...next) - Date.now()) : null;
    }, async () => {
      await Promise.all([...this.projects.values()].map(({ executor }) => executor.checkNodeWaits()));
    });
    this.stopNodeWaitWatch = nodeWaitWatch.stop;
    this.wakeNodeWaitWatch = nodeWaitWatch.wake;
    if (this.opts.checkLogins !== false) {
      const accountChecks: Promise<void> = toolSetup.then(() => this.checkToolAccounts());
      const loginChecks: Promise<void> = this.modelSetupDone.then(async () => {
        const results: PromiseSettledResult<void>[] = await Promise.allSettled([...this.connectorChecks.values()]);
        for (const result of results) if (result.status === "rejected") console.error("login check:", result.reason);
      }).catch((error: unknown) => console.error("login check:", error));
      this.loginsChecked = loginChecks;
      const modelReads: Promise<void> = loginChecks.then(() => this.readAgentModels()).catch((error: unknown) => console.error("model reads:", error));
      this.startupReads = Promise.all([modelReads, accountChecks]).then(() => undefined).catch((error: unknown) => console.error("startup reads:", error));
    }
    if (this.agents) {
      this.usageService.start(
        () => this.usageHarnesses(),
        (connector) => this.live({ type: "usage.changed", connector }),
      );
    }
  }

  projectDir(id: string): string {
    return join(homePaths(this.opts.home).projects, id);
  }

  projectFolders(exceptId?: string): string[] {
    const folders: Set<string> = new Set<string>();
    for (const [id, project] of this.projects) {
      if (id !== exceptId) for (const { folder } of project.ctx.project.repositories) if (folder !== null) folders.add(folder);
    }
    for (const id of new Set([...this.creating.keys(), ...this.projectErrors.keys()])) {
      if (id === exceptId || this.projects.has(id)) continue;
      try {
        const db = new ProjectDb(join(this.projectDir(id), "pecore.db"));
        try {
          for (const { folder } of db.definition.read()?.repositories ?? []) if (folder !== null) folders.add(folder);
        } finally {
          db.close();
        }
      } catch {
        continue;
      }
    }
    return [...folders];
  }

  global(): Global {
    return { settings: this.settings, agents: this.agentDefinitions, accounts: this.accounts, profiles: this.profiles, tiers: this.tiers };
  }

  agentCatalog(): NodeAgentCatalog {
    return { ...this.agentDefinitions, agents: this.agentDefinitions.agents.filter((agent) => agent.kind === "agent") };
  }

  private catalogAgent(id: string): NodeAgent | undefined {
    return this.agentDefinitions.agents.find((agent): agent is NodeAgent => agent.kind === "agent" && agent.id === id);
  }

  chatAgent(project?: string | null): ChatAgent | undefined {
    if (project == null) {
      const card: NodeAgent | undefined = this.catalogAgent(assistantAgentId);
      return card && { ...card, kind: "assistant" };
    }
    const pm: ProjectManagerIdentity | null | undefined = this.projects.get(project)?.ctx.project.pm;
    if (!pm?.agentId) return undefined;
    const id: string = pm.agentId;
    const identity: ProjectManagerAgent | undefined = this.agentDefinitions.agents.find((agent): agent is ProjectManagerAgent => agent.kind === "pm" && agent.id === id);
    const selected: NodeAgent | undefined = identity && this.catalogAgent(identity.cardId);
    const card: NodeAgent | undefined = selected ?? this.catalogAgent(defaultAgentId);
    if (!card) return undefined;
    return { id, kind: "pm", name: identity?.name ?? pm.name, color: identity?.color ?? pm.color, cardId: card.id,
      model: card.model, compaction: card.compaction };
  }

  agentContext(id: string): string {
    return this.chats.agentContext(id);
  }

  setAgentContext(id: string, markdown: string): void {
    this.chats.setAgentContext(id, markdown);
  }

  withConfiguration<T>(work: () => Promise<T>): Promise<T> {
    const result: Promise<T> = this.globalFilesPending.then(work);
    this.globalFilesPending = result.catch(() => undefined);
    return result;
  }

  accountDiscovery(): AccountDiscovery[] {
    return [...this.discovering];
  }

  async discoverAccounts(): Promise<void> {
    if (this.shuttingDown) return;
    await Promise.all([this.setupForges(false), this.setupTrackers(false), this.refreshActiveJira()]);
  }

  private async discoverAccount<T>(provider: AccountDiscovery, work: () => Promise<T>): Promise<T | undefined> {
    const running = this.discoveries.get(provider);
    if (running) return running.then((value) => value as T | undefined);
    const run: Promise<T | undefined> = (async () => {
      this.discovering.add(provider);
      this.live({ type: "accounts.discovery_changed" });
      try {
        return await work();
      } catch (error) {
        console.error(`Discovering ${provider} accounts:`, error);
        return undefined;
      } finally {
        this.discovering.delete(provider);
        this.live({ type: "accounts.discovery_changed" });
      }
    })();
    this.discoveries.set(provider, run);
    try {
      return await run;
    } finally {
      if (this.discoveries.get(provider) === run) this.discoveries.delete(provider);
    }
  }

  private publishHarness(harness: SetupView["harnesses"][number]): void {
    const current: SetupView["harnesses"][number] | undefined = this.setupHarnesses.find((item) => item.connector === harness.connector);
    if (current && current.installed === harness.installed && current.version === harness.version
      && current.loggedIn === harness.loggedIn && current.loginCheck === harness.loginCheck) return;
    this.setupHarnesses = this.setupHarnesses.map((item) => item.connector === harness.connector ? harness : item);
    if (!this.shuttingDown) this.live({ type: "accounts.discovery_changed" });
  }

  private async setupModels(providers: readonly BuiltInHarness[], startChecks: boolean = false): Promise<void> {
    const agents: AgentServices | null = this.agents;
    if (this.shuttingDown) return;
    const enabled = (connector: BuiltInHarness): boolean => this.accounts.accounts.some((account) => account.kind === "model" && account.connector === connector && accountEnabled(account));
    const skipped = new Set(providers.filter((provider) => this.accounts.accounts.some((account) => account.kind === "model" && account.connector === provider) && !enabled(provider)));
    const added = new Set<BuiltInHarness>();
    const findings = agents && this.opts.checkLogins !== false ? await Promise.all(providers.map(async (provider) => {
      const finding = skipped.has(provider)
        ? await detectHarness(agents, provider).then((harness) => {
          this.publishHarness(harness);
          return undefined;
        })
        : await this.discoverAccount(provider, async () => {
          const result = await findHarness(agents, provider, { providers: true }, (harness) => this.publishHarness(harness));
          this.publishHarness(result.harness);
          if (!this.shuttingDown) await this.withConfiguration(async () => {
            if (!registerHarnessAccount(this.configuration, result)) return;
            added.add(provider);
            this.accounts = withForgeHosts(this.configuration.accounts());
            this.configurationChanged("accounts");
          });
          return result;
        });
      // A harness checks as soon as its own discovery ends, not after every harness.
      if (startChecks && !this.shuttingDown && finding?.harness.installed) void this.checkConnectorLogins(provider);
      return finding;
    })) : [];
    if (this.shuttingDown) return;
    await this.withConfiguration(async () => {
      const changes = saveHarnessProfiles(this.configuration, findings.filter((result) => result !== undefined), added);
      const cardsChanged: boolean = ensureBuiltInAgents(this.configuration, true);
      if (!changes && !cardsChanged) return;
      await this.reloadGlobal();
      if (changes) {
        this.notify({ kind: "auto-setup", title: `${appName} setup`, body: changes.message });
        for (const kind of changes.changed) this.configurationChanged(kind);
      }
      if (cardsChanged) this.configurationChanged("agents");
    });
  }

  private async setupForges(notify: boolean = true): Promise<void> {
    const counts: (number | undefined)[] = await Promise.all(ForgeDiscovery.options.map((forge) => this.discoverAccount(forge, async () => {
      const logins = await discoverForgeAccounts(forge);
      if (!logins.length || this.shuttingDown) return 0;
      return this.withConfiguration(async () => {
        const accounts: Accounts = this.configuration.accounts();
        const added: ForgeAccount[] = await newForgeAccounts(accounts, logins);
        if (!added.length) return 0;
        this.configuration.write({ accounts: { accounts: [...accounts.accounts, ...added] } });
        this.accounts = withForgeHosts(this.configuration.accounts());
        this.configurationChanged("accounts");
        for (const account of added) void this.recheckAccount(account.id).catch((error: unknown) => console.error(`account ${account.id}:`, error));
        return added.length;
      });
    })));
    const added: number = counts.reduce<number>((sum, count) => sum + (count ?? 0), 0);
    if (notify && added) this.notify({ kind: "auto-setup", title: `${appName} setup`, body: `Added ${added} Git hosting ${added === 1 ? "account" : "accounts"}.` });
  }

  private async setupTrackers(notify: boolean = true): Promise<void> {
    const counts: (number | undefined)[] = await Promise.all(TrackerDiscovery.options.map((tracker) => this.discoverAccount(tracker, async () => {
      const server: TrackerBridge = tracker === "jira" ? "atlassian" : "linear";
      const existing = this.accounts.accounts.find((account): account is ServiceAccount => account.kind === "service" && account.tool === server);
      if (this.shuttingDown) return 0;
      if (!await hasTrackerTokens(server)) return 0;
      if (existing && !accountEnabled(existing)) return 0;
      if (existing) {
        await this.recheckAccount(existing.id);
        return 0;
      }
      try {
        const id: string = this.trackerAccountId(server);
        const options = { timeoutMs: trackerTimeoutMs };
        const site: string | null = server === "atlassian" ? await atlassianSite(id, options) : null;
        if (server === "atlassian" && !site) return 0;
        await checkTrackerBridge(id, server, options);
        const user: string | null = await trackerIdentity(id, server, options).catch(() => null);
        await this.saveService(id, server, site, user);
        this.setAccountState(id, "logged_in");
        return 1;
      } catch (error) {
        if (error instanceof TrackerMcpAuthError || error instanceof TrackerMcpUnavailableError) return 0;
        throw error;
      }
    })));
    const added: number = counts.reduce<number>((sum, count) => sum + (count ?? 0), 0);
    if (notify && added) this.notify({ kind: "auto-setup", title: `${appName} setup`, body: `Added ${added} tracker ${added === 1 ? "account" : "accounts"}.` });
  }

  private refreshActiveJira(): Promise<void> {
    if (this.jiraRead) return this.jiraRead;
    const read: Promise<void> = activeJiraAccount().then((account) => {
      this.jiraAccount = account;
    }).finally(() => {
      if (this.jiraRead === read) this.jiraRead = null;
    });
    this.jiraRead = read;
    return read;
  }

  activeJira(): Awaited<ReturnType<typeof activeJiraAccount>> {
    return this.jiraAccount;
  }

  private async detectServicesRuntime(detect: () => Promise<Settings["servicesRuntime"]>): Promise<void> {
    const runtime = await detect();
    if (!runtime || this.shuttingDown) return;
    const files = globalFileHandlers(this);
    const file = await files.getSettings();
    if (file.value.servicesRuntime !== null) return;
    await files.putSettings({ params: undefined, query: undefined, body: { value: { ...file.value, servicesRuntime: runtime }, baseSha256: file.sha256 } });
    this.notify({ kind: "auto-setup", title: `${appName} setup`, body: `Found ${runtime} for project services.` });
  }

  async setupView(): Promise<SetupView> {
    const logins: LoginView[] = await this.loginViews().catch(() => []);
    const enabled: Set<string> = new Set(this.accounts.accounts.filter(accountEnabled).map(({ id }) => id));
    const working: LoginView[] = logins.filter((login) => {
      if (!enabled.has(login.account) || login.status.state !== "ready") return false;
      const harness: SetupView["harnesses"][number] | undefined = this.setupHarnesses.find((item) => item.connector === login.connector);
      if (!harness || login.loginCheck === "models") return true;
      const range: string | undefined = this.agents?.connector(login.connector)?.harness.versionRange;
      return harness.version !== null && range !== undefined && satisfies(harness.version, range);
    });
    const accountStatuses: Record<string, HarnessStatus> = Object.fromEntries(logins.map((login) => [login.account, login.status]));
    return { harnesses: this.setupHarnesses, workingAccounts: [...new Set(working.map((login) => login.account))].sort(), accountStatuses };
  }

  private async usageHarnesses(): Promise<UsageHarness[]> {
    await Promise.all([this.modelSetupDone, this.loginsChecked]);
    const logins: LoginInfo[] = this.agents ? await this.agents.logins() : [];
    return usageHarnessesFrom({
      builtIn: BuiltInHarness.options,
      installed: new Map(this.setupHarnesses.map((harness) => [harness.connector, harness])),
      accounts: this.accounts.accounts,
      logins: new Map(logins.map((login) => [login.account, {
        state: login.state.state,
        providers: "providers" in login.state ? login.state.providers ?? [] : [],
      }])),
      connector: (name) => this.agents?.connector(name),
    });
  }

  async usageView(): Promise<UsageView> {
    return this.usageService.view(await this.usageHarnesses());
  }

  async refreshUsage(): Promise<UsageView> {
    const harnesses: UsageHarness[] = await this.usageHarnesses();
    for (const harness of harnesses) {
      const run: Promise<void> | null = this.usageService.refreshHarness(
        harness,
        (connector) => this.live({ type: "usage.changed", connector }),
      );
      if (run) void run;
    }
    return this.usageService.view(harnesses);
  }

  private async readUsageAccount(account: UsageAccount): Promise<Awaited<ReturnType<typeof readQuota>>> {
    if (!this.agents) return null;
    const login: LoginInfo | undefined = (await this.agents.logins()).find((entry) => entry.account === account.id);
    // A connected account always has a login here; a miss is a failed read, not an unreported quota.
    if (!login) throw new Error(`no login for account ${account.id}`);
    const cwd: string = await this.agents.ensureProbeDir(login);
    const connector = await this.agents.resolve(login.connector);
    return readQuota({ connector, login, spawn: this.agents.acpSpawn(login), cwd });
  }

  async startAgentChats(url: string, token: string): Promise<void> {
    await this.agentChats.start(url, token);
    this.apiReady = true;
    this.wakeNodeWaitWatch();
    this.kick();
  }

  stopAgentChats(): Promise<void> {
    this.stoppingAgentChats ??= this.agentChats.close();
    return this.stoppingAgentChats;
  }

  async reloadProject(id: string): Promise<DefinitionError[]> {
    const p = this.projects.get(id);
    if (!p) return [];
    const project = p.ctx.db.definition.read();
    const loaded = await loadProject(p.ctx.dir, p.ctx.templates, project, { global: this.catalog, project: p.ctx.db.catalog });
    if (loaded.project) {
      p.ctx.project = loaded.project;
      p.ctx.defs = loaded;
    }
    if (loaded.errors.length) this.projectErrors.set(id, loaded.errors);
    else this.projectErrors.delete(id);
    this.escalateOpenQuestions(id);
    this.live({ type: "project.updated", projectId: id });
    return loaded.errors;
  }

  async reloadGlobal(): Promise<DefinitionError[]> {
    const value: Global = this.configuration.read();
    const errors: DefinitionError[] = validateGlobal(value);
    if (errors.length) return errors;
    const previous: Accounts = this.accounts;
    this.applyConfiguration(value);
    const enabled = value.accounts.accounts.flatMap((account) => {
      const prior = previous.accounts.find((entry) => entry.id === account.id && entry.kind === "model");
      return account.kind === "model" && accountEnabled(account) && prior && prior.kind === "model" && !accountEnabled(prior) ? [account.connector] : [];
    });
    const connectors: BuiltInHarness[] = [...new Set(enabled)].flatMap((connector) => {
      const harness = BuiltInHarness.safeParse(connector);
      return harness.success ? [harness.data] : [];
    });
    if (connectors.length) void this.setupModels(connectors).catch((error: unknown) => console.error("model setup:", error));
    const due: Account[] = value.accounts.accounts.filter((account) => {
      if (!accountEnabled(account)) return false;
      const prior = previous.accounts.find((entry) => entry.id === account.id);
      return !!prior && !accountEnabled(prior);
    });
    const added: ForgeAccount[] = value.accounts.accounts.filter((account): account is ForgeAccount =>
      account.kind === "forge" && accountEnabled(account) && !previous.accounts.some((entry) => entry.id === account.id));
    for (const account of [...due, ...added]) void this.recheckAccount(account.id).then(() => {
      if (account.kind === "model") this.configurationChanged("accounts");
    }).catch((error: unknown) => console.error(`account ${account.id}:`, error));
    for (const { ctx } of this.projects.values()) ctx.settings = this.settings;
    this.kick();
    return [];
  }

  private applyConfiguration(value: Global): void {
    this.settings = value.settings;
    this.agentDefinitions = value.agents;
    this.accounts = withForgeHosts(value.accounts);
    this.profiles = value.profiles;
    this.tiers = value.tiers;
    for (const id of this.checkStates.keys()) if (!value.accounts.accounts.some((account) => account.id === id)) this.checkStates.delete(id);
    const available = new Set(value.accounts.accounts.filter((account) => account.kind === "model" && accountEnabled(account)).map((account) => account.id));
    for (const id of [...this.optionStates.keys()]) if (!available.has(id)) this.optionStates.delete(id);
    for (const id of [...this.failedModelReads]) if (!available.has(id)) this.failedModelReads.delete(id);
    for (const key of [...this.options.keys()]) if (!available.has(key.split("\n")[0]!)) this.options.delete(key);
  }

  private harnessStatus(l: LoginInfo): HarnessStatus {
    const state = l.state;
    if (state.state === "logged_out") return { state: "not_ready", reason: "logged_out" };
    const options: AccountOptions | undefined = this.optionStates.get(l.account)?.options;
    if (options) return options.models.length ? { state: "ready" } : { state: "no_models" };
    if (state.state === "unchecked") return { state: "not_ready", reason: "unchecked" };
    if (state.state === "unknown") return { state: "not_ready", reason: state.failure ?? "unknown" };
    if (this.failedModelReads.has(l.account)) return { state: "not_ready", reason: "error" };
    return { state: "not_ready", reason: "unchecked" };
  }

  private loginView(l: LoginInfo): LoginView {
    const s = l.state;
    return {
      id: l.id,
      account: l.account,
      connector: l.connector,
      defaultDir: l.defaultDir,
      loginCheck: this.agents?.connector(l.connector)?.loginCheck.kind ?? "identity",
      state: s.state,
      status: this.harnessStatus(l),
      email: s.state === "logged_in" && s.email ? s.email : null,
      plan: s.state === "logged_in" ? (s.plan ?? null) : null,
      ...("providers" in s ? { providers: s.providers ?? [] } : {}),
      running: this.loginRunner.isActive(l.id),
    };
  }

  private async loginInfo(id: string): Promise<LoginInfo> {
    const l = (await this.agents?.logins())?.find((x) => x.id === id);
    if (!l) throw new NotFoundError(`login ${id} not found`);
    return l;
  }

  private loginEnabled(login: LoginInfo): boolean {
    const account = this.accounts.accounts.find((entry) => entry.id === login.account);
    return !account || accountEnabled(account);
  }

  async loginViews(): Promise<LoginView[]> {
    return ((await this.agents?.logins()) ?? []).map((l) => this.loginView(l));
  }

  private async releaseAuth(account: string): Promise<void> {
    for (const { executor } of this.projects.values()) await executor.releaseAuth(account);
  }

  private async checkLoginInfo(l: LoginInfo): Promise<LoginState> {
    const state = await this.agents!.check(l, { providers: true });
    if (state.state !== "logged_out") await this.releaseAuth(l.account);
    return state;
  }

  private async checkLoginAndOptions(l: LoginInfo): Promise<LoginState> {
    const state = await this.checkLoginInfo(l);
    if (state.state !== "logged_out" && this.loginEnabled(l)) await this.accountOptions(l.account, null, true).catch(() => null);
    return state;
  }

  private checkConnectorLogins(connector: string): Promise<void> {
    const running: Promise<void> | undefined = this.connectorChecks.get(connector);
    if (running) return running;
    const check: Promise<void> = this.runConnectorLogins(connector);
    this.connectorChecks.set(connector, check);
    const done = (): void => { if (this.connectorChecks.get(connector) === check) this.connectorChecks.delete(connector); };
    void check.then(done, done);
    return check;
  }

  private async runConnectorLogins(connector: string): Promise<void> {
    try {
      if (!this.agents || this.shuttingDown) return;
      const logins: LoginInfo[] = (await this.agents.logins()).filter((login) => login.connector === connector && this.loginEnabled(login));
      const results: PromiseSettledResult<LoginState>[] = await Promise.allSettled(logins.map(async (login) => {
        try {
          return await this.checkLoginAndOptions(login);
        } finally {
          // A row moves to its own result while the other checks keep running.
          if (!this.shuttingDown) this.configurationChanged("accounts");
        }
      }));
      for (const result of results) if (result.status === "rejected") console.error(`login check ${connector}:`, result.reason);
    } catch (error) {
      console.error(`login check ${connector}:`, error);
    }
  }

  private async readAgentModels(): Promise<void> {
    if (this.shuttingDown || !this.agents) return;
    const reads: Promise<unknown>[] = [];
    const chats: (ChatAgent | undefined)[] = [this.chatAgent(), ...Array.from(this.projects.keys(), (id) => this.chatAgent(id))];
    for (const { model } of [...this.agentCatalog().agents, ...chats.filter((agent) => agent !== undefined)]) {
      if (model) reads.push(this.accountOptions(model.account, model.model));
    }
    const results: PromiseSettledResult<unknown>[] = await Promise.allSettled(reads);
    for (const result of results) if (result.status === "rejected") console.error("model read:", result.reason);
  }

  async startHarnessLogin(connector: string, provider?: string, loginId?: string): Promise<string> {
    if (!this.agents) throw new NotFoundError(`connector ${connector} not found`);
    const logins: LoginInfo[] = (await this.agents.logins()).filter((login) => login.connector === connector);
    const existing: LoginInfo | undefined = loginId
      ? logins.find((login) => login.id === loginId)
      : logins.find((login) => this.loginEnabled(login));
    if (loginId && !existing) throw new NotFoundError(`login ${loginId} not found for connector ${connector}`);
    if (!existing && logins.length > 0) throw new HttpError("conflict", "Enable the account before logging in.");
    if (existing && !this.loginEnabled(existing)) throw new HttpError("conflict", "Enable the account before logging in.");
    if (!existing && !this.setupHarnesses.some((harness) => harness.connector === connector && harness.installed)) {
      throw new NotFoundError(`${connector} is not installed`);
    }
    const login: LoginInfo = existing ?? await this.agents.setupLogin(connector);
    await this.loginRunner.harness(this.agents, login, () => this.finishHarnessLogin(login), provider);
    return login.id;
  }

  async loginProviders(connector: string, loginId?: string): Promise<string[]> {
    if (!this.agents) throw new NotFoundError(`connector ${connector} not found`);
    const selected: LoginInfo | undefined = loginId
      ? (await this.agents.logins()).find((login) => login.id === loginId && login.connector === connector)
      : undefined;
    if (loginId && !selected) throw new NotFoundError(`login ${loginId} not found for connector ${connector}`);
    return this.loginRunner.providers(this.agents, selected ?? await this.agents.setupLogin(connector));
  }

  private async finishHarnessLogin(login: LoginInfo): Promise<string> {
    let state: LoginState;
    try {
      state = await this.checkLoginInfo(login);
    } finally {
      await this.modelSetupDone;
      const provider = BuiltInHarness.safeParse(login.connector);
      if (provider.success) await this.setupModels([provider.data]);
    }
    if (state.state !== "logged_out" && this.loginEnabled(login)) await this.accountOptions(login.account, null, true).catch(() => null);
    return this.loginView({ ...login, state }).state;
  }

  sendLoginCode(id: string, code: string): void {
    this.loginRunner.sendCode(id, code);
  }

  async stopLogin(id: string): Promise<void> {
    await this.loginRunner.stop(id);
  }

  async recheckLogin(id: string): Promise<LoginView> {
    const l = await this.loginInfo(id);
    const account = this.accounts.accounts.find((entry) => entry.id === l.account);
    if (account && !accountEnabled(account)) return this.loginView(l);
    const state = await this.checkLoginAndOptions(l);
    const provider = BuiltInHarness.safeParse(l.connector);
    if (provider.success) this.setupHarnesses = this.setupHarnesses.map((harness) => harness.connector === l.connector ? { ...harness, loggedIn: state.state === "logged_in" } : harness);
    this.configurationChanged("accounts");
    return this.loginView(await this.loginInfo(id));
  }

  private account(id: string): Account {
    const a = this.accounts.accounts.find((x) => x.id === id);
    if (!a) throw new NotFoundError(`account ${id} not found`);
    return a;
  }

  accountStates(): AccountCheckStates {
    return Object.fromEntries(this.checkStates);
  }

  async forgeView(repository: ProjectRepository): Promise<ProjectForgeView | null> {
    const repo: ProjectRepository["remote"] = repository.remote;
    if (!repo) return null;
    const host: string | null = repoHost(repo.url)?.toLowerCase() ?? null;
    if (!host) return null;
    const accounts: ForgeAccount[] = this.accounts.accounts.filter((account): account is ForgeAccount =>
      account.kind === "forge" && account.host.toLowerCase() === host);
    const account: ForgeAccount | undefined = accounts.find(({ id }) => id === repo.account) ?? accounts.find(accountEnabled) ?? accounts[0];
    const forge: ForgeKind = account?.forge ?? forgeForHost(host);
    const tool: ForgeAccount["tool"] = account?.tool ?? forgeServices[forge].tool;
    const state: ProjectForgeView["state"] = account ? (this.checkStates.get(account.id) ?? "not_checked") : "not_checked";
    const enabled: boolean = account ? accountEnabled(account) : true;
    const discovery: AccountDiscovery | null = forge === "github" || forge === "gitlab" || forge === "codecommit" ? forge : null;
    const discovering: boolean = account === undefined && discovery !== null && this.discovering.has(discovery);
    const defaults = await loadForgeDefaults(this.opts.templates, forge).catch(() => null);
    return {
      host,
      forge,
      tool,
      account: account?.id ?? null,
      state,
      enabled,
      login: enabled && !discovering && (tool === "gh" || tool === "glab")
        && (account === undefined ? forge !== "git" : state === "logged_out" || state === "unknown"),
      capabilities: defaults?.capabilities ?? { draft: false, review: false, ci: false, retarget: false },
    };
  }

  private setAccountState(id: string, state: AccountCheckState): void {
    if (this.checkStates.get(id) === state) return;
    this.checkStates.set(id, state);
    this.live({ type: "accounts.states_changed" });
  }

  private async checkToolAccounts(): Promise<void> {
    const accounts: Account[] = this.accounts.accounts.filter((account) => account.kind !== "model" && accountEnabled(account) && !this.checkStates.has(account.id));
    const results: PromiseSettledResult<AccountState>[] = await Promise.allSettled(accounts.map(({ id }) => this.recheckAccount(id)));
    for (const result of results) if (result.status === "rejected") console.error("account check:", result.reason);
  }

  async recheckAccount(id: string): Promise<AccountState> {
    const a = this.account(id);
    if (!accountEnabled(a)) return "unknown";
    const running: Promise<AccountState> | undefined = this.accountChecks.get(id);
    if (running) return running;
    const check: Promise<AccountState> = (async () => {
      if (a.kind === "model" && this.agents && await this.agents.markState(id, "unchecked")) this.configurationChanged("accounts");
      try {
        const state: AccountState = await this.checkAccount(a);
        this.setAccountState(id, state);
        return state;
      } catch (error) {
        this.setAccountState(id, "unknown");
        if (a.kind === "model" && this.agents && await this.agents.markState(id, "unknown")) this.configurationChanged("accounts");
        throw error;
      }
    })();
    this.accountChecks.set(id, check);
    try {
      return await check;
    } finally {
      if (this.accountChecks.get(id) === check) this.accountChecks.delete(id);
    }
  }

  private async checkAccount(a: Account): Promise<AccountState> {
    if (a.kind === "forge") {
      const ok = await identityOk(a);
      if (ok) await this.releaseAuth(a.id);
      return ok ? "logged_in" : "logged_out";
    }
    if (a.kind === "service") {
      if ((a.tool !== "atlassian" && a.tool !== "linear") || this.loginRunner.isActive(`tool:${a.id}`)) return "unknown";
      try {
        const options = { timeoutMs: trackerTimeoutMs };
        const site: string | null = a.tool === "atlassian" ? await atlassianSite(a.id, options) : null;
        if (a.tool === "atlassian" && !site) return "logged_out";
        if (a.tool !== "atlassian") await checkTrackerBridge(a.id, a.tool, options);
        const user: string | null = await trackerIdentity(a.id, a.tool, options).catch(() => null);
        await this.saveService(a.id, a.tool, site, user);
        await this.releaseAuth(a.id);
        return "logged_in";
      } catch (error) {
        if (error instanceof TrackerMcpAuthError) return "logged_out";
        if (error instanceof TrackerMcpUnavailableError) return "unknown";
        throw error;
      }
    }
    const states = [];
    for (const l of ((await this.agents?.logins()) ?? []).filter((x) => x.account === a.id)) states.push((await this.checkLoginInfo(l)).state);
    if (states.length > 0 && !states.includes("logged_out")) await this.accountOptions(a.id, null, true).catch(() => null);
    return states.includes("logged_out") ? "logged_out" : states.length > 0 && states.every((s) => s === "logged_in") ? "logged_in" : "unknown";
  }

  private async saveService(id: string, server: TrackerBridge, site: string | null, user: string | null): Promise<void> {
    await this.withConfiguration(async () => {
      const accounts: Accounts = this.configuration.accounts();
      const current = accounts.accounts.find((entry) => entry.id === id);
      const nextSite: string | undefined = site ?? (current?.kind === "service" ? current.site : undefined);
      const nextUser: string = user ?? (current?.kind === "service" ? current.user : server === "atlassian" ? "Atlassian account" : "Linear account");
      if (current?.kind === "service" && current.site === nextSite && current.user === nextUser) return;
      const account: ServiceAccount = {
        id,
        kind: "service",
        service: server === "atlassian" ? "Atlassian" : "Linear",
        tool: server,
        user: nextUser,
        ...(nextSite ? { site: nextSite } : {}),
        ...(current?.enabled !== undefined ? { enabled: current.enabled } : {}),
      };
      const next: Account[] = current
        ? accounts.accounts.map((entry) => entry.id === id ? account : entry)
        : [...accounts.accounts, account];
      this.configuration.write({ accounts: { accounts: next } });
      this.accounts = withForgeHosts(this.configuration.accounts());
      this.configurationChanged("accounts");
    });
    await this.reloadGlobal();
  }

  private trackerAccountId(server: TrackerBridge): string {
    const existing = this.accounts.accounts.find((account): account is ServiceAccount => account.kind === "service" && account.tool === server);
    if (existing) return existing.id;
    let id: string = server;
    const taken = new Set(this.accounts.accounts.map((account) => account.id));
    for (let suffix = 2; taken.has(id); suffix++) id = `${server}-${suffix}`;
    return id;
  }

  private async finishTrackerLogin(id: string, server: TrackerBridge): Promise<void> {
    try {
      const site: string | null = server === "atlassian" ? await atlassianSite(id) : null;
      if (server === "atlassian" && !site) throw new Error("The Atlassian account cannot access a Jira site.");
      const user: string | null = await trackerIdentity(id, server).catch(() => null);
      await this.saveService(id, server, site, user);
      this.setAccountState(id, "logged_in");
    } catch (error) {
      if (this.accounts.accounts.some((account) => account.id === id)) {
        this.setAccountState(id, error instanceof TrackerMcpUnavailableError ? "unknown" : "logged_out");
      }
      throw error;
    }
    await this.releaseAuth(id);
  }

  async startTrackerLogin(server: TrackerBridge): Promise<string> {
    const current = this.accounts.accounts.find((account): account is ServiceAccount => account.kind === "service" && account.tool === server);
    if (current && !accountEnabled(current)) throw new HttpError("conflict", "Enable the account before logging in.");
    const id: string = current?.id ?? this.trackerAccountId(server);
    const loginId: string = `tool:${id}`;
    await this.loginRunner.trackerBridge(loginId, id, server, async () => {
      await this.finishTrackerLogin(id, server);
    });
    return loginId;
  }

  async startAccountLogin(id: string): Promise<string> {
    const a = this.account(id);
    if (!accountEnabled(a)) throw new HttpError("conflict", "Enable the account before logging in.");
    if (a.kind === "service" && (a.tool === "atlassian" || a.tool === "linear")) {
      const loginId: string = `tool:${id}`;
      const server: TrackerBridge = a.tool;
      await this.loginRunner.trackerBridge(loginId, id, server, async () => {
        await this.finishTrackerLogin(id, server);
      });
      return loginId;
    }
    if (a.kind !== "forge") throw new Error(`account ${id} has no tool login in ${appName}; log in with ${a.kind === "service" ? a.tool : "the harness"} and recheck`);
    if (a.forge === "bitbucket") throw new HttpError("bad_request", `${a.host} uses your Git credentials. No login is needed.`);
    return this.startToolLogin(a);
  }

  private async startToolLogin(a: ForgeAccount, after?: () => Promise<void>): Promise<string> {
    const loginId = `tool:${a.id}`;
    await this.loginRunner.tool(loginId, a, async () => {
      if (!a.user) {
        const user: string | undefined = await forgeLoginUser(a);
        if (user) await this.withConfiguration(async () => {
          const account: Account | undefined = this.accounts.accounts.find((entry) => entry.id === a.id);
          if (account?.kind !== "forge" || account.user || account.tool !== a.tool || account.host !== a.host) return;
          this.configuration.write({ accounts: { accounts: this.accounts.accounts.map((entry) => entry.id === a.id ? { ...account, user } : entry) } });
          await this.reloadGlobal();
          this.configurationChanged("accounts");
        });
      }
      const state = await this.recheckAccount(a.id);
      await after?.();
      return state;
    });
    return loginId;
  }

  async startForgeLogin(host: string): Promise<{ loginId: string; account: string }> {
    const normalized: string = (repoHost(host) ?? forgeHost(host)).toLowerCase();
    if (!normalized) throw new HttpError("bad_request", "Enter the host to log in to.");
    if (forgeForHost(normalized) === "bitbucket") throw new HttpError("bad_request", `${normalized} uses your Git credentials. No login is needed.`);
    const accounts: ForgeAccount[] = this.accounts.accounts.filter((account): account is ForgeAccount =>
      account.kind === "forge" && account.host.toLowerCase() === normalized);
    let target: ForgeAccount | undefined = accounts.find(accountEnabled) ?? accounts[0];
    if (target && !accountEnabled(target)) throw new HttpError("conflict", "Enable the account before logging in.");
    if (!target) {
      const forge: ForgeKind = forgeForHost(normalized);
      if (forge === "git") throw new HttpError("bad_request", `${normalized} uses your Git credentials. No login is needed.`);
      if (forge === "codecommit") throw new HttpError("bad_request", `Set up an AWS CLI profile for ${normalized}, then check Git hosting.`);
      target = await this.withConfiguration(() => this.createForgeAccount(normalized, forge));
    }
    const account: ForgeAccount = target;
    const loginId: string = await this.startToolLogin(account, async () => {
      await this.bindProjects(account);
      this.configurationChanged("accounts");
    });
    return { loginId, account: account.id };
  }

  async ensureForgeAccount(host: string): Promise<{ account: string }> {
    const normalized: string = (repoHost(host) ?? forgeHost(host)).toLowerCase();
    if (!normalized) throw new HttpError("bad_request", "Enter the host.");
    const matches: ForgeAccount[] = this.accounts.accounts.filter((account): account is ForgeAccount =>
      account.kind === "forge" && account.host.toLowerCase() === normalized);
    const existing: ForgeAccount | undefined = matches.find(accountEnabled) ?? matches[0];
    if (existing) {
      if (!accountEnabled(existing)) throw new HttpError("conflict", "Enable the account before using it.");
      return { account: existing.id };
    }
    const forge: ForgeKind = forgeForHost(normalized);
    if (forge !== "git" && forge !== "bitbucket") throw new HttpError("conflict", `Log in to ${normalized} before adding this project.`);
    const account: ForgeAccount = await this.withConfiguration(() => this.createForgeAccount(normalized, forge));
    await this.bindProjects(account);
    return { account: account.id };
  }

  private async createForgeAccount(host: string, forge: ForgeKind): Promise<ForgeAccount> {
    const accounts: Accounts = this.configuration.accounts();
    const tool: ForgeAccount["tool"] = forgeServices[forge].tool;
    const id: string = nextForgeAccountId(tool, host, new Set(accounts.accounts.map((account) => account.id)));
    const git = await readGitAuthor();
    const author: CommitAuthor = CommitAuthor.safeParse(git).data ?? { name: git.name, email: "" };
    const user: string = forge === "bitbucket" ? (await gitCredential(host))?.username ?? "" : "";
    const account: ForgeAccount = { id, kind: "forge", forge, host, tool, user, author };
    this.configuration.write({ accounts: { accounts: [...accounts.accounts, account] } });
    this.accounts = withForgeHosts(this.configuration.accounts());
    this.configurationChanged("accounts");
    return account;
  }

  private repositoryAccount(repository: ProjectRepository): ForgeAccount | undefined {
    const repo: ProjectRepository["remote"] = repository.remote;
    if (!repo) return undefined;
    const host: string | undefined = repoHost(repo.url)?.toLowerCase();
    if (!host) return undefined;
    const accounts: ForgeAccount[] = this.accounts.accounts.filter((account): account is ForgeAccount =>
      account.kind === "forge" && account.host.toLowerCase() === host);
    return accounts.find(({ id }) => id === repo.account) ?? accounts.find(accountEnabled) ?? accounts[0];
  }

  private async prepareProjectAccount(project: Project, db: ProjectDb): Promise<Project> {
    const repositories: ProjectRepository[] = [];
    for (const repository of project.repositories) {
      const remote: ProjectRepository["remote"] = repository.remote;
      const host: string | undefined = remote ? repoHost(remote.url)?.toLowerCase() : undefined;
      let account: ForgeAccount | undefined = this.repositoryAccount(repository);
      const forge: ForgeKind | null = host ? forgeForHost(host) : null;
      if (!account && host && (forge === "git" || forge === "bitbucket")) account = await this.createForgeAccount(host, forge);
      repositories.push(remote && account && remote.account !== account.id ? { ...repository, remote: { ...remote, account: account.id } } : repository);
    }
    if (repositories.every((repository, index) => repository === project.repositories[index])) return project;
    const next: Project = { ...project, repositories };
    db.definition.write(next);
    return next;
  }

  private async bindProjects(account: ForgeAccount): Promise<void> {
    const host: string = account.host.toLowerCase();
    for (const { ctx } of [...this.projects.values()]) {
      const repositories: ProjectRepository[] = ctx.project.repositories.map((repository) => {
        const remote: ProjectRepository["remote"] = repository.remote;
        if (!remote || repoHost(remote.url)?.toLowerCase() !== host) return repository;
        const current: Account | undefined = this.accounts.accounts.find((entry) => entry.id === remote.account);
        if (current?.kind === "forge" && current.host.toLowerCase() === host) return repository;
        return { ...repository, remote: { ...remote, account: account.id } };
      });
      if (repositories.every((repository, index) => repository === ctx.project.repositories[index])) continue;
      ctx.db.definition.write({ ...ctx.project, repositories });
      await this.reloadProject(ctx.id);
    }
  }

  async accountOptions(id: string, model: string | null = null, refresh: boolean = false): Promise<AccountOptions | null> {
    if (!accountEnabled(this.account(id))) return null;
    if (refresh) {
      for (const key of [...this.options.keys()]) if (key === id || key.startsWith(id + "\n")) this.options.delete(key);
    }
    const account: AccountOptions | null = await this.readOptions(id);
    if (!account || model === null) return account;
    return this.keptOptions(id + "\n" + model, async () => {
      const efforts: string[] | null = await this.readModelEfforts(id, model, account.models);
      return efforts && { ...account, efforts };
    });
  }

  async cachedAccountOptions(id: string): Promise<AccountOptions | null> {
    const account = this.account(id);
    if (!account || !accountEnabled(account)) return null;
    return this.optionStates.get(id)?.options ?? this.options.get(id)?.catch(() => null) ?? null;
  }

  async chatAccountOptions(id: string): Promise<{ options: AccountOptions | null; complete: boolean }> {
    const account = this.account(id);
    if (!account || !accountEnabled(account)) return { options: null, complete: false };
    let options: AccountOptions | null = await this.cachedAccountOptions(id);
    if (!options && this.opts.checkLogins !== false) {
      await this.accountOptions(id).catch(() => null);
      options = this.optionStates.get(id)?.options ?? null;
    }
    return { options, complete: this.optionStates.has(id) };
  }

  private async readOptions(id: string): Promise<AccountOptions | null> {
    const reading = this.options.get(id);
    if (reading) return reading;
    const sequence: number = ++this.optionSequence;
    let verified: boolean = false;
    const next: Promise<AccountOptions | null> = this.readAccountOptions(id).then((options) => {
      verified = options !== null;
      const account = this.account(id);
      if (options && account && accountEnabled(account)) {
        const current = this.optionStates.get(id);
        // A read may finish after a newer one; only a newer verified result replaces the state.
        if (!current || sequence > current.sequence) this.optionStates.set(id, { options, sequence });
      }
      this.setModelReadFailure(id, options === null);
      return this.optionStates.get(id)?.options ?? null;
    }).catch(() => {
      this.setModelReadFailure(id, true);
      return this.optionStates.get(id)?.options ?? null;
    });
    this.options.set(id, next);
    const forget = (): void => { if (!verified && this.options.get(id) === next) this.options.delete(id); };
    next.then(forget, forget);
    return next;
  }

  private setModelReadFailure(id: string, failed: boolean): void {
    const was: boolean = this.failedModelReads.has(id);
    if (failed) this.failedModelReads.add(id);
    else this.failedModelReads.delete(id);
    // A successful retry changes the row from Retry to Ready; tell the UI.
    if (was !== failed && !this.shuttingDown) this.configurationChanged("accounts");
  }

  private keptOptions(key: string, read: () => Promise<AccountOptions | null>): Promise<AccountOptions | null> {
    const kept: Promise<AccountOptions | null> | undefined = this.options.get(key);
    if (kept) return kept;
    const reading: Promise<AccountOptions | null> = read();
    this.options.set(key, reading);
    const forget = (): void => { if (this.options.get(key) === reading) this.options.delete(key); };
    reading.then((options) => { if (!options) forget(); }, forget);
    return reading;
  }

  private async readAccountOptions(id: string): Promise<AccountOptions | null> {
    for (const l of ((await this.agents?.logins()) ?? []).filter((x) => x.account === id)) {
      const connector = await this.agents!.resolve(l.connector);
      await this.agents!.ensureProbeDir(l);
      const options = await this.agents!.options(l, { allowUnknownIdentity: true }).catch(() => null);
      if (options) {
        const available = await availableOptions({ connector, login: l, spawn: spawnFor(), options }).catch(() => null);
        if (available) return { models: available.models, efforts: available.efforts, ...(available.names ? { names: available.names } : {}) };
      }
    }
    return null;
  }

  private async readModelEfforts(id: string, model: string, models: string[]): Promise<string[] | null> {
    if (!models.includes(model)) return null;
    for (const l of ((await this.agents?.logins()) ?? []).filter((x) => x.account === id)) {
      await this.agents!.ensureProbeDir(l);
      const options = await this.agents!.options(l, { model, models, allowUnknownIdentity: true }).catch(() => null);
      if (options) return options.efforts;
    }
    return null;
  }

  definitionChanged(path: string, sha256: string | null): void {
    this.live({ type: "definition.changed", path, sha256 });
  }

  configurationChanged(kind: keyof Global): void {
    this.live({ type: "configuration.changed", kind });
  }

  private async openProject(id: string): Promise<void> {
    const dir = this.projectDir(id);
    const templates: string = this.opts.templates;
    const path: string = join(dir, "pecore.db");
    if (!(await lstat(path).catch(() => null))?.isFile()) {
      this.projectErrors.set(id, [{ file: path, path: "", message: "project database not found" }]);
      return;
    }
    const db: ProjectDb = new ProjectDb(path);
    const stored = db.definition.read();
    const project: Project | null = stored ? await this.prepareProjectAccount(stored, db) : null;
    const loaded: Awaited<ReturnType<typeof loadProject>> = await loadProject(dir, templates, project, { global: this.catalog, project: db.catalog });
    if (!loaded.project) {
      db.close();
      this.projectErrors.set(id, loaded.errors);
      return;
    }
    if (loaded.errors.length) this.projectErrors.set(id, loaded.errors);
    const ctx: ProjectContext = {
      id,
      dir,
      templates,
      db,
      project: loaded.project!,
      defs: loaded,
      development: this.opts.development ?? false,
      settings: this.settings,
      pools: this.pools,
      notify: (n) => this.notify({ kind: n.kind, title: n.title, body: n.body, target: { project: id, job: n.jobId, item: null } }),
      changed: (jobId) => {
        this.emit("job", { projectId: id, jobId });
        this.live({ type: "job.updated", projectId: id, jobId });
      },
      released: () => this.kick(),
      held: () => this.globalPause,
      agents: this.agents,
      orderAttachments: (orderId, attachmentIds) => this.agentChats.jobAttachments(orderId, attachmentIds),
      agentQuestion: (itemId) => {
        try {
          this.agentChats.askPm(id, itemId);
        } catch (e) {
          console.error(`agent question ${itemId}:`, e);
        }
      },
      setupEnded: (state) => this.setupEnded(id, state),
      waitingForMerge: (exceptJobId) => this.waitingForMerge(exceptJobId),
      reserveMergeSlot: (jobId) => this.reserveMergeSlot(jobId),
      releaseMergeSlot: (jobId) => this.releaseMergeSlot(jobId),
      forgeAccount: (accountId) => this.accounts.accounts.find((a): a is ForgeAccount => a.kind === "forge" && a.id === accountId && accountEnabled(a)),
      serviceAccount: (accountId) => this.accounts.accounts.find((a): a is Extract<Account, { kind: "service" }> => a.kind === "service" && a.id === accountId && accountEnabled(a)),
      serviceAccounts: () => this.accounts.accounts.filter((a): a is Extract<Account, { kind: "service" }> => a.kind === "service" && accountEnabled(a)),
      agentCard: (agentId) => this.catalogAgent(agentId),
      agentContext: (agentId) => this.agentContext(agentId),
      openAgentRun: (...args) => this.agentChats.openAgentRun(...args),
      live: (attemptId, line) => {
        this.emit("log", { projectId: id, attemptId, line });
        for (const event of logEvents(line)) this.live({ type: "log.line", attemptId, event });
      },
    };
    ctx.db.onAppend = (events) => {
      for (const e of events) {
        if (e.type.startsWith("node_run.") && e.jobId !== null && "nodeRunId" in e.payload) this.live({ type: "node_run.updated", projectId: id, jobId: e.jobId, nodeRunId: e.payload.nodeRunId });
        if (e.type.startsWith("job.") && e.jobId !== null) this.live({ type: "job.updated", projectId: id, jobId: e.jobId });
        if (e.type === "queue.added" || e.type === "queue.resolved" || e.type === "queue.escalated") this.live({ type: "queue.updated", projectId: id, itemId: e.payload.itemId });
      }
      if (events.some((e) => e.type === "job.state_changed" && e.payload.state === "waiting")) this.wakeNodeWaitWatch();
    };
    this.projects.set(id, { ctx, executor: new JobExecutor(ctx) });
  }

  private live(msg: LiveMessage): void {
    this.emit("live", msg);
  }

  private setCreating(id: string, value: { step: number; error: string | null } | null): void {
    if (value === null) this.creating.delete(id);
    else this.creating.set(id, value);
    this.live({ type: "project.updated", projectId: id });
  }

  findJob(jobId: string): LoadedProject & { job: JobRow } {
    if (!isSetupJob(jobId))
      for (const p of this.projects.values()) {
        const job = p.ctx.db.db.prepare("SELECT * FROM jobs WHERE id = ?").get(jobId) as JobRow | undefined;
        if (job) return { ...p, job };
      }
    throw new NotFoundError(`job ${jobId} not found`);
  }

  findQueueItem(itemId: string): LoadedProject {
    for (const p of this.projects.values()) if (p.ctx.db.db.prepare("SELECT 1 FROM human_queue WHERE id = ?").get(itemId)) return p;
    throw new NotFoundError(`queue item ${itemId} not found`);
  }

  why(jobId: string): WhyView {
    const { ctx, job } = this.findJob(jobId);
    return whyJob(ctx, job, this.globalPause);
  }

  async pauseAll(): Promise<void> {
    this.globalPause = true;
    for (const { ctx, executor } of this.projects.values())
      for (const job of executor.jobs())
        if (job.state === "running" || job.state === "waiting") {
          this.pausedByGlobal.add(`${ctx.id}/${job.id}`);
          await executor.pause(job.id);
        }
  }

  async playAll(): Promise<void> {
    this.globalPause = false;
    for (const key of this.pausedByGlobal) {
      const [projectId, jobId] = key.split("/") as [string, string];
      const p = this.projects.get(projectId);
      const job = p?.executor.jobs().find((j) => j.id === jobId);
      if (p && job?.state === "paused" && job.waiting_reason === "user") await p.executor.play(jobId);
    }
    this.pausedByGlobal.clear();
    this.wakeNodeWaitWatch();
    this.kick();
  }

  async playInterrupted(): Promise<void> {
    for (const { executor } of this.projects.values()) for (const job of executor.jobs()) if (job.state === "paused" && job.waiting_reason === "quit") await executor.play(job.id);
  }

  interrupted(): number {
    return [...this.projects.values()].reduce((n, { executor }) => n + executor.jobs().filter((j) => j.state === "paused" && j.waiting_reason === "quit").length, 0);
  }

  notificationCount(): number {
    const open: number = [...this.projects.values()].reduce((n, { ctx }) => n + (ctx.db.db.prepare("SELECT COUNT(*) AS n FROM human_queue WHERE state = 'open' AND kind != 'agent-question'").get() as { n: number }).n, 0);
    return open + this.pendingQuestions().length + this.chats.unseenNotifications();
  }

  pendingQuestions(): PendingQuestionView[] {
    const out: PendingQuestionView[] = [];
    for (const [projectId, { ctx }] of this.projects) {
      const rows = ctx.db.db.prepare("SELECT id, job_id, subject, created_at FROM human_queue WHERE kind = 'agent-question' AND state = 'open' AND escalated_at IS NOT NULL").all() as {
        id: string; job_id: string | null; subject: string; created_at: number;
      }[];
      for (const row of rows) {
        const subject = JSON.parse(row.subject) as { question?: unknown };
        if (typeof subject.question !== "string" || !subject.question.trim()) continue;
        out.push({ id: row.id, projectId, jobId: row.job_id, kind: "agent-question", text: subject.question, createdAt: row.created_at });
      }
    }
    for (const chat of this.chats.chats()) {
      if (!chat.project || !this.projects.has(chat.project)) continue;
      for (const action of this.chats.actions(chat.id)) {
        if (action.tool !== "ask_user") continue;
        const target = action.target as { state?: unknown; form?: unknown } | null;
        if (target?.state !== "awaiting_answer") continue;
        const form = ChatForm.safeParse(target.form);
        if (!form.success) continue;
        out.push({
          id: action.id, projectId: chat.project, jobId: null, kind: "pm-question",
          text: form.data.questions.map(({ prompt }) => prompt).join(" · "), createdAt: action.createdAt,
        });
      }
    }
    return out.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  escalateQuestion(project: string, itemId: string, notify = true): boolean {
    const p = this.projects.get(project);
    if (!p) return false;
    const row = p.ctx.db.db.prepare("SELECT job_id, kind, state, subject, escalated_at FROM human_queue WHERE id = ?").get(itemId) as {
      job_id: string | null; kind: string; state: string; subject: string; escalated_at: number | null;
    } | undefined;
    if (!row || row.kind !== "agent-question" || row.state !== "open" || row.escalated_at !== null) return false;
    p.ctx.db.append([{ jobId: row.job_id, type: "queue.escalated", payload: { itemId } }]);
    this.live({ type: "questions.changed" });
    if (notify) {
      const job = row.job_id ? p.ctx.db.db.prepare("SELECT title FROM jobs WHERE id = ?").get(row.job_id) as { title: string } | undefined : undefined;
      const subject = JSON.parse(row.subject) as { question?: unknown; node?: unknown };
      const question: string = typeof subject.question === "string" ? subject.question : "An agent has a question.";
      const node: string | null = typeof subject.node === "string" ? subject.node : null;
      this.notify({ kind: "needs-user", title: job?.title ?? "Agent question", body: node ? `${node}: ${question}` : question, target: { project, job: row.job_id, item: null } }, true);
    }
    return true;
  }

  private escalateOpenQuestions(projectId?: string): void {
    const entries: [string, LoadedProject][] = projectId
      ? [...this.projects.entries()].filter(([id]) => id === projectId)
      : [...this.projects.entries()];
    for (const [id, { ctx }] of entries) {
      const rows = ctx.db.db.prepare("SELECT id FROM human_queue WHERE kind = 'agent-question' AND state = 'open' AND escalated_at IS NULL").all() as { id: string }[];
      for (const row of rows) this.escalateQuestion(id, row.id, false);
    }
  }

  notifications(): Notification[] {
    return this.chats.notifications();
  }

  notify(n: { kind: string; title: string; body: string; target?: NotificationTarget }, seen = false): void {
    this.chats.addNotification(n, Date.now(), seen);
    this.alert(n);
  }

  private alert(n: { kind: string; title: string; body: string }): void {
    this.emit("notify", { kind: n.kind, title: n.title, body: n.body });
    this.live({ type: "notify", kind: n.kind, title: n.title, body: n.body });
  }

  markNotificationsSeen(): void {
    this.chats.markNotificationsSeen();
    this.live({ type: "notify", kind: "seen", title: "", body: "" });
  }

  deleteNotification(id: string): void {
    if (this.chats.deleteNotification(id)) this.live({ type: "notify", kind: "deleted", title: "", body: "" });
  }

  private get apiAllowsJobs(): boolean {
    return !this.opts.waitForApi || this.apiReady;
  }

  private get ready(): boolean {
    return this.setupReady && this.apiAllowsJobs;
  }

  private kick(): void {
    if (!this.ready) return;
    for (const { executor } of this.projects.values()) void executor.kick();
  }

  project(id: string): LoadedProject {
    const p = this.projects.get(id);
    if (!p) throw new Error(`project ${id} not found`);
    return p;
  }

  reserveMergeSlot(jobId: string): boolean {
    if (this.mergeReservations.has(jobId)) return true;
    if (this.waitingForMerge(jobId) + this.mergeReservations.size >= this.settings.jobsWaitingForMerge) return false;
    this.mergeReservations.add(jobId);
    return true;
  }

  releaseMergeSlot(jobId: string): void {
    this.mergeReservations.delete(jobId);
  }

  waitingForMerge(exceptJobId: string): number {
    let count = 0;
    for (const { ctx } of this.projects.values()) {
      count += ctx.db.db.prepare<[string], number>(
        `SELECT count(*) FROM jobs JOIN project_repositories ON project_repositories.id = jobs.repository_id
         WHERE jobs.id <> ? AND merged_at IS NULL AND pull_request_url IS NOT NULL AND pull_request_state = 'open'`,
      ).pluck().get(exceptJobId) ?? 0;
    }
    return count;
  }

  private createOptions(): CreateOptions {
    return { accounts: this.accounts, templates: this.opts.templates };
  }

  projectManagers(except?: string): ProjectManagerIdentity[] {
    return [...this.projects.values()].flatMap(({ ctx }) => {
      const pm: ProjectManagerIdentity | null = this.projectManagerIdentity(ctx.id);
      return ctx.id !== except && pm ? [pm] : [];
    });
  }

  projectManagerIdentity(project: string): StoredProjectManager | null {
    const agent = this.chatAgent(project);
    return agent?.kind === "pm" ? { agentId: agent.id, name: agent.name, color: agent.color } : null;
  }

  projectManagerFor(pm: ProjectManagerIdentity | null | undefined, except?: string): ProjectManagerIdentity {
    const used: ProjectManagerIdentity[] = this.projectManagers(except);
    if (pm) {
      const clash = projectManagerClash(pm, used);
      if (clash) throw new HttpError("bad_request", `Another project's Project Manager already uses this ${clash === "name" ? "name" : "colour"}.`);
      return { name: pm.name, color: pm.color };
    }
    const chosen: ProjectManagerIdentity | null = freeProjectManager(used);
    if (chosen) return chosen;
    for (let index: number = projectManagers.length + 1; ; index++) {
      const fallback: ProjectManagerIdentity = {
        name: `Manager ${index}`,
        color: Hue.options[(index - projectManagers.length - 1) % Hue.options.length]!,
      };
      if (!used.some(({ name }) => name.toLowerCase() === fallback.name.toLowerCase())) return fallback;
    }
  }

  private async assignProjectManager(id: string): Promise<void> {
    const { ctx } = this.project(id);
    const current: StoredProjectManager | null = ctx.project.pm;
    const used: ProjectManagerIdentity[] = this.projectManagers(id);
    const resolved: StoredProjectManager | null = this.projectManagerIdentity(id);
    if (resolved && !used.some(({ agentId }) => agentId === resolved.agentId) && !projectManagerClash(resolved, used)) {
      if (current && (current.name !== resolved.name || current.color !== resolved.color)) await this.saveProjectManager(id, resolved);
      return;
    }
    const kept: StoredProjectManager | null = current && !projectManagerClash(current, used) ? current : null;
    const identity: ProjectManagerIdentity = kept ?? this.projectManagerFor(null, id);
    await this.saveProjectManager(id, { ...identity, agentId: `pm-${randomUUID()}` });
  }

  private async saveProjectManager(id: string, pm: StoredProjectManager): Promise<void> {
    const path: string = `projects/${id}/project.json`;
    const definitions = definitionOperations(this).handlers;
    const file = await definitions.getDefinition({ params: { path }, body: undefined, query: undefined });
    const content: string = JSON.stringify({ ...JSON.parse(file.content) as object, pm }, null, 2) + "\n";
    await definitions.saveDefinition({ params: { path }, query: undefined, body: { content, baseSha256: file.sha256 } });
  }

  async createProject(input: ProjectInput): Promise<void> {
    const project = await this.withConfiguration(async () => {
      const pm: StoredProjectManager = { ...this.projectManagerFor(input.pm), agentId: `pm-${randomUUID()}` };
      const project = await beginProject(this.opts.home, { ...input, pm }, this.createOptions(), this.projectFolders(input.id));
      await this.openProject(project.id);
      this.setCreating(project.id, { step: 3, error: null });
      return project;
    });
    await this.continueCreation(project.id);
  }

  async exportProject(id: string, input: ExportProjectBody): Promise<ExportProjectResult> {
    const project: LoadedProject | undefined = this.projects.get(id);
    if (!project) throw new NotFoundError(`project ${id} not found`);
    return exportProject(project.ctx, input);
  }

  async exportProjectToDownloads(id: string, history: boolean, acceptFindings: string[] = []): Promise<ExportProjectResult> {
    const downloads: string = this.opts.downloads ?? join(homedir(), "Downloads");
    await mkdir(downloads, { recursive: true });
    return this.exportProject(id, { path: join(downloads, `${id}.tar.zst`), history, logs: false, acceptFindings });
  }

  async importProject(input: ImportProjectBody): Promise<ImportProjectResult> {
    const result: ImportProjectResult = await beginImport(this.opts.home, input, this.importOptions());
    if (result.state === "imported") await this.continueCreation(result.id);
    return result;
  }

  previewProjectImport(path: string): Promise<ImportProjectPreview> {
    return previewImport(this.opts.home, path, this.importOptions(), (dir, manifest) => reviewProjectContents(this, dir, manifest));
  }

  async completeProjectImport({ digest, ...input }: CompleteProjectImportBody): Promise<{ id: string; differences?: string[] }> {
    const result: ImportProjectResult = await beginImport(this.opts.home, input, this.importOptions(), digest);
    if (result.state !== "imported") throw new InvalidArchive("Choose a local forge account for each account the project needs.");
    await this.continueCreation(result.id);
    return { id: result.id, ...(result.differences ? { differences: result.differences } : {}) };
  }

  private importOptions() {
    return {
      accounts: this.accounts,
      catalog: this.catalog,
      knownProject: (id: string) => this.projects.has(id) || this.creating.has(id) || this.projectErrors.has(id),
    };
  }

  async continueCreation(id: string): Promise<void> {
    const dir = this.projectDir(id);
    const creation = await readCreation(dir);
    if (!creation) return;
    if (!this.projects.has(id)) {
      await this.openProject(id);
      if (this.projects.has(id)) await this.assignProjectManager(id).catch((e: unknown) => console.error(`project ${id} manager:`, e));
    }
    const loaded: LoadedProject = this.project(id);
    const { ctx, executor } = loaded;
    try {
      if (creation.step < 4) {
        for (const repository of ctx.project.repositories) {
          if (await prepareRepo(dir, repository, this.createOptions()) === "ready") continue;
          const setupId: string = setupJobId(repository.id);
          const setup = executor.jobs().find(({ id: jobId }) => jobId === setupId);
          if (setup?.state === "succeeded") {
            await repoCreated(dir, repository);
            continue;
          }
          if (!setup) await executor.createSetupJob(repository, repository.createRepo!);
          else if (setup.state === "failed" || setup.state === "stopped") await executor.resume(setupId);
          else if (setup.state === "paused") await executor.play(setupId);
          this.setCreating(id, { step: creation.step, error: null });
          return;
        }
        await writeCreation(dir, 4);
      }
      const findings = await finishProject(dir);
      this.setCreating(id, null);
      for (const f of findings) {
        const body = `${f.path} can be read by other users; run: ${f.fix.join(" ")}`;
        this.notify({ kind: "home-check", title: "Login files are readable", body, target: { project: id, job: null, item: null } });
      }
    } catch (e) {
      this.setCreating(id, { step: creation.step, error: (e as Error).message });
      throw e;
    }
  }

  async cancelCreation(id: string): Promise<void> {
    const dir = this.projectDir(id);
    if (!(await readCreation(dir))) throw new Error(`project ${id} is not being created`);
    const p = this.projects.get(id);
    if (p) {
      await p.executor.close();
      p.ctx.db.close();
      this.projects.delete(id);
    }
    await cancelCreation(dir);
    this.setCreating(id, null);
  }

  async deleteProject(id: string, confirmName = ""): Promise<void> {
    const p: LoadedProject = this.project(id);
    if (p.deleting) throw new Error(`project ${id} is being deleted`);
    const running = p.executor.jobs().filter((j) => j.state === "running");
    if (running.length > 0) throw new Error(`stop the running jobs first: ${running.map((j) => j.title).join(", ")}`);
    const project = p.ctx.project;
    if (project.repositories.some(({ remote }) => remote === null) && confirmName.trim() !== project.name) {
      throw new Error(`Type ${project.name} to confirm deleting a project with no remote repository.`);
    }
    const others: string[] = this.projectFolders(id);
    for (const { folder } of project.repositories) await checkProjectFolder(folder, this.opts.home, others);
    const jobs = p.executor.jobs();
    p.deleting = true;
    let stagedDir: string | null = null;
    const stagedFolders: StagedProjectFolder[] = [];
    let dbClosed: boolean = false;
    let executorClosed: boolean = false;
    const failures: string[] = [];
    try {
      for (const j of jobs) {
        if (isFinal(j.state)) continue;
        try {
          await p.executor.stop(j.id);
        } catch (error) {
          failures.push(`stop job ${j.id}: ${(error as Error).message}`);
        }
      }
      if (failures.length > 0) throw new Error(failures.join("; "));
      for (const j of jobs) {
        try {
          await p.executor.services.down(j.id);
        } catch (error) {
          failures.push(`services for job ${j.id}: ${(error as Error).message}`);
        }
      }
      if (failures.length > 0) throw new Error(failures.join("; "));
      await p.executor.close();
      executorClosed = true;
      p.ctx.db.close();
      dbClosed = true;
      stagedDir = join(homePaths(this.opts.home).projects, `.delete-${id}-${randomUUID()}`);
      await rename(p.ctx.dir, stagedDir);
      for (const { folder } of project.repositories) {
        const staged: StagedProjectFolder | null = await stageProjectFolder(folder, this.opts.home, others);
        if (staged !== null) stagedFolders.push(staged);
      }
      this.projects.delete(id);
      this.projectErrors.delete(id);
      this.creating.delete(id);
      this.live({ type: "project.updated", projectId: id });
    } catch (error) {
      const reported: string[] = [(error as Error).message];
      for (const folder of stagedFolders.reverse()) await restoreProjectFolder(folder).catch((failure: unknown) => reported.push(`restore project folder: ${(failure as Error).message}`));
      if (stagedDir !== null) await rename(stagedDir, p.ctx.dir).catch((failure: unknown) => reported.push(`restore project data: ${(failure as Error).message}`));
      if (dbClosed) {
        try {
          await this.openProject(id);
        } catch (failure) {
          reported.push(`reopen project: ${(failure as Error).message}`);
        }
      } else if (executorClosed) {
        p.executor = new JobExecutor(p.ctx);
      }
      throw new Error(reported.join("; "), { cause: error });
    } finally {
      delete p.deleting;
    }
    for (const folder of stagedFolders) await removeStagedProjectFolder(folder).catch((error: unknown) => failures.push(`project folder ${folder.staged}: ${(error as Error).message}`));
    if (stagedDir !== null) await rm(stagedDir, { recursive: true, force: true }).catch((error: unknown) => failures.push(`project data ${stagedDir!}: ${(error as Error).message}`));
    if (failures.length > 0) throw new Error(`Project ${id} was deleted, but its staged data could not be removed: ${failures.join("; ")}`);
  }

  private setupEnded(id: string, state: JobState): void {
    if (state !== "succeeded") {
      this.setCreating(id, { step: 3, error: `the repository creation job ended ${state}` });
      return;
    }
    void this.continueCreation(id).catch((e: unknown) => console.error(`project ${id}:`, e));
  }

  async createJob(projectId: string, req: CreateJob): Promise<string> {
    const p = this.project(projectId);
    const id = await createJob(p.ctx, req);
    if (this.ready) void p.executor.tick(id);
    return id;
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    this.stopMergeWatch();
    this.stopNodeWaitWatch();
    await this.usageService.stop();
    await this.nodeTests.close();
    const chats: Promise<void> = this.stopAgentChats();
    await chats;
    await this.loginRunner.stopAll();
    await this.setupDone;
    await this.startupReads;
    await this.runtimeDetection;
    await Promise.allSettled(this.options.values());
    await this.globalFilesPending;
    await Promise.all([...this.projects.values()].map(({ executor }) => executor.close()));
    for (const { ctx } of this.projects.values()) ctx.db.close();
    this.chats.close();
    await this.releaseLock();
  }
}

export type { CreateJob };
