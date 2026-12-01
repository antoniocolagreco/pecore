import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CommandNode } from "@pecore/schemas";
import { tempDir } from "../../test/tmp";
import { createLocalRepo } from "../workdir/repo";
import { addWorktree } from "../workdir/worktrees";
import { outcomeOutputs, pickOutcome, runCommandNode } from "./command";
import type { CommandRun } from "./command";
import { placeholderValues, repoOwnerAndName, substituteArgv } from "./placeholders";
import { readProbe } from "./probe";
import { appUser, baseEnv, killJobProcesses, run, spawnAs } from "./process";
import * as proc from "./process";

const u = appUser;

const node = (extra: object) =>
  CommandNode.parse({
    name: "check",
    description: "check",
    kind: "command",
    outcomes: ["passed", "failed"],
    failOutcomes: ["failed"],
    filesAccess: "read",
    outcomeRules: [
      { exitCode: 0, outcome: "passed" },
      { exitCode: "other", outcome: "failed" },
    ],
    timeoutSec: 30,
    ...extra,
  });

async function setup() {
  const project = await tempDir();
  const base = await createLocalRepo(join(project, "repo.git"), "main");
  const wd = await addWorktree(u, project, "J1", base);
  const nodeDir = join(project, "nodes");
  await mkdir(nodeDir);
  const ctx = (n: CommandRun["node"] & Pick<CommandNode, "outputs" | "outputRules">, extra: Partial<CommandRun> = {}): CommandRun => ({
    node: n,
    outputs: outcomeOutputs(n),
    nodeDir,
    params: {},
    user: u,
    workdir: wd,
    context: { job: { id: "J1", title: "Fix it", request: "Verify the job", branch: "factory/J1", base, oldBase: base, target: "main", commit: null }, ticketId: null, project: { repoDir: join(project, "repo.git"), repoUrl: null, baseBranch: "main" } },
    inputs: [],
    ...extra,
  });
  return { project, wd, nodeDir, ctx };
}

