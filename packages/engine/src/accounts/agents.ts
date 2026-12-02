import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { access, constants } from "node:fs/promises";
import { basename, delimiter, dirname, join } from "node:path";
import { promisify } from "node:util";
import { checkLogin, connectedProvidersResult, listOptions, parseConnector } from "@pecore/agents";
import type { Login, LoginState, ResolvedConnector, Spawn } from "@pecore/agents";
import type { Accounts, Connector, ModelAccount } from "@pecore/schemas";
import { accountEnabled } from "@pecore/schemas";
import { appUser, baseEnv, spawnAs } from "../runners/process";
import { assertSandboxAvailable } from "../sandbox";

const execFileP = promisify(execFile);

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

export function spawnFor(extraEnv: Record<string, string> = {}): Spawn {
  const config: Record<string, string> = process.env.XDG_CONFIG_HOME ? { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME } : {};
  return async (p) => {
    const env = { ...baseEnv(), ...config, ...extraEnv, ...p.env };
    return spawnAs({ argv: p.argv, env, cwd: p.cwd });
  };
}

async function pathInfo(path: string) {
  return lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
}

async function assertNoSymlink(path: string): Promise<void> {
  let current: string = path;
  for (;;) {
    if ((await pathInfo(current))?.isSymbolicLink()) throw new Error(`symlink: ${current}`);
    const parent: string = dirname(current);
    if (parent === current) return;
    current = parent;
  }
}

async function ensurePrivateDir(path: string): Promise<void> {
  const parent: string = dirname(path);
  if (parent !== path) await ensurePrivateDir(parent);
  const info = await pathInfo(path);
  if (info?.isSymbolicLink()) throw new Error(`symlink: ${path}`);
  if (info) {
    if (!info.isDirectory()) throw new Error(`not a directory: ${path}`);
    return;
  }
  await mkdir(path, { mode: 0o700 });
}

async function writeFileAtomic(path: string, content: string): Promise<void> {
  const dir: string = dirname(path);
  await ensurePrivateDir(dir);
  await assertNoSymlink(path);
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

export class AgentServices {
  private connectors = new Map<string, Connector>();
  readonly loginStates = new Map<string, LoginState | { state: "unchecked" }>();
  private readonly cooldowns = new Map<string, { until: number; kind: "quota" | "rate_limit"; strikes: number }>();

  constructor(
    readonly paths: AgentPaths,
    private readonly home: string,
    private accounts: () => Accounts,
    private readonly protectedMode: () => boolean,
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

  async logins(): Promise<LoginInfo[]> {
    const home = baseEnv().HOME!;
    const seen = new Set<string>();
    const out: LoginInfo[] = [];
    for (const a of this.accounts().accounts) {
      if (a.kind !== "model") continue;
      const first = !seen.has(a.connector);
      seen.add(a.connector);
      out.push(this.loginTarget(a.connector, a.id, home, first));
    }
    return out;
  }

  async setupLogin(connector: string): Promise<LoginInfo> {
    const existing: LoginInfo | undefined = (await this.logins()).find((login) => {
      const account = this.account(login.account);
      return login.connector === connector && account !== undefined && accountEnabled(account);
    });
    if (existing) return existing;
    return this.loginTarget(connector, connector, baseEnv().HOME!, true);
  }

  private loginTarget(connector: string, account: string, home: string, defaultDir: boolean): LoginInfo {
    const id: string = `${account}:${appUser}`;
    return { id, account, connector, configDir: join(this.harnessDir(), account), defaultDir, home, state: this.loginStates.get(id) ?? { state: "unchecked" } };
  }

  private harnessDir(): string {
    return join(this.home, "harness", appUser);
  }

  async login(accountId: string): Promise<LoginInfo> {
    const l = (await this.logins()).find((x) => x.account === accountId);
    if (!l) throw new Error(`no login for account ${accountId}`);
    await this.ensureProbeDir(l);
    return l;
  }

  async ensureProbeDir(l: LoginInfo): Promise<void> {
    await ensurePrivateDir(join(l.configDir, "probe"));
  }

  async writeLoginFiles(files: { path: string; content: string }[]): Promise<void> {
    for (const f of files) await writeFileAtomic(f.path, f.content);
  }

  account(id: string): ModelAccount | undefined {
    const a = this.accounts().accounts.find((x) => x.id === id);
    return a?.kind === "model" ? a : undefined;
  }

  acpSpawn(l: LoginInfo, extraEnv: Record<string, string> = {}): Spawn {
    const spawn: Spawn = spawnFor({ ...this.watchEnv(l), ...extraEnv });
    return async (params) => {
      assertSandboxAvailable(this.protectedMode());
      return spawn(params);
    };
  }

  async options(l: LoginInfo, options: { model?: string; models?: string[]; allowUnknownIdentity?: boolean; normalizeModelVariants?: boolean } = {}): Promise<Awaited<ReturnType<typeof listOptions>>> {
    const connector = await this.resolve(l.connector);
    if (connector.loginCheck.kind !== "models" || connector.loginCheck.source !== "command") assertSandboxAvailable(this.protectedMode());
    return listOptions({ connector, login: l, spawn: spawnFor(), probeSpawn: this.acpSpawn(l), ...options });
  }

  private watchDir(l: LoginInfo): string | null {
    if (!l.defaultDir) return l.configDir;
    const connector = this.connector(l.connector);
    const defaults: Record<string, string> = {
      CLAUDE_CONFIG_DIR: join(l.home, ".claude"),
      CODEX_HOME: join(l.home, ".codex"),
      PI_CODING_AGENT_DIR: join(l.home, ".pi", "agent"),
    };
    if (connector?.configDirEnv && defaults[connector.configDirEnv]) return defaults[connector.configDirEnv]!;
    if (connector?.name === "opencode") return join(l.home, ".local", "share", "opencode");
    return null;
  }

  private watchEnv(l: LoginInfo): Record<string, string> {
    const dir: string | null = this.watchDir(l);
    if (!dir) return {};
    return {
      PECORE_HARNESS_WATCH_DIR: dir,
      ...(l.defaultDir && l.connector === "claude-code" ? { PECORE_HARNESS_WATCH_HOME: l.home } : {}),
    };
  }

  async check(l: LoginInfo, options: { providers?: boolean } = {}): Promise<LoginState> {
    await this.ensureProbeDir(l);
    const connector = await this.resolve(l.connector);
    const state = await checkLogin({ connector, login: l, spawn: spawnFor(), probeSpawn: this.acpSpawn(l) }).catch((): LoginState => ({ state: "unknown" }));
    const expected = this.account(l.account)?.email;
    let final: LoginState = state.state === "logged_in" && expected && state.email && state.email.toLowerCase() !== expected.toLowerCase() ? { state: "logged_out" } : state;
    const cached = this.loginStates.get(l.id);
    if (options.providers) {
      const read = await connectedProvidersResult({ connector, login: l, spawn: spawnFor() });
      if (read !== null) final = { ...final, providers: read.providers };
      else if (cached && "providers" in cached && cached.providers) final = { ...final, providers: cached.providers };
    } else if (cached && "providers" in cached && cached.providers) {
      final = { ...final, providers: cached.providers };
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
