import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { access, constants } from "node:fs/promises";
import { basename, delimiter, dirname, join, relative } from "node:path";
import { privateDirectory } from "../osuser/acl";
import { FsAsError, mkdirAs, readFileAs, writeFileAs } from "../workdir/fs-as";
import { promisify } from "node:util";
import { checkLogin, connectedProviders, loginConfigFiles, parseConnector } from "@pecore/agents";
import type { Login, LoginState, ResolvedConnector, Spawn } from "@pecore/agents";
import type { Accounts, Connector, ModelAccount, Settings } from "@pecore/schemas";
import { accountEnabled } from "@pecore/schemas";
import { appUser, baseEnv, spawnAs } from "../runners/process";

const execFileP = promisify(execFile);

export const protectedUser = "pecore-agent";

export type AgentPaths = { connectorsDir: string; adaptersDir: string; adapters: Record<string, { version: string; entry: string }> };

export type LoginInfo = Login & { id: string; connector: string; state: LoginState | { state: "unchecked" } };

async function executable(path: string): Promise<boolean> {
  return access(path, constants.X_OK).then(
    () => true,
    () => false,
  );
}

export async function resolveProgram(program: string): Promise<string | null> {
  if (program.startsWith("/")) return program;
  const shell = process.env.SHELL ?? "/bin/sh";
  try {
    const { stdout } = await execFileP(shell, ["-lc", 'command -v "$1"', "sh", program], { timeout: 10_000 });
    const path = stdout.trim().split("\n").pop() ?? "";
    if (path.startsWith("/")) return path;
  } catch {
    /* fall through to PATH */
  }
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    const p = join(dir, program);
    if (dir && (await executable(p))) return p;
  }
  return null;
}

export function spawnFor(user: string, extraEnv: Record<string, string> = {}): Spawn {
  const config: Record<string, string> = user === appUser && process.env.XDG_CONFIG_HOME ? { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME } : {};
  return async (p) => {
    const env = { ...(await baseEnv(user)), ...config, ...extraEnv, ...p.env };
    return spawnAs({ user, argv: p.argv, env, cwd: p.cwd });
  };
}

