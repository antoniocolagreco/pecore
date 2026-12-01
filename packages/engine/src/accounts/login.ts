import type { Readable } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import { parseLoginProviders, prepareLogin, prepareLoginProviders, acquireLoginStart } from "@pecore/agents";
import type { ForgeAccount } from "@pecore/schemas";
import { appUser, baseEnv, run, spawnAs } from "../runners/process";
import type { Proc } from "../runners/process";
import { checkTrackerBridge } from "./atlassian";
import type { TrackerBridge } from "./atlassian";
import { protectedUser } from "./agents";
import type { AgentServices, LoginInfo } from "./agents";

export type LoginProgress = { loginId: string; attempt: number; text: string; url: string | null; done: boolean; readsCode: boolean };

type RunningLogin = { proc: Proc; attempt: number; release: () => void; codeEnd: string };
type TrackerLogin = { stop: () => Promise<void>; attempt: number };

const toolLogin: Partial<Record<ForgeAccount["tool"], (host: string) => string[]>> = {
  gh: (host) => ["gh", "auth", "login", "--hostname", host, "--web", "--git-protocol", "https"],
  glab: (host) => ["glab", "auth", "login", "--hostname", host, "--device"],
};

const promptWaitMs = 200;

function readLines(input: Readable, onLine: (line: string) => void): void {
  let rest: string = "";
  let timer: NodeJS.Timeout | undefined;
  const flush = (): void => {
    if (rest) onLine(stripVTControlCharacters(rest));
    rest = "";
  };
  input.setEncoding("utf8");
  input.on("data", (chunk: string) => {
    clearTimeout(timer);
    const lines: string[] = (rest + chunk).split(/\r?\n/);
    rest = lines.pop()!;
    for (const line of lines) onLine(stripVTControlCharacters(line));
    if (rest) timer = setTimeout(flush, promptWaitMs);
  });
  input.on("end", () => {
    clearTimeout(timer);
    flush();
  });
}

export class LoginRunner {
  private readonly active = new Map<string, RunningLogin>();
  private readonly trackerLogins = new Map<string, TrackerLogin>();
  private readonly currentAttempts = new Map<string, number>();
  private nextAttempt: number = 0;

  constructor(private readonly progress: (p: LoginProgress) => void) {}

  isActive(loginId: string): boolean {
    return this.active.has(loginId) || this.trackerLogins.has(loginId);
  }

  private begin(loginId: string): number {
    const attempt: number = ++this.nextAttempt;
    this.currentAttempts.set(loginId, attempt);
    return attempt;
  }

  private current(loginId: string, attempt: number): boolean {
    return this.currentAttempts.get(loginId) === attempt;
  }

  private finish(loginId: string, attempt: number): void {
    if (this.current(loginId, attempt)) this.currentAttempts.delete(loginId);
  }

  private async stopProcess(loginId: string): Promise<void> {
    const running: RunningLogin | undefined = this.active.get(loginId);
    this.currentAttempts.delete(loginId);
    if (!running) return;
    this.active.delete(loginId);
    await running.proc.stop();
    running.release();
  }

  async providers(agents: AgentServices, l: LoginInfo): Promise<string[]> {
    const plan = prepareLoginProviders({ connector: await agents.resolve(l.connector), login: l });
    if (!plan) return [];
    const r = await run({ user: l.osUser, argv: plan.command.argv, env: { ...(await baseEnv(l.osUser)), ...plan.command.env }, cwd: l.home, timeoutMs: 30_000 });
    const providers: string[] = parseLoginProviders(`${r.stdout}\n${r.stderr}`, plan.pattern);
    if (!providers.length) throw new Error(`could not read the ${l.connector} providers: ${(r.stderr || r.stdout).trim() || `exit ${r.code ?? r.signal}`}`);
    return providers;
  }

  async harness(agents: AgentServices, l: LoginInfo, done: () => Promise<string>, provider?: string): Promise<void> {
    const connector = await agents.resolve(l.connector);
    const plan = prepareLogin({ connector, login: l, provider, protected: l.osUser === protectedUser });
    await this.stopProcess(l.id);
    const release: () => void = l.defaultDir ? () => undefined : await acquireLoginStart(l);
    try {
      if (l.osUser !== appUser) await agents.ensureProbeDir(l);
      await agents.writeLoginFiles(l, plan.files);
      const env = { ...(await baseEnv(l.osUser)), ...plan.command.env };
      for (const argv of plan.before) {
        const r = await run({ user: l.osUser, argv, env, cwd: l.home, timeoutMs: 60_000 });
        if (r.code !== 0) throw new Error(`${argv.join(" ")} failed: ${r.stderr.trim()}`);
      }
      const proc = await spawnAs({ user: l.osUser, argv: plan.command.argv, env, cwd: l.home });
      this.stream(l.id, proc, new RegExp(plan.urlPattern), done, plan.readsCode, release, plan.codeEnd);
    } catch (error) {
      release();
      throw error;
    }
  }