describe("process", () => {
  it("runs a command in its own process group and reads its output", async () => {
    const p = await spawnAs({ user: u, argv: ["/bin/sh", "-c", "ps -o pgid= -p $$; echo err >&2"], env: { PATH: "/usr/bin:/bin" }, cwd: "/" });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    await p.exited;
    expect(Number(out.trim())).toBe(p.pgid);
  });

  it("stops the whole group, children included", async () => {
    const p = await spawnAs({ user: u, argv: ["/bin/sh", "-c", "sleep 30 & sleep 30; wait"], env: { PATH: "/usr/bin:/bin" }, cwd: "/" });
    await new Promise((r) => setTimeout(r, 100));
    await p.stop();
    const left = await run({ user: u, argv: ["/bin/sh", "-c", `ps -o pid= -g ${p.pgid} || true`], env: { PATH: "/usr/bin:/bin" }, cwd: "/" });
    expect(left.stdout.trim()).toBe("");
  });

  it("waits for an OAuth refresh lock before stopping a harness process", async () => {
    const dir: string = await tempDir();
    const log: string = join(dir, "stop.log");
    const script: string = `trap 'printf term >> "$2"; exit 0' TERM
mkdir -p "$1"
: > "$1/.oauth_refresh.lock"
sleep 1
rm -f "$1/.oauth_refresh.lock"
sleep 30`;
    const p = await spawnAs({ user: u, argv: ["/bin/sh", "-c", script, "sh", dir, log], env: { PATH: "/usr/bin:/bin", PECORE_HARNESS_CONFIG_DIR: dir }, cwd: "/" });
    await new Promise((r) => setTimeout(r, 100));
    const started: number = Date.now();
    await p.stop();
    expect(Date.now() - started).toBeGreaterThanOrEqual(1_200);
    expect(await readFile(log, "utf8")).toBe("term");
  });

  it("waits for a Claude Code config write before stopping a harness process", async () => {
    const dir: string = await tempDir();
    const log: string = join(dir, "stop.log");
    const script: string = `trap 'printf term >> "$2"; exit 0' TERM
: > "$1/.claude.json.tmp.1.abc"
sleep 1
rm -f "$1/.claude.json.tmp.1.abc"
sleep 30`;
    const p = await spawnAs({ user: u, argv: ["/bin/sh", "-c", script, "sh", dir, log], env: { PATH: "/usr/bin:/bin", PECORE_HARNESS_CONFIG_DIR: dir }, cwd: "/" });
    await new Promise((r) => setTimeout(r, 100));
    const started: number = Date.now();
    await p.stop();
    expect(Date.now() - started).toBeGreaterThanOrEqual(1_200);
    expect(await readFile(log, "utf8")).toBe("term");
  });

  it("still waits for the harness login after the group leader has exited", async () => {
    const dir: string = await tempDir();
    const log: string = join(dir, "stop.log");
    const script: string = `(trap 'printf term >> "$2"; exit 0' TERM; : > "$1/.oauth_refresh.lock"; sleep 1; rm -f "$1/.oauth_refresh.lock"; sleep 30) </dev/null >/dev/null 2>&1 &
exit 0`;
    const p = await spawnAs({ user: u, argv: ["/bin/sh", "-c", script, "sh", dir, log], env: { PATH: "/usr/bin:/bin", PECORE_HARNESS_CONFIG_DIR: dir }, cwd: "/" });
    await p.exited;
    const started: number = Date.now();
    await proc.stopGroup(u, p.pgid);
    expect(Date.now() - started).toBeGreaterThanOrEqual(700);
    expect(await readFile(log, "utf8")).toBe("term");
  });

  it("times out", async () => {
    const r = await run({ user: u, argv: ["sleep", "10"], env: { PATH: "/usr/bin:/bin" }, cwd: "/", timeoutMs: 100 });
    expect(r.timedOut).toBe(true);
  });

  it("caps output bytes and stops the process group", async () => {
    const r = await run({ user: u, argv: ["/bin/sh", "-c", "head -c 500000 /dev/zero | tr '\\0' x"], env: { PATH: "/usr/bin:/bin" }, cwd: "/", maxOutputBytes: 1_000 });
    expect(r.truncated).toBe(true);
    expect(r.stdout).toHaveLength(1_000);
  });

  it("kills the processes that carry the job id, detached ones included, and leaves the user's own processes in the workdir (decision 16)", async () => {
    const wd = join(await tempDir(), "work", "J1");
    await mkdir(wd, { recursive: true });
    const marker = join(wd, "detached.pid");
    const job = await spawnAs({ user: u, argv: ["/bin/sh", "-c", `setsid sleep 30 & echo $! > ${marker}; wait`], env: { PATH: "/usr/bin:/bin", PECORE_JOB_ID: "J1" }, cwd: wd });
    const otherJob = await spawnAs({ user: u, argv: ["sleep", "30"], env: { PATH: "/usr/bin:/bin", PECORE_JOB_ID: "J10" }, cwd: wd });
    const userShell = await spawnAs({ user: u, argv: ["sleep", "30"], env: { PATH: "/usr/bin:/bin" }, cwd: wd });
    await new Promise((r) => setTimeout(r, 200));
    const detached = Number((await readFile(marker, "utf8")).trim());
    await killJobProcesses(u, "J1");
    expect((await job.exited).signal).toBe("SIGKILL");
    await new Promise((r) => setTimeout(r, 100));
    expect(() => process.kill(detached, 0)).toThrow();
    const alive = (p: typeof job) => Promise.race([p.exited.then(() => false), new Promise((r) => setTimeout(() => r(true), 200))]);
    expect(await alive(otherJob)).toBe(true);
    expect(await alive(userShell)).toBe(true);
    await otherJob.stop();
    await userShell.stop();
  });
});

