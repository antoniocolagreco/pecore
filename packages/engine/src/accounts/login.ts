import { writeFile, mkdir } from "node:fs/promises";
import { dirname, relative } from "node:path";
import type { Readable } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import { parseLoginProviders, prepareLogin, prepareLoginProviders } from "@pecore/agents";
import type { ForgeAccount } from "@pecore/schemas";
import { appUser, baseEnv, run, spawnAs } from "../runners/process";
import type { Proc } from "../runners/process";
import { writeFileAs } from "../workdir/fs-as";
import { checkTrackerBridge } from "./atlassian";
import type { TrackerBridge } from "./atlassian";
import type { AgentServices, LoginInfo } from "./agents";

export type LoginProgress = { loginId: string; text: string; url: string | null; done: boolean; readsCode: boolean };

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
  private readonly active = new Map<string, Proc>();
  private readonly trackerLogins = new Map<string, () => Promise<void>>();

  constructor(private readonly progress: (p: LoginProgress) => void) {}

  isActive(loginId: string): boolean {
    return this.active.has(loginId) || this.trackerLogins.has(loginId);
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
    const plan = prepareLogin({ connector, login: l, provider });
    await this.active.get(l.id)?.stop();
    if (l.osUser !== appUser) await agents.ensureProbeDir(l);
    for (const f of plan.files) {
      if (l.osUser === appUser) {
        await mkdir(dirname(f.path), { recursive: true });
        await writeFile(f.path, f.content);
      } else await writeFileAs(l.osUser, l.configDir, relative(l.configDir, f.path), f.content);
    }
    const env = { ...(await baseEnv(l.osUser)), ...plan.command.env };
    for (const argv of plan.before) {
      const r = await run({ user: l.osUser, argv, env, cwd: l.home, timeoutMs: 60_000 });
      if (r.code !== 0) throw new Error(`${argv.join(" ")} failed: ${r.stderr.trim()}`);
    }
    const proc = await spawnAs({ user: l.osUser, argv: plan.command.argv, env, cwd: l.home });
    this.stream(l.id, proc, new RegExp(plan.urlPattern), done, plan.readsCode);
  }

  async tool(loginId: string, account: ForgeAccount, done: () => Promise<string>): Promise<void> {
    const argv = toolLogin[account.tool]?.(account.host);
    if (!argv) throw new Error(`no login command for ${account.tool}; log in with it in a terminal, then recheck`);
    await this.active.get(loginId)?.stop();
    const proc = await spawnAs({ user: appUser, argv, env: { ...(await baseEnv(appUser)), GH_PROMPT_DISABLED: "1" }, cwd: (await baseEnv(appUser)).HOME! });
    proc.stdin.on("error", () => undefined);
    if (account.tool === "gh") proc.stdin.write("\n");
    this.stream(loginId, proc, /https:\/\/\S+/, (code) => code === 0 ? done() : Promise.resolve("logged_out"), false);
  }

  async trackerBridge(loginId: string, account: string, server: TrackerBridge, done: () => Promise<void>): Promise<void> {
    if (this.isActive(loginId)) return;
    const name: string = server === "atlassian" ? "Atlassian" : "Linear";
    await new Promise<void>((started, failed) => {
      void checkTrackerBridge(account, server, {
        interactive: true,
        onStart: (stop) => {
          this.trackerLogins.set(loginId, stop);
          this.progress({ loginId, text: `Connecting to ${name}…`, url: null, done: false, readsCode: false });
          started();
        },
        onAuthorize: (url) => this.progress({ loginId, text: `Complete ${name} sign-in in your browser.`, url, done: false, readsCode: false }),
      }).then(async () => {
        await done();
        this.trackerLogins.delete(loginId);
        this.progress({ loginId, text: `Connected to ${name}.`, url: null, done: true, readsCode: false });
      }).catch((error: unknown) => {
        failed(error);
        this.trackerLogins.delete(loginId);
        this.progress({ loginId, text: (error as Error).message, url: null, done: true, readsCode: false });
      });
    });
  }

  sendCode(loginId: string, code: string): void {
    const proc = this.active.get(loginId);
    if (!proc) throw new Error(`login ${loginId} is not running`);
    proc.stdin.write(`${code}\n`);
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.active.values()].map((p) => p.stop()));
    await Promise.all([...this.trackerLogins.values()].map((stop) => stop()));
    this.trackerLogins.clear();
  }

  private stream(loginId: string, proc: Proc, pattern: RegExp, done: (code: number | null) => Promise<string>, readsCode: boolean): void {
    this.active.set(loginId, proc);
    let url: string | null = null;
    const onLine = (line: string) => {
      url ??= pattern.exec(line)?.[0] ?? null;
      this.progress({ loginId, text: line, url, done: false, readsCode });
    };
    readLines(proc.stdout, onLine);
    readLines(proc.stderr, onLine);
    void proc.exited.then(async (exit) => {
      this.active.delete(loginId);
      const state = await done(exit.code).catch((e: unknown) => `check failed: ${(e as Error).message}`);
      this.progress({ loginId, text: `login ended (exit ${exit.code ?? exit.signal}); state: ${state}`, url, done: true, readsCode });
    });
  }
}