  async tool(loginId: string, account: ForgeAccount, done: () => Promise<string>): Promise<void> {
    const argv = toolLogin[account.tool]?.(account.host);
    if (!argv) throw new Error(`no login command for ${account.tool}; log in with it in a terminal, then recheck`);
    await this.stopProcess(loginId);
    const proc = await spawnAs({ user: appUser, argv, env: { ...(await baseEnv(appUser)), GH_PROMPT_DISABLED: "1" }, cwd: (await baseEnv(appUser)).HOME! });
    proc.stdin.on("error", () => undefined);
    if (account.tool === "gh") proc.stdin.write("\n");
    this.stream(loginId, proc, /https:\/\/\S+/, (code) => code === 0 ? done() : Promise.resolve("logged_out"), false);
  }

  async trackerBridge(loginId: string, account: string, server: TrackerBridge, done: () => Promise<void>): Promise<void> {
    if (this.isActive(loginId)) return;
    const name: string = server === "atlassian" ? "Atlassian" : "Linear";
    const attempt: number = this.begin(loginId);
    await new Promise<void>((started, failed) => {
      void checkTrackerBridge(account, server, {
        interactive: true,
        onStart: (stop) => {
          this.trackerLogins.set(loginId, { stop, attempt });
          this.progress({ loginId, attempt, text: `Connecting to ${name}…`, url: null, done: false, readsCode: false });
          started();
        },
        onAuthorize: (url) => {
          if (!this.current(loginId, attempt)) return;
          this.progress({ loginId, attempt, text: `Complete ${name} sign-in in your browser.`, url, done: false, readsCode: false });
        },
      }).then(async () => {
        if (!this.current(loginId, attempt)) return;
        await done();
        if (!this.current(loginId, attempt)) return;
        this.trackerLogins.delete(loginId);
        this.finish(loginId, attempt);
        this.progress({ loginId, attempt, text: `Connected to ${name}.`, url: null, done: true, readsCode: false });
      }).catch((error: unknown) => {
        if (!this.current(loginId, attempt)) return;
        failed(error);
        this.trackerLogins.delete(loginId);
        this.finish(loginId, attempt);
        this.progress({ loginId, attempt, text: (error as Error).message, url: null, done: true, readsCode: false });
      });
    });
  }

  sendCode(loginId: string, code: string): void {
    const running = this.active.get(loginId);
    if (!running) throw new Error(`login ${loginId} is not running`);
    running.proc.stdin.write(`${code}${running.codeEnd}`);
  }

  async stop(loginId: string): Promise<void> {
    const tracker = this.trackerLogins.get(loginId);
    if (tracker) {
      this.trackerLogins.delete(loginId);
      this.currentAttempts.delete(loginId);
      await tracker.stop();
      return;
    }
    await this.stopProcess(loginId);
  }

  async stopAll(): Promise<void> {
    const active: RunningLogin[] = [...this.active.values()];
    const trackers: TrackerLogin[] = [...this.trackerLogins.values()];
    for (const loginId of this.active.keys()) this.currentAttempts.delete(loginId);
    const releases: (() => void)[] = active.map(({ release }) => release);
    this.active.clear();
    this.trackerLogins.clear();
    await Promise.all(active.map(({ proc }) => proc.stop()));
    for (const release of releases) release();
    await Promise.all(trackers.map(({ stop }) => stop()));
  }

  private stream(loginId: string, proc: Proc, pattern: RegExp, done: (code: number | null) => Promise<string>, readsCode: boolean, release?: () => void, codeEnd: string = "\n"): void {
    const attempt: number = this.begin(loginId);
    this.active.set(loginId, { proc, attempt, release: release ?? (() => undefined), codeEnd });
    let url: string | null = null;
    const onLine = (line: string) => {
      url ??= pattern.exec(line)?.[0] ?? null;
      this.progress({ loginId, attempt, text: line, url, done: false, readsCode });
    };
    readLines(proc.stdout, onLine);
    readLines(proc.stderr, onLine);
    void proc.exited.then(async (exit) => {
      release?.();
      if (this.active.get(loginId)?.attempt !== attempt) return;
      this.active.delete(loginId);
      const state = await done(exit.code).catch((e: unknown) => `check failed: ${(e as Error).message}`);
      if (!this.current(loginId, attempt)) return;
      this.finish(loginId, attempt);
      this.progress({ loginId, attempt, text: `login ended (exit ${exit.code ?? exit.signal}); state: ${state}`, url, done: true, readsCode });
    });
  }
}