describe("placeholders", () => {
  it("splits owner and name of GitHub and GitLab URLs", () => {
    expect(repoOwnerAndName("https://github.com/acme/app.git")).toEqual({ owner: "acme", name: "app" });
    expect(repoOwnerAndName("git@gitlab.com:group/sub/app.git")).toEqual({ owner: "group/sub", name: "app" });
  });

  it("substitutes into single arguments and refuses missing values", () => {
    const v = placeholderValues({ job: { id: "J", title: "t; rm -rf /", request: "Verify the job", branch: "b", base: "1", oldBase: "0", target: "main", commit: null }, ticketId: null, workdir: "/w", project: { repoDir: "/r", repoUrl: null, baseBranch: "develop" }, params: { suite: "unit" } });
    expect(substituteArgv(["echo", "{job.title}", "--suite={params.suite}"], v)).toEqual(["echo", "t; rm -rf /", "--suite=unit"]);
    expect(() => substituteArgv(["{job.commit}"], v)).toThrow("no value for placeholder {job.commit}");
  });
});

describe("outcome and probe rules", () => {
  it("picks the first matching outcome rule", () => {
    const rules = [
      { stdoutJson: "state", value: "MERGED", outcome: "merged" },
      { exitCode: 0, outcome: "open" },
    ] as const;
    expect(pickOutcome([...rules], { code: 0, stdout: '{"state":"MERGED"}' })).toBe("merged");
    expect(pickOutcome([...rules], { code: 0, stdout: "not json" })).toBe("open");
    expect(pickOutcome([...rules], { code: 1, stdout: "" })).toBe(null);
  });

  it("reads a probe: default rule and JSON rule", () => {
    expect(readProbe({ code: 0, stdout: "url\n", timedOut: false }, undefined)).toBe("done");
    expect(readProbe({ code: 0, stdout: "\n", timedOut: false }, undefined)).toBe("not_done");
    expect(readProbe({ code: 1, stdout: "", timedOut: false }, undefined)).toBe("unknown");
    const rule = { stdoutJson: "state", done: ["merged"], notDone: [] };
    expect(readProbe({ code: 0, stdout: '{"state":"merged"}', timedOut: false }, rule)).toBe("done");
    expect(readProbe({ code: 0, stdout: '{"state":"opened"}', timedOut: false }, rule)).toBe("not_done");
  });
});