async function writeFileAtomic(path: string, content: string): Promise<void> {
  const dir: string = dirname(path);
  await mkdir(dir, { recursive: true });
  const current: string | null = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (current === content) return;
  const tmp: string = join(dir, `.${basename(path)}.${randomUUID()}.tmp`);
  try {
    await writeFile(tmp, content, { mode: 0o600 });
    await rename(tmp, path);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
}

function providerName(provider: string): string {
  return provider.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function offeredModels(models: string[], providers: string[]): string[] {
  const names: string[] = providers.map(providerName).filter(Boolean);
  if (!names.length) return [];
  return models.filter((model) => {
    const prefix: string = (model.split("/")[0] ?? "").toLowerCase();
    return names.includes(prefix);
  });
}

async function writeFileAsAtomic(user: string, root: string, rel: string, content: string): Promise<void> {
  const current: string | null = await readFileAs(user, root, rel).catch((error: unknown) => {
    if (error instanceof FsAsError && error.reason === "missing") return null;
    throw error;
  });
  if (current === content) return;
  await writeFileAs(user, root, rel, content, 0o600);
}

export class AgentServices {
  private connectors = new Map<string, Connector>();
  readonly loginStates = new Map<string, LoginState | { state: "unchecked" }>();
  private readonly cooldowns = new Map<string, { until: number; kind: "quota" | "rate_limit"; strikes: number }>();

  constructor(
    readonly paths: AgentPaths,
    private readonly home: string,
    private settings: () => Settings,
    private accounts: () => Accounts,
  ) {}

  async loadConnectors(): Promise<string[]> {
    const errors: string[] = [];
    const connectors: Map<string, Connector> = new Map();
    const dir: string = this.paths.connectorsDir;
    for (const file of (await readdir(dir).catch(() => [] as string[])).filter((name) => name.endsWith(".json"))) {
      const path: string = join(dir, file);
      const result = parseConnector(JSON.parse(await readFile(path, "utf8")));
      if (result.connector) connectors.set(result.connector.name, result.connector);
      else errors.push(`${path}: ${result.errors.join("; ")}`);
    }
    this.connectors = connectors;
    return errors;
  }

  connector(name: string): Connector | undefined {
    return this.connectors.get(name);
  }

  async resolve(name: string): Promise<ResolvedConnector> {
    const c = this.connectors.get(name);
    if (!c) throw new Error(`connector ${name} not found`);
    const harnessPath = await resolveProgram(c.harness.program);
    if (!harnessPath) throw new Error(`${c.harness.program} not found on PATH`);
    return {
      ...c,
      harnessPath,
      nodePath: join(this.paths.adaptersDir, "node", "bin", "node"),
      adaptersDir: this.paths.adaptersDir,
      adapters: this.paths.adapters,
      platform: process.platform === "darwin" ? "darwin" : "linux",
    };
  }

  osUser(): string {
    return this.settings().protectedMode ? protectedUser : appUser;
  }

  async logins(): Promise<LoginInfo[]> {
    const user = this.osUser();
    const home = (await baseEnv(user)).HOME!;
    const seen = new Set<string>();
    const out: LoginInfo[] = [];
    for (const a of this.accounts().accounts) {
      if (a.kind !== "model") continue;
      const first = !seen.has(a.connector);
      seen.add(a.connector);
      const defaultDir = !this.settings().protectedMode && first;
      out.push(this.loginTarget(a.connector, a.id, user, home, defaultDir));
    }
    return out;
  }

  async setupLogin(connector: string): Promise<LoginInfo> {
    const existing: LoginInfo | undefined = (await this.logins()).find((login) => {
      const account = this.account(login.account);
      return login.connector === connector && account !== undefined && accountEnabled(account);
    });
    if (existing) return existing;
    const user: string = this.osUser();
    const home: string = (await baseEnv(user)).HOME!;
    return this.loginTarget(connector, connector, user, home, !this.settings().protectedMode);
  }

  private loginTarget(connector: string, account: string, osUser: string, home: string, defaultDir: boolean): LoginInfo {
    const id: string = `${account}:${osUser}`;
    return { id, account, osUser, connector, configDir: join(this.harnessDir(osUser), account), defaultDir, home, state: this.loginStates.get(id) ?? { state: "unchecked" } };
  }

  private harnessDir(osUser: string): string {
    return join(this.home, "harness", osUser);
  }

  async login(accountId: string): Promise<LoginInfo> {
    const l = (await this.logins()).find((x) => x.account === accountId);
    if (!l) throw new Error(`no login for account ${accountId}`);
    await this.ensureProbeDir(l);
    return l;
  }

  async ensureProbeDir(l: LoginInfo): Promise<void> {
    const base: string = this.harnessDir(l.osUser);
    await privateDirectory(base, l.osUser, this.home);
    if (l.osUser === appUser) await mkdir(join(l.configDir, "probe"), { recursive: true, mode: 0o700 });
    else await mkdirAs(l.osUser, base, relative(base, join(l.configDir, "probe")));
    if (l.osUser !== protectedUser) return;
    const connector: Connector | undefined = this.connector(l.connector);
    if (connector) await this.writeLoginFiles(l, loginConfigFiles({ connector, login: l, protected: true }));
  }

  async writeLoginFiles(l: LoginInfo, files: { path: string; content: string }[]): Promise<void> {
    for (const f of files) {
      if (l.osUser === appUser) await writeFileAtomic(f.path, f.content);
      else await writeFileAsAtomic(l.osUser, l.configDir, relative(l.configDir, f.path), f.content);
    }
  }

  account(id: string): ModelAccount | undefined {
    const a = this.accounts().accounts.find((x) => x.id === id);
    return a?.kind === "model" ? a : undefined;
  }

  async check(l: LoginInfo, options: { providers?: boolean } = {}): Promise<LoginState> {
    await this.ensureProbeDir(l);
    const connector = await this.resolve(l.connector);
    const state = await checkLogin({ connector, login: l, spawn: spawnFor(l.osUser) }).catch((): LoginState => ({ state: "unknown" }));
    const expected = this.account(l.account)?.email;
    let final: LoginState = state.state === "logged_in" && expected && state.email && state.email.toLowerCase() !== expected.toLowerCase() ? { state: "logged_out" } : state;
    if (options.providers) {
      const providers: string[] = await connectedProviders({ connector, login: l, spawn: spawnFor(l.osUser) });
      if (providers.length) final = { ...final, providers };
    } else {
      const cached = this.loginStates.get(l.id);
      if (cached && "providers" in cached && cached.providers?.length) final = { ...final, providers: cached.providers };
    }
    this.loginStates.set(l.id, final);
    return final;
  }

  async checkAll(): Promise<void> {
    for (const l of await this.logins()) {
      const account = this.account(l.account);
      if (!account || accountEnabled(account)) await this.check(l, { providers: true });
    }
  }

  async markState(account: string, state: "unchecked" | "unknown"): Promise<boolean> {
    let changed: boolean = false;
    for (const login of await this.logins()) {
      if (login.account !== account || login.state.state === state) continue;
      this.loginStates.set(login.id, { state });
      changed = true;
    }
    return changed;
  }

  coolDown(account: string, kind: "quota" | "rate_limit", resetAt: number | undefined, now = Date.now()): number {
    const prev = this.cooldowns.get(account);
    const strikes = (prev?.strikes ?? 0) + 1;
    const backoff = [1, 2, 4, 8][Math.min(strikes - 1, 3)]! * 60_000;
    const until = resetAt && resetAt > now ? resetAt : now + backoff;
    this.cooldowns.set(account, { until, kind, strikes });
    return until;
  }

  cooling(account: string, now = Date.now()): { until: number; kind: "quota" | "rate_limit" } | null {
    const c = this.cooldowns.get(account);
    if (!c) return null;
    if (c.until <= now) return null;
    return { until: c.until, kind: c.kind };
  }

  clearCooldown(account: string): void {
    this.cooldowns.delete(account);
  }
}
