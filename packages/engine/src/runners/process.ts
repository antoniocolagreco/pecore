import { spawn } from "node:child_process";
import { homedir, userInfo } from "node:os";
import type { Readable, Writable } from "node:stream";

export const appUser = userInfo().username;

export type Exit = { code: number | null; signal: string | null };

export type Proc = {
  stdin: Writable;
  stdout: Readable;
  stderr: Readable;
  pgid: number;
  exited: Promise<Exit>;
  stop(): Promise<void>;
};

export type SpawnParams = { argv: string[]; env: Record<string, string>; cwd: string };

export class SpawnError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "other",
  ) {
    super(message);
  }
}

const stopGraceMs = 5000;

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function signalGroup(pgid: number, signal: "TERM" | "KILL"): Promise<void> {
  try {
    process.kill(-pgid, `SIG${signal}`);
  } catch {
    return;
  }
}

async function groupAlive(pgid: number): Promise<boolean> {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export async function stopGroup(pgid: number): Promise<void> {
  await waitForHarnessIdle(pgid);
  await signalGroup(pgid, "TERM");
  const end = Date.now() + stopGraceMs;
  while (Date.now() < end && (await groupAlive(pgid))) await sleep(100);
  await waitForHarnessIdle(pgid);
  await signalGroup(pgid, "KILL");
  harnessDirs.delete(pgid);
}

type HarnessWatch = { configDir: string; home: string };

const harnessDirs = new Map<number, HarnessWatch>();

const busyTest = `find "$dir" -maxdepth 1 \\( -name '.oauth_refresh.lock*' -o -name '.claude.json.tmp*' -o -name '.credentials.json.tmp*' \\) -mmin -1 -print 2>/dev/null | grep -q . ||
  { [ -n "$watch_home" ] && find "$watch_home" -maxdepth 1 -name '.claude.json.tmp*' -mmin -1 -print 2>/dev/null | grep -q .; }`;

const idleScript = `dir="$1"
watch_home="$2"
[ -d "$dir" ] || [ -d "$watch_home" ] || exit 0
i=0
quiet=0
while [ "$i" -lt 16 ]; do
  if ${busyTest}; then quiet=0; else quiet=$((quiet+1)); fi
  [ "$quiet" -ge 2 ] && exit 0
  i=$((i+1))
  sleep 0.25
done
exit 0`;

export async function waitForHarnessIdle(pgid: number): Promise<void> {
  const watch: HarnessWatch | undefined = harnessDirs.get(pgid);
  if (!watch) return;
  await run({ argv: ["/bin/sh", "-c", idleScript, "sh", watch.configDir, watch.home], env: baseEnv(), cwd: "/", timeoutMs: 15_000 }).catch(() => undefined);
}

const killJobScript = `for p in /proc/[0-9]*; do
  env=$(tr '\\0' '\\n' < "$p/environ" 2>/dev/null) || continue
  printf '%s\\n' "$env" | grep -qx "PECORE_JOB_ID=$1" || continue
  dir=$(printf '%s\\n' "$env" | sed -n 's/^PECORE_HARNESS_WATCH_DIR=//p' | tail -n 1)
  [ -n "$dir" ] || dir=$(printf '%s\\n' "$env" | sed -n 's/^PECORE_HARNESS_CONFIG_DIR=//p' | tail -n 1)
  watch_home=$(printf '%s\\n' "$env" | sed -n 's/^PECORE_HARNESS_WATCH_HOME=//p' | tail -n 1)
  if [ -d "$dir" ] || [ -d "$watch_home" ]; then
    i=0
    quiet=0
    while [ "$i" -lt 16 ]; do
      if ${busyTest}; then quiet=0; else quiet=$((quiet+1)); fi
      [ "$quiet" -ge 2 ] && break
      i=$((i+1))
      sleep 0.25
    done
  fi
  kill -KILL "\${p#/proc/}" 2>/dev/null
done
exit 0`;

export async function killJobProcesses(jobId: string): Promise<void> {
  if (process.platform !== "linux") throw new Error("not supported on macOS yet");
  await run({ argv: ["/bin/sh", "-c", killJobScript, "sh", jobId], env: baseEnv(), cwd: "/", timeoutMs: 120_000 });
}

function makeStop(pgid: number, exited: Promise<Exit>): () => Promise<void> {
  let stopping: Promise<void> | null = null;
  return () => {
    stopping ??= (async () => {
      await waitForHarnessIdle(pgid);
      await signalGroup(pgid, "TERM");
      await Promise.race([exited, sleep(stopGraceMs)]);
      await waitForHarnessIdle(pgid);
      await signalGroup(pgid, "KILL");
      await exited;
    })();
    return stopping;
  };
}

function track(pgid: number, env: Record<string, string>, exited: Promise<Exit>): void {
  const configDir: string | undefined = env.PECORE_HARNESS_WATCH_DIR ?? env.PECORE_HARNESS_CONFIG_DIR;
  if (!configDir) return;
  const watch: HarnessWatch = { configDir, home: env.PECORE_HARNESS_WATCH_HOME ?? "" };
  harnessDirs.set(pgid, watch);
  void exited.then(async function forget(): Promise<void> {
    while (harnessDirs.get(pgid) === watch && (await groupAlive(pgid))) await sleep(stopGraceMs * 6);
    if (harnessDirs.get(pgid) === watch) harnessDirs.delete(pgid);
  });
}

export async function spawnAs(p: SpawnParams): Promise<Proc> {
  const child = spawn(p.argv[0]!, p.argv.slice(1), { cwd: p.cwd, env: p.env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
  const exited = new Promise<Exit>((resolve) => child.once("close", (code, signal) => resolve({ code, signal })));
  const failed = new Promise<never>((_, reject) =>
    child.once("error", (e: NodeJS.ErrnoException) => reject(new SpawnError(e.message, e.code === "ENOENT" ? "not_found" : "other"))),
  );
  await Promise.race([new Promise<void>((r) => child.once("spawn", () => r())), failed]);
  const pgid = child.pid!;
  track(pgid, p.env, exited);
  return { stdin: child.stdin, stdout: child.stdout, stderr: child.stderr, pgid, exited, stop: makeStop(pgid, exited) };
}

export type RunResult = Exit & { stdout: string; stderr: string; timedOut: boolean; truncated?: boolean };

export type RunParams = SpawnParams & { input?: string | Buffer; timeoutMs?: number; maxOutputBytes?: number; onStart?: (pgid: number) => void };

export async function run(p: RunParams): Promise<RunResult> {
  const proc = await spawnAs(p);
  p.onStart?.(proc.pgid);
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  let size = 0;
  let truncated = false;
  proc.stdout.on("data", (d: Buffer) => {
    if (truncated) return;
    const limit = p.maxOutputBytes;
    if (limit !== undefined && size + d.length > limit) {
      const remaining = Math.max(0, limit - size);
      if (remaining) out.push(d.subarray(0, remaining));
      size = limit;
      truncated = true;
      void proc.stop();
      return;
    }
    out.push(d);
    size += d.length;
  });
  proc.stderr.on("data", (d: Buffer) => err.push(typeof d === "string" ? Buffer.from(d) : d));
  proc.stdin.on("error", () => undefined);
  proc.stdin.end(p.input ?? "");
  let timedOut = false;
  const timer = p.timeoutMs === undefined ? null : setTimeout(() => ((timedOut = true), void proc.stop()), p.timeoutMs);
  const exit = await proc.exited;
  if (timer) clearTimeout(timer);
  return { ...exit, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8"), timedOut, ...(truncated ? { truncated: true } : {}) };
}

export function baseEnv(): Record<string, string> {
  return {
    HOME: process.env.HOME ?? homedir(),
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    LANG: process.env.LANG ?? "C.UTF-8",
  };
}