describe("command nodes", () => {
  it("runs a command in the workdir and maps the exit code", async () => {
    const { wd, ctx } = await setup();
    await writeFile(join(wd, "ok"), "");
    expect(await runCommandNode(ctx(node({ script: "test -f ok" })))).toMatchObject({ kind: "completed", outcome: "passed" });
    expect(await runCommandNode(ctx(node({ script: "test -f nope" })))).toMatchObject({ kind: "completed", outcome: "failed" });
  });

  it("runs Files Access None in an empty folder without an account", async () => {
    const { ctx, wd } = await setup();
    await writeFile(join(wd, "marker"), "");
    const n = node({ filesAccess: "none", script: "test ! -e marker" });
    expect(await runCommandNode(ctx(n, { isolated: true }))).toMatchObject({ kind: "completed", outcome: "passed" });
    expect(await stat(join(wd, "marker"))).toBeTruthy();
  });

  it("creates and removes an isolated folder as the command user", async () => {
    const { ctx } = await setup();
    const directory: string = "/tmp/pecore-remote-isolated";
    const run = vi.spyOn(proc, "run").mockImplementation(async (p) => {
      if (p.argv[0] === "mktemp") return { stdout: `${directory}\n`, stderr: "", code: 0, signal: null, timedOut: false };
      return { stdout: "", stderr: "", code: 0, signal: null, timedOut: false };
    });
    try {
      const n = node({ filesAccess: "none", script: "true" });
      expect(await runCommandNode(ctx(n, { isolated: true, user: "nobody" }))).toMatchObject({ kind: "completed", outcome: "passed" });
      const home: string = (await baseEnv("nobody")).HOME!;
      expect(run.mock.calls[0]?.[0]).toMatchObject({ user: "nobody", argv: ["mktemp", "-d", expect.stringContaining(join(home, "pecore-remote-"))] });
      expect(run.mock.calls.at(-1)?.[0]).toMatchObject({ user: "nobody", argv: ["rm", "-rf", "--", directory] });
    } finally {
      run.mockRestore();
    }
  });

  it("runs an account command with Files Access Read in the workdir with its credentials", async () => {
    const { ctx, wd } = await setup();
    await writeFile(join(wd, "marker"), "");
    const n = node({ filesAccess: "read", script: 'test -f marker && test "$GH_TOKEN" = fixture-token' });
    expect(await runCommandNode(ctx(n, { remote: true, isolated: false, extraEnv: { GH_TOKEN: "fixture-token" } })))
      .toMatchObject({ kind: "completed", outcome: "passed" });
    expect(await readFile(join(wd, "marker"), "utf8")).toBe("");
  });

  it("feeds declared inputs as JSON to the probe and command without creating input files", async () => {
    const { ctx, wd } = await setup();
    const n: CommandNode = node({
      script: 'set -e; test -z "${PECORE_INPUTS_SPEC_PATH:-}"; printf "%s" "$PECORE_JOB_TITLE" > title.txt; cat',
      inputs: ["spec", "log", "diff"], optionalInputs: ["pull_request"], outputs: { passed: "log" }, outputRules: { passed: { file: "title.txt" } },
    });
    const input: CommandRun["inputs"] = [
      { type: "spec", content: '{"feature":"Test","scenarios":[{"name":"Example","given":["Input"],"when":"Run","then":["Output"]}]}' },
      { type: "log", content: 'first\n"second"\n' },
      { type: "diff", content: "+change\n" },
    ];
    const run: CommandRun = ctx(n, { inputs: input, remote: true });
    run.node = { ...n, probe: ["/bin/sh", "-c", `jq -e 'has("spec")' >/dev/null`] };
    const r = await runCommandNode(run);
    expect(r).toMatchObject({ kind: "completed", outcome: "passed", outputs: [{ type: "log", content: "Fix it" }] });
    expect(r.log).toContain(JSON.stringify({ spec: { feature: "Test", scenarios: [{ name: "Example", given: ["Input"], when: "Run", then: ["Output"] }] }, log: 'first\n"second"\n', diff: "+change\n", job: { title: "Fix it", request: "Verify the job" } }));
    await expect(stat(join(wd, ".pecore", "inputs"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("passes placeholder values as environment data, never as script text", async () => {
    const { ctx, wd } = await setup();
    await writeFile(join(wd, "x"), "");
    const n = node({
      script: 'printf "%s" "$PECORE_PARAMS_DIR"',
      outputs: { passed: "log" }, outputRules: { passed: { stdoutLastLine: "log" } },
    });
    const r = await runCommandNode(ctx(n, { params: { dir: "; rm -rf x" } }));
    expect(r).toMatchObject({ kind: "completed", outcome: "passed", outputs: [{ type: "log", content: "; rm -rf x" }] });
    expect(await readFile(join(wd, "x"), "utf8")).toBe("");
  });

  it("reads only the output of the outcome it reached", async () => {
    const { ctx } = await setup();
    const n = node({ script: 'echo "https://x/pr/1"; exit "$PECORE_PARAMS_CODE"', outputs: { passed: "pull_request" }, outputRules: { passed: { stdoutLastLine: "url" } } });
    expect(await runCommandNode(ctx(n, { params: { code: "0" } }))).toMatchObject({ outcome: "passed", outputs: [{ type: "pull_request", content: '{"url":"https://x/pr/1"}' }] });
    expect(await runCommandNode(ctx(n, { params: { code: "1" } }))).toMatchObject({ outcome: "failed", outputs: [] });
  });

  it("reports timeout and a missing command", async () => {
    const { ctx } = await setup();
    expect(await runCommandNode(ctx(node({ script: "sleep 5", timeoutSec: 1 })))).toMatchObject({ kind: "failed", reason: "TIMEOUT" });
    expect(await runCommandNode(ctx(node({ script: "pecore-no-such-command" })))).toMatchObject({ kind: "failed", reason: "COMMAND_NOT_FOUND" });
  });

  it("skips the command when the probe says done, waits when it cannot tell", async () => {
    const { project, ctx } = await setup();
    const marker = join(project, "ran");
    const n = (probe: string[]): CommandRun["node"] & Pick<CommandNode, "outputs" | "outputRules"> => ({
      ...node({ script: `touch '${marker}'`, outputs: { passed: "pull_request" }, outputRules: { passed: { stdoutLastLine: "url" } } }), probe,
    });
    expect(await runCommandNode(ctx(n(["echo", "https://x/pr/1"])))).toMatchObject({ kind: "completed", outcome: "passed", fromProbe: true, outputs: [{ type: "pull_request", content: '{"url":"https://x/pr/1"}' }] });
    expect(await runCommandNode(ctx(n(["false"])))).toMatchObject({ kind: "waiting", reason: "network" });
    await expect(readFile(marker)).rejects.toThrow();
    expect(await runCommandNode(ctx(n(["true"])))).toMatchObject({ kind: "completed", fromProbe: false });
    expect(await readFile(marker, "utf8")).toBe("");
  });

  it("distinguishes missing tools, expired login, network loss and permanent repository errors", async () => {
    const { ctx } = await setup();
    const template: CommandNode = node({ script: "true" });
    const missing: CommandRun = ctx({ ...template, probe: ["pecore-no-such-command"] }, { remote: true });
    await expect(runCommandNode(missing)).resolves.toMatchObject({ kind: "failed", reason: "COMMAND_NOT_FOUND" });
    const denied: CommandRun = ctx({ ...template, probe: ["/bin/sh", "-c", "echo 'HTTP 403: Forbidden' >&2; exit 1"] }, { remote: true });
    await expect(runCommandNode(denied)).resolves.toMatchObject({ kind: "failed", reason: "HARNESS_ERROR" });

    const action: CommandRun = ctx({ ...template, probe: ["true"] }, { remote: true, inlineScript: "echo 'Could not resolve host: example.com' >&2; exit 128" });
    await expect(runCommandNode(action)).resolves.toMatchObject({ kind: "waiting", reason: "network" });
    await expect(runCommandNode({ ...action, inlineScript: "echo 'HTTP 401: Unauthorized' >&2; exit 1" })).resolves.toMatchObject({ kind: "waiting", reason: "auth" });
    await expect(runCommandNode({ ...action, inlineScript: "exit 1" })).resolves.toMatchObject({ kind: "completed", outcome: "failed" });
  });

  it("redacts repository credentials from probe and action output before recording it", async () => {
    const { ctx } = await setup();
    const token: string = "fixture-github-token";
    const effects: unknown[] = [];
    const template: CommandNode = node({ script: "true", outputs: { passed: "log" }, outputRules: { passed: { stdoutLastLine: "log" } } });
    const run: CommandRun = ctx({ ...template, probe: ["/bin/sh", "-c", 'printf "%s\\n" "$GH_TOKEN" >&2'] }, {
      remote: true, extraEnv: { GH_TOKEN: token }, inlineScript: 'printf "%s\\n" "$GH_TOKEN"',
      effect: { requested: (hash) => effects.push(hash), done: (_ok, result) => effects.push(result) },
    });
    const result = await runCommandNode(run);
    expect(result).toMatchObject({ kind: "completed", outputs: [{ type: "log", content: "[redacted]" }] });
    expect(result.log).toContain("[redacted]");
    expect(result.log).not.toContain(token);
    expect(effects).toEqual([expect.stringMatching(/^[a-f0-9]{64}$/), { code: 0 }]);
  });

  it("registers the repository probe for cancellation and skips the action after Stop", async () => {
    const { ctx } = await setup();
    const processes: number[] = [];
    const template: CommandNode = node({ script: "true" });
    const run: CommandRun = ctx({ ...template, probe: ["true"] }, {
      remote: true, inlineScript: "exit 91", onStart: (pid) => processes.push(pid), stopping: () => processes.length > 0,
    });
    await expect(runCommandNode(run)).resolves.toMatchObject({ kind: "failed", reason: "PROCESS_KILLED" });
    expect(processes).toHaveLength(1);
  });
});

