import { execFile } from "node:child_process";
import { cp, lstat, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { apiClient, Node } from "@pecore/schemas";
import type { NodeTestView } from "@pecore/schemas";
import { setTestConfiguration } from "../../test/configuration";
import { shippedTemplates, tempDir } from "../../test/tmp";
import { handlers } from "../api/handlers";
import { startApi } from "../api/server";
import { Engine } from "../main";
import { gitWork, gitWorkResult } from "../workdir/git-as";

const execFileP = promisify(execFile);
const fakeAgent = fileURLToPath(new URL("../../../agents/test/fake-agent/agent.mjs", import.meta.url));
const opencodeConnector = fileURLToPath(new URL("../../../app/resources/connectors/opencode.json", import.meta.url));
const shippedProject = join(shippedTemplates, "..", "test-project");
const generatedSampleEntries = new Set(["node_modules", "target", "coverage", "dist", ".pytest_cache", "__pycache__", ".ruff_cache", ".mypy_cache", ".venv", ".biome", ".eslintcache"]);

function providerList(ids: string[]): Record<string, unknown> {
  return {
    command: ["/bin/sh", "-c", `printf '%s\\n' '${JSON.stringify(ids.map((id) => ({ id, name: id })))}'`],
    path: null,
    defaultPath: null,
    pattern: null,
  };
}

const init = [{ expect: "initialize" }, { send: { jsonrpc: "2.0", id: "$id", result: { protocolVersion: 1, agentCapabilities: { loadSession: false, sessionCapabilities: { resume: {} } } } } }];
const session = [{ expect: "session/new" }, { send: { jsonrpc: "2.0", id: "$id", result: { sessionId: "S1" } } }];
const prompt = { expect: "session/prompt" };
const answer = (value: object) => ({
  send: { jsonrpc: "2.0", method: "session/update", params: { sessionId: "S1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: JSON.stringify(value) } } } },
});
const usageAnswer = { send: { jsonrpc: "2.0", id: "$id", result: { stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 20, cachedReadTokens: 0, cachedWriteTokens: 0 } } } };

async function setup(agent = false, opts: {
  sampleLink?: boolean; existingLink?: boolean; missingSample?: boolean; shippedSample?: boolean; upstream?: boolean; dependencies?: boolean;
  connector?: Record<string, unknown>; model?: string; models?: string[]; effort?: string | null; steps?: object[];
} = {}) {
  const root = await tempDir();
  const home = join(root, "home");
  const templates = join(root, "templates");
  const project = join(root, "sample-source");
  const source = join(project, "sample");
  const sampleProject = opts.sampleLink ? join(root, "test-project") : project;
  await cp(shippedTemplates, templates, { recursive: true });
  if (!opts.missingSample) {
    await mkdir(source, { recursive: true });
    if (opts.shippedSample) {
      await cp(join(shippedProject, "sample"), source, {
        recursive: true, dereference: true,
        filter: (path) => {
          const name = basename(path);
          return !generatedSampleEntries.has(name) && !name.endsWith(".tsbuildinfo");
        },
      });
      if (opts.upstream) await cp(join(shippedProject, "upstream"), join(project, "upstream"), { recursive: true, dereference: true });
    } else {
      await writeFile(join(source, "README.md"), "Sample project\n");
      await writeFile(join(source, "hello.txt"), "hello\n");
      if (opts.upstream) {
        await writeFile(join(source, "greeting.txt"), "Hello\n");
        await mkdir(join(project, "upstream"), { recursive: true });
        await writeFile(join(project, "upstream", "greeting.txt"), "Hi\n");
      }
      if (opts.dependencies) {
        await writeFile(join(source, ".gitignore"), "node_modules/\n");
        await writeFile(join(source, "package.json"), "{\"name\":\"sample\",\"private\":true}\n");
        await writeFile(join(source, "package-lock.json"), "{\"name\":\"sample\",\"lockfileVersion\":3}\n");
      }
    }
    if (opts.sampleLink) await symlink(project, sampleProject);
    if (opts.existingLink) {
      await mkdir(home, { recursive: true });
      await symlink(source, join(home, "test"));
    }
  }
  let agents;
  if (agent) {
    const connectors = join(root, "connectors");
    await mkdir(connectors);
    const script = join(root, "agent.jsonl");
    await writeFile(script, (opts.steps ?? [
      ...init, ...session, prompt,
      { write: { path: "agent.txt", content: "written by the agent\n" } },
      answer({ outcome: "approved", output: { baseSha: "0".repeat(40), reviews: [], riskSnippets: [] } }),
      usageAnswer,
    ]).map((step) => JSON.stringify(step)).join("\n") + "\n");
    const connector: Record<string, unknown> = opts.connector ?? {};
    const connectorName: string = typeof connector.name === "string" ? connector.name : "fake";
    const listed: string = (opts.models ?? [opts.model ?? "m1"]).map((value) => `'${value.replaceAll("'", "'\\''")}'`).join(" ");
    await writeFile(join(connectors, `${connectorName}.json`), JSON.stringify({
      ...connector,
      name: connectorName,
      title: typeof connector.title === "string" ? connector.title : "Fake",
      kind: "native",
      harness: { program: "node", versionArgs: ["--version"], versionRange: ">=18.0.0" },
      command: ["{harnessPath}", fakeAgent],
      env: { FAKE_AGENT_SCRIPT: script, ...(connector.env as Record<string, string> | undefined) },
      reader: typeof connector.reader === "string" ? connector.reader : "claude-code",
      loginCheck: { kind: "models", source: "command", command: ["/bin/sh", "-c", `printf '%s\\n' ${listed}`], pattern: "^\\S+$" },
    }));
    await mkdir(home, { recursive: true });
    await setTestConfiguration(home, "accounts", { accounts: [{ id: connectorName, kind: "model", provider: "fakeco", connector: connectorName, login: "subscription" }] });
    await setTestConfiguration(home, "agents", { agents: [{
      id: "agent-default", kind: "agent", name: "Default Agent", color: "purple",
      model: { account: connectorName, model: opts.model ?? "m1", effort: opts.effort ?? null }, compaction: { auto: 131_072, max: 262_144 },
    }] });
    agents = { connectorsDir: connectors, adaptersDir: join(root, "adapters"), adapters: {} };
  }
  const engine = await Engine.start({ home, templates, sampleProject, ...(agents ? { agents, checkLogins: false } : {}) });
  const api = await startApi(engine, { handlers: handlers("0.0.0-test"), validateResponses: true });
  const call = apiClient({ port: api.port, token: api.token });
  const close = async () => {
    await api.close();
    await engine.shutdown();
  };
  return { root, home, source, sampleProject, engine, call, close };
}

async function until<T>(fn: () => Promise<T | undefined | false> | T | undefined | false, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function finished(call: ReturnType<typeof apiClient>, id: string): Promise<NodeTestView> {
  return until(async () => {
    const view = await call("getNodeTest", { params: { id } });
    return view.state === "running" ? undefined : view;
  });
}

async function shippedNode(name: string): Promise<Node> {
  return Node.parse(JSON.parse(await readFile(join(shippedTemplates, "nodes", `${name}.json`), "utf8")));
}

async function fakeTool(root: string, name: string, body: string): Promise<void> {
  const bin: string = join(root, "bin");
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  vi.stubEnv("PATH", `${bin}:${process.env.PATH ?? ""}`);
}

async function fakeNpm(root: string, body: string): Promise<void> {
  await fakeTool(root, "npm", body);
}

async function shippedSampleSetup(): Promise<Awaited<ReturnType<typeof setup>>> {
  const result = await setup(false, { shippedSample: true });
  await fakeTool(result.root, "npm", "mkdir -p node_modules");
  return result;
}

async function runShipped(call: ReturnType<typeof apiClient>, name: string): Promise<NodeTestView> {
  const { id } = await call("runNodeTest", { body: { node: await shippedNode(name), inputs: {}, sidecars: {} } });
  return finished(call, id);
}

async function expectShippedSample(home: string): Promise<void> {
  const folder: string = join(home, "test", "repo");
  expect(await readFile(join(folder, "src", "greeting.py"), "utf8")).toContain("def greeting");
  expect(await readFile(join(folder, "src", "greeting_test.py"), "utf8")).toContain("class GreetingTest");
  expect(await readFile(join(folder, "pyproject.toml"), "utf8")).toContain("[tool.mypy]");
  expect(await readFile(join(folder, "pyproject.toml"), "utf8")).not.toContain("files =");
  expect(await readFile(join(folder, "biome.json"), "utf8")).toContain("\"formatter\"");
}

function vitestStub(report: string, code: number): string {
  return [
    'case "$*" in *--version*) exit 0 ;; esac',
    'report=""',
    'for arg in "$@"; do',
    '  case "$arg" in',
    '    --outputFile=*) report="${arg#--outputFile=}" ;;',
    '  esac',
    'done',
    '[ -n "$report" ] || exit 1',
    `printf '%s\\n' '${report}' > "$report"`,
    `exit ${code}`,
  ].join("\n");
}

function pytestStub(xml: string, code: number): string {
  return [
    'case "$1" in --version) exit 0 ;; esac',
    'report=""',
    'for arg in "$@"; do case "$arg" in --junitxml=*) report="${arg#--junitxml=}" ;; esac; done',
    '[ -n "$report" ] || exit 1',
    `printf '%s\\n' '${xml}' > "$report"`,
    `exit ${code}`,
  ].join("\n");
}

function cargoStub(noRunCode: number, output: string, code: number): string {
  return [
    '[ "$1" = "test" ] || exit 0',
    `[ "$2" = "--no-run" ] && exit ${noRunCode}`,
    `printf '%s\\n' '${output}'`,
    `exit ${code}`,
  ].join("\n");
}

const command = (extra: object = {}) => Node.parse({
  name: "write", description: "Write a file", kind: "command",
  script: "printf 'changed\n' > hello.txt",
  outcomes: ["success"], filesAccess: "write", timeoutSec: 30,
  outcomeRules: [{ exitCode: 0, outcome: "success" }],
  ...extra,
});

const human = Node.parse({
  name: "decide", description: "Ask the user", kind: "human", interface: "decision",
  outcomes: ["yes", "no"], outputs: { yes: "feedback" },
  params: { type: "object", properties: { question: { type: "string", minLength: 1, default: "Continue?" } }, required: ["question"] },
});

const review = Node.parse({
  name: "review", description: "Review the change", kind: "human", interface: "code-review",
  outcomes: ["approved", "changes_requested", "rejected"], outputs: { approved: "code_review", changes_requested: "code_review", rejected: "code_review" },
  params: { type: "object", properties: { question: { type: "string", default: "Not the review text" } } },
});

async function expectMypyConfig(files: readonly (readonly [string, string])[], expected: "" | "."): Promise<void> {
  const { root, home, call, close } = await shippedSampleSetup();
  try {
    const prepare = await call("runNodeTest", { body: { node: command({ name: "prepare", script: "true" }), inputs: {}, sidecars: {} } });
    expect((await finished(call, prepare.id)).state).toBe("completed");
    const folder: string = join(home, "test", "repo");
    await rm(join(folder, "pyproject.toml"));
    for (const [name, content] of files) await writeFile(join(folder, name), content);
    await fakeTool(root, "mypy", expected === "." ? '[ "$#" -eq 1 ] && [ "$1" = "." ] || exit 2' : '[ "$#" -eq 0 ] || exit 2');
    expect(await runShipped(call, "mypy")).toMatchObject({ state: "completed", outcome: "success" });
  } finally {
    vi.unstubAllEnvs();
    await close();
  }
}

describe("node tests", { timeout: 15_000 }, () => {
  it("shows pending from one Command check", async () => {
    const { call, close } = await setup();
    try {
      const node: Node = command({
        script: "echo checked >> hello.txt; exit 3",
        outcomeRules: [{ exitCode: 3, outcome: "pending" }],
        wait: { intervalSec: 30, timeoutSec: 60 },
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } });
      const result: NodeTestView = await finished(call, id);
      expect(result).toMatchObject({ state: "completed", outcome: "pending" });
      expect(result.diff?.match(/^\+checked$/gm)).toEqual(["+checked"]);
    } finally {
      await close();
    }
  });

  it("shows pending from one Agent check", async () => {
    const { call, close } = await setup(true, { steps: [...init, ...session, prompt, answer({ outcome: "pending" }), usageAnswer] });
    try {
      const node: Node = Node.parse({
        name: "poll", description: "Check readiness", kind: "agent", prompt: "poll.md",
        outcomes: ["success"], filesAccess: "read", timeoutSec: 60, agent: { tier: "standard" },
        wait: { intervalSec: 600, timeoutSec: 1800 },
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: { "poll.md": "Check for readiness." } } });
      expect(await finished(call, id)).toMatchObject({ state: "completed", outcome: "pending" });
    } finally {
      await close();
    }
  });

  it("runs a command, keeps its changes between runs and resets the folder", async () => {
    const { call, close, source } = await setup();
    try {
      const { id } = await call("runNodeTest", { body: { node: command(), inputs: {}, sidecars: {} } });
      const first = await finished(call, id);
      expect(first).toMatchObject({ state: "completed", outcome: "success", failureReason: null });
      expect(first.files).toEqual([{ status: "M", path: "hello.txt" }]);
      expect(first.diff).toContain("+changed");
      const result = await call("getLog", { params: { id }, query: { view: "raw" } });
      expect(result.view).toBe("raw");
      expect(result.view === "raw" && result.lines.some((line) => JSON.stringify(line).includes("exit: 0"))).toBe(true);

      const second = await call("runNodeTest", { body: { node: command({ name: "read", script: "cat hello.txt" }), inputs: {}, sidecars: {} } });
      const view = await finished(call, second.id);
      const log = await call("getLog", { params: { id: second.id }, query: { view: "events" } });
      expect(view.state).toBe("completed");
      expect(log).toMatchObject({ view: "events", events: [{ type: "output", text: expect.stringContaining("changed") }] });

      await call("resetNodeTests");
      expect(await readFile(join(source, "hello.txt"), "utf8")).toBe("hello\n");
      await expect(call("getNodeTest", { params: { id } })).rejects.toMatchObject({ status: 404 });
      const restored = await call("runNodeTest", { body: { node: command({ name: "read", script: "cat hello.txt" }), inputs: {}, sidecars: {} } });
      await finished(call, restored.id);
      const restoredLog = await call("getLog", { params: { id: restored.id }, query: { view: "events" } });
      expect(restoredLog).toMatchObject({ view: "events", events: [{ type: "output", text: expect.stringContaining("hello") }] });
    } finally {
      await close();
    }
  });

  it("runs a new Command node written as one script", async () => {
    const { root, home, call, close } = await setup();
    const bin = join(root, "bin");
    await mkdir(bin);
    await writeFile(join(bin, "npx"), '#!/bin/sh\nprintf "%s" "$*" > npx.txt\n', { mode: 0o755 });
    vi.stubEnv("PATH", `${bin}:${process.env.PATH ?? ""}`);
    try {
      const node = Node.parse({
        name: "lint", description: "Run ESLint", kind: "command", script: "npx eslint .", filesAccess: "write", timeoutSec: 30,
        outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } });
      expect(await finished(call, id)).toMatchObject({ state: "completed", outcome: "success" });
      expect(await readFile(join(home, "test", "repo", "npx.txt"), "utf8")).toBe("eslint .");
    } finally {
      vi.unstubAllEnvs();
      await close();
    }
  });

  it("runs a shipped Command node with its parameter passed as data", async () => {
    const { root, home, call, close } = await setup();
    const args: string = join(root, "npx-args.txt");
    const bin: string = join(root, "bin");
    await mkdir(bin);
    await writeFile(join(bin, "npx"), `#!/bin/sh\nprintf '%s\\n' "$@" > '${args}'\n`, { mode: 0o755 });
    vi.stubEnv("PATH", `${bin}:${process.env.PATH ?? ""}`);
    try {
      const plant = await call("runNodeTest", { body: { node: command({ name: "plant", script: "printf 'keep' > x" }), inputs: {}, sidecars: {} } });
      expect((await finished(call, plant.id)).state).toBe("completed");
      const vitest: Node = await shippedNode("vitest");
      const node = Node.parse({
        ...vitest,
        params: { type: "object", properties: { suite: { type: "string", default: "unit; rm -rf x" } } },
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } });
      expect(await finished(call, id)).toMatchObject({ state: "completed", outcome: "success" });
      expect((await readFile(args, "utf8")).trimEnd().split("\n")).toEqual(["--no-install", "vitest", "run", "--project", "unit; rm -rf x"]);
      expect(await readFile(join(home, "test", "repo", "x"), "utf8")).toBe("keep");
    } finally {
      vi.unstubAllEnvs();
      await close();
    }
  });

  it.each([
    ["biome-check", "npx"],
    ["prettier-check", "npx"],
    ["ruff-check", "ruff"],
    ["ruff-format-check", "ruff"],
    ["mypy", "mypy"],
    ["pytest", "pytest"],
    ["cargo-fmt-check", "cargo"],
  ] as const)("runs %s on the shipped sample and reports its failure", async (name, tool) => {
    const { root, home, call, close } = await shippedSampleSetup();
    try {
      await fakeTool(root, tool, "exit 0");
      expect(await runShipped(call, name)).toMatchObject({ state: "completed", outcome: "success" });
      await expectShippedSample(home);
      await fakeTool(root, tool, "exit 1");
      expect(await runShipped(call, name)).toMatchObject({ state: "completed", outcome: "failure" });
    } finally {
      vi.unstubAllEnvs();
      await close();
    }
  }, 30_000);

  it("runs Vitest Fails only when at least one test fails", async () => {
    const { root, home, call, close } = await shippedSampleSetup();
    const failed = JSON.stringify({ numTotalTests: 2, numFailedTests: 1, testResults: [{ status: "failed", assertionResults: [{ status: "failed", title: "fails when broken", ancestorTitles: ["greeting"], failureMessages: ["AssertionError: expected 1 to be 2"] }] }] });
    const passed = JSON.stringify({ numTotalTests: 1, numFailedTests: 0, testResults: [{ status: "passed", assertionResults: [{ status: "passed" }] }] });
    const none = JSON.stringify({ numTotalTests: 0, numFailedTests: 0, testResults: [] });
    const transform = JSON.stringify({ numTotalTests: 1, numFailedTests: 0, testResults: [{ status: "failed", assertionResults: [], message: "Transform failed" }] });
    const both = JSON.stringify({ numTotalTests: 2, numFailedTests: 1, testResults: [{ status: "failed", assertionResults: [{ status: "failed" }] }, { status: "failed", assertionResults: [] }] });
    try {
      await fakeTool(root, "npx", vitestStub(failed, 1));
      const failing = await runShipped(call, "vitest-fails");
      expect(failing).toMatchObject({ state: "completed", outcome: "success" });
      const log = JSON.stringify(await call("getLog", { params: { id: failing.id }, query: { view: "events" } }));
      expect(log).toContain("FAIL greeting fails when broken");
      expect(log).toContain("AssertionError: expected 1 to be 2");
      await expectShippedSample(home);
      await fakeTool(root, "npx", vitestStub(passed, 0));
      const passing = await runShipped(call, "vitest-fails");
      expect(passing).toMatchObject({ state: "completed", outcome: "failure" });
      const passLog = JSON.stringify(await call("getLog", { params: { id: passing.id }, query: { view: "events" } }));
      expect(passLog).toContain("Tests: 1 total, 0 failed");
      await fakeTool(root, "npx", vitestStub(none, 1));
      const noneRun = await runShipped(call, "vitest-fails");
      expect(noneRun).toMatchObject({ state: "completed", outcome: "failure" });
      const noneLog = JSON.stringify(await call("getLog", { params: { id: noneRun.id }, query: { view: "events" } }));
      expect(noneLog).toContain("Tests: 0 total, 0 failed");
      await fakeTool(root, "npx", vitestStub(transform, 1));
      const transformRun = await runShipped(call, "vitest-fails");
      expect(transformRun).toMatchObject({ state: "completed", outcome: "failure" });
      const transformLog = JSON.stringify(await call("getLog", { params: { id: transformRun.id }, query: { view: "events" } }));
      expect(transformLog).toContain("Tests: 1 total, 0 failed");
      expect(transformLog).toContain("Transform failed");
      await fakeTool(root, "npx", vitestStub(both, 1));
      const bothRun = await runShipped(call, "vitest-fails");
      expect(bothRun).toMatchObject({ state: "completed", outcome: "failure" });
      const bothLog = JSON.stringify(await call("getLog", { params: { id: bothRun.id }, query: { view: "events" } }));
      expect(bothLog).toContain("Tests: 2 total, 1 failed");
      expect(bothLog).toContain("A test suite failed without a failing test");
      expect(bothLog).toContain("FAIL");
    } finally {
      vi.unstubAllEnvs();
      await close();
    }
  }, 30_000);

  it("runs Pytest Fails only when at least one test fails", async () => {
    const { root, home, call, close } = await shippedSampleSetup();
    const failed = '<testsuites><testsuite failures="1"><testcase><failure message="assert False"/></testcase></testsuite></testsuites>';
    const passed = '<testsuites><testsuite failures="0"><testcase/></testsuite></testsuites>';
    const none = '<testsuites><testsuite failures="0" tests="0"/></testsuites>';
    const broken = '<testsuites><testsuite errors="1"><testcase><error message="SyntaxError"/></testcase></testsuite></testsuites>';
    try {
      await fakeTool(root, "pytest", pytestStub(failed, 1));
      expect(await runShipped(call, "pytest-fails")).toMatchObject({ state: "completed", outcome: "success" });
      await expectShippedSample(home);
      await fakeTool(root, "pytest", pytestStub(passed, 0));
      expect(await runShipped(call, "pytest-fails")).toMatchObject({ state: "completed", outcome: "failure" });
      await fakeTool(root, "pytest", pytestStub(none, 5));
      expect(await runShipped(call, "pytest-fails")).toMatchObject({ state: "completed", outcome: "failure" });
      await fakeTool(root, "pytest", pytestStub(broken, 2));
      expect(await runShipped(call, "pytest-fails")).toMatchObject({ state: "completed", outcome: "failure" });
    } finally {
      vi.unstubAllEnvs();
      await close();
    }
  }, 30_000);

  it("runs Cargo Tests Fail only when at least one test fails", async () => {
    const { root, home, call, close } = await shippedSampleSetup();
    const failedOutput = "test tests::adds_two_numbers ... FAILED\nassertion `left == right` failed\n  left: 5\n right: 4\ntest result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out";
    try {
      await fakeTool(root, "cargo", cargoStub(0, failedOutput, 101));
      const failing = await runShipped(call, "cargo-tests-fail");
      expect(failing).toMatchObject({ state: "completed", outcome: "success" });
      const log = JSON.stringify(await call("getLog", { params: { id: failing.id }, query: { view: "events" } }));
      expect(log).toContain("test tests::adds_two_numbers ... FAILED");
      expect(log).toContain("assertion `left == right` failed");
      await expectShippedSample(home);
      await fakeTool(root, "cargo", cargoStub(0, "test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out", 0));
      const passing = await runShipped(call, "cargo-tests-fail");
      expect(passing).toMatchObject({ state: "completed", outcome: "failure" });
      const passLog = JSON.stringify(await call("getLog", { params: { id: passing.id }, query: { view: "events" } }));
      expect(passLog).toContain("test result: ok. 1 passed; 0 failed");
      await fakeTool(root, "cargo", cargoStub(0, "test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out", 0));
      expect(await runShipped(call, "cargo-tests-fail")).toMatchObject({ state: "completed", outcome: "failure" });
      await fakeTool(root, "cargo", cargoStub(101, "error: could not compile `pecore-sample`", 101));
      expect(await runShipped(call, "cargo-tests-fail")).toMatchObject({ state: "completed", outcome: "failure" });
      await fakeTool(root, "cargo", cargoStub(0, "error: could not execute process", 101));
      expect(await runShipped(call, "cargo-tests-fail")).toMatchObject({ state: "completed", outcome: "failure" });
    } finally {
      vi.unstubAllEnvs();
      await close();
    }
  }, 30_000);

  it("runs Mypy with a path when the project has no mypy config", async () => {
    const { root, home, call, close } = await shippedSampleSetup();
    try {
      await fakeTool(root, "mypy", '[ "$#" -eq 1 ] && [ "$1" = "." ] || exit 2');
      expect(await runShipped(call, "mypy")).toMatchObject({ state: "completed", outcome: "success" });
      await rm(join(home, "test", "repo", "pyproject.toml"));
      expect(await runShipped(call, "mypy")).toMatchObject({ state: "completed", outcome: "success" });
    } finally {
      vi.unstubAllEnvs();
      await close();
    }
  }, 30_000);

  it.each([
    ["honours pyproject.toml files", [["pyproject.toml", "[tool.mypy]\nfiles = [\"src\"]\n"]], ""],
    ["accepts spaces in the [tool.mypy] header", [["pyproject.toml", "[ tool.mypy ]\nfiles = [\"src\"]\n"]], ""],
    ["accepts a dotted tool.mypy.files key", [["pyproject.toml", "tool.mypy.files = [\"src\"]\n"]], ""],
    ["accepts a quoted files key", [["pyproject.toml", "[tool.mypy]\n\"files\" = [\"src\"]\n"]], ""],
    ["accepts a multi-line files array", [["pyproject.toml", "[tool.mypy]\nfiles = [\n  \"src\",\n]\n"]], ""],
    ["accepts a hash inside a files path", [["pyproject.toml", "[tool.mypy]\nfiles = [\"src/a#b.py\"]\n"]], ""],
    ["accepts brackets inside a multi-line files path", [["pyproject.toml", "[tool.mypy]\nfiles = [\n  \"src[x.py\",\n]\n"]], ""],
    ["accepts CRLF configs", [["pyproject.toml", "[tool.mypy]\r\nfiles = [\"src\"]\r\n"]], ""],
    ["falls back when [tool.mypy] has no files", [["pyproject.toml", "[tool.mypy]\nstrict = true\n"]], "."],
    ["ignores files in another section", [["pyproject.toml", "[tool.ruff]\nfiles = [\"src\"]\n"]], "."],
    ["falls back for an empty files array", [["pyproject.toml", "[tool.mypy]\nfiles = []\n"]], "."],
    ["falls back for a multi-line empty files array", [["pyproject.toml", "[tool.mypy]\nfiles = [\n]\n"]], "."],
    ["falls back for an empty files string", [["pyproject.toml", "[tool.mypy]\nfiles = \"\"\n"]], "."],
    ["honours mypy.ini files", [["mypy.ini", "[mypy]\nfiles = src\n"]], ""],
    ["honours .mypy.ini files", [[".mypy.ini", "[mypy]\nfiles = src\n"]], ""],
    ["honours setup.cfg files", [["setup.cfg", "[mypy]\nfiles = src\n"]], ""],
    ["gives mypy.ini precedence over pyproject.toml", [["mypy.ini", "[mypy]\nstrict = true\n"], ["pyproject.toml", "[tool.mypy]\nfiles = [\"tests\"]\n"]], "."],
  ] as const)("%s", async (_case, files, expected) => {
    await expectMypyConfig(files, expected);
  }, 30_000);

  it("resets after a commit and a deleted file", async () => {
    const { call, close } = await setup();
    try {
      const node = command({
        name: "commit", filesAccess: "write",
        script: "printf 'changed\n' > hello.txt && git add -A && git commit -q -m change && rm README.md",
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } });
      expect((await finished(call, id)).state).toBe("completed");
      await call("resetNodeTests");
      const { id: read } = await call("runNodeTest", { body: { node: command({ name: "read", script: "cat README.md" }), inputs: {}, sidecars: {} } });
      const view = await finished(call, read);
      const log = await call("getLog", { params: { id: read }, query: { view: "events" } });
      expect(view.state).toBe("completed");
      expect(log).toMatchObject({ view: "events", events: [{ type: "output", text: expect.stringContaining("Sample project") }] });
    } finally {
      await close();
    }
  });

  it("rejects an input that is not of its artifact type and passes a valid one", async () => {
    const { call, close } = await setup();
    try {
      const node = command({ name: "read-spec", script: "cat", inputs: ["spec"] });
      await expect(call("runNodeTest", { body: { node, inputs: { spec: "not json" }, sidecars: {} } })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("spec input is not valid") });
      const spec = JSON.stringify({ feature: "Demo", scenarios: [{ name: "One", given: ["a"], when: "b", then: ["c"] }] });
      const { id } = await call("runNodeTest", { body: { node, inputs: { spec }, sidecars: {} } });
      expect((await finished(call, id)).state).toBe("completed");
      const log = await call("getLog", { params: { id }, query: { view: "events" } });
      expect(log).toMatchObject({ view: "events", events: [{ type: "output", text: expect.stringContaining('"feature":"Demo"') }] });
    } finally {
      await close();
    }
  });

  it("stops a running command", async () => {
    const { call, close } = await setup();
    try {
      const node = command({ name: "wait", script: "sleep 30" });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } });
      await until(() => call("getNodeTest", { params: { id } }).then((view) => view.state === "running"));
      await call("stopNodeTest", { params: { id } });
      expect(await finished(call, id)).toMatchObject({ state: "stopped" });
    } finally {
      await close();
    }
  });

  it("asks a Human node's question and completes its outcome", async () => {
    const { call, close } = await setup();
    try {
      const { id } = await call("runNodeTest", { body: { node: human, inputs: { diff: "diff --git a/a b/a\n" }, sidecars: {} } });
      const waiting = await until(async () => {
        const view = await call("getNodeTest", { params: { id } });
        return view.state === "waiting" ? view : undefined;
      });
      expect(waiting.question).toMatchObject({
        kind: "human", text: "Continue?", choices: ["yes", "no"],
        inputs: [{ type: "diff", content: "diff --git a/a b/a\n" }],
      });
      await expect(call("answerNodeTest", { params: { id }, body: { choice: "maybe" } })).rejects.toMatchObject({ status: 400 });
      await call("answerNodeTest", { params: { id }, body: { choice: "yes", note: "Go on." } });
      expect(await finished(call, id)).toMatchObject({ state: "completed", outcome: "yes", outputs: [{ type: "feedback", content: "Go on." }], question: null });
      await expect(call("answerNodeTest", { params: { id }, body: { choice: "yes" } })).rejects.toMatchObject({ status: 400 });
    } finally {
      await close();
    }
  });

  it("uses the Human runner's review question and result", async () => {
    const { call, close } = await setup();
    try {
      const diff: string = "diff --git a/a b/a\n";
      const first = await call("runNodeTest", { body: { node: review, inputs: { diff }, sidecars: {} } });
      const waiting = await until(async () => {
        const view = await call("getNodeTest", { params: { id: first.id } });
        return view.state === "waiting" ? view : undefined;
      });
      expect(waiting.question).toEqual({
        kind: "human", text: "Review the change", choices: ["approved", "changes_requested", "rejected"],
        notes: ["approved", "changes_requested", "rejected"], inputs: [{ type: "diff", content: diff }],
      });
      await call("answerNodeTest", { params: { id: first.id }, body: { choice: "changes_requested", note: "Fix the typo." } });
      const firstDone = await finished(call, first.id);
      expect(firstDone).toMatchObject({ state: "completed", outcome: "changes_requested" });
      expect(JSON.parse(firstDone.outputs[0]!.content)).toMatchObject({ reviews: [{ verdict: "changes_requested", summary: "Fix the typo." }] });

      const second = await call("runNodeTest", { body: { node: review, inputs: { diff }, sidecars: {} } });
      await until(async () => {
        const view = await call("getNodeTest", { params: { id: second.id } });
        return view.state === "waiting" ? view : undefined;
      });
      await call("answerNodeTest", { params: { id: second.id }, body: { choice: "approved", note: "Looks good." } });
      const secondDone = await finished(call, second.id);
      expect(secondDone).toMatchObject({ state: "completed", outcome: "approved" });
      expect(JSON.parse(secondDone.outputs[0]!.content)).toMatchObject({ reviews: [{ verdict: "approved", summary: "Looks good." }] });
    } finally {
      await close();
    }
  });

  it("keeps only the active test and the last finished one", async () => {
    const { call, close } = await setup();
    try {
      const first = await call("runNodeTest", { body: { node: command(), inputs: {}, sidecars: {} } });
      expect((await finished(call, first.id)).state).toBe("completed");
      const firstLog = await call("getLog", { params: { id: first.id }, query: { view: "events" } });
      expect(firstLog.view).toBe("events");

      const second = await call("runNodeTest", { body: { node: command({ name: "slow", script: "sleep 30" }), inputs: {}, sidecars: {} } });
      expect((await call("getNodeTest", { params: { id: first.id } })).state).toBe("completed");
      await call("stopNodeTest", { params: { id: second.id } });
      expect((await finished(call, second.id)).state).toBe("stopped");
      await expect(call("getNodeTest", { params: { id: first.id } })).rejects.toMatchObject({ status: 404 });
      await expect(call("getLog", { params: { id: first.id }, query: { view: "events" } })).rejects.toMatchObject({ status: 404 });
      expect((await call("getNodeTest", { params: { id: second.id } })).state).toBe("stopped");
      expect((await call("getLog", { params: { id: second.id }, query: { view: "events" } })).view).toBe("events");
    } finally {
      await close();
    }
  });

  it("runs an Agent node with the unsaved prompt and shows its output", async () => {
    const { call, close } = await setup(true);
    try {
      const node = Node.parse({
        name: "review", description: "Review the change", kind: "agent", prompt: "review.md",
        outcomes: ["approved"], outputs: { approved: "code_review" }, filesAccess: "write", timeoutSec: 60,
        agent: { tier: "standard" },
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: { diff: "diff --git a/a b/a\n" }, sidecars: { "review.md": "Unsaved prompt marker. Review the change." } } });
      const view = await finished(call, id);
      expect(view).toMatchObject({ state: "completed", outcome: "approved", outputs: [{ type: "code_review", content: expect.stringContaining("\"baseSha\"") }] });
      expect(view.files).toEqual([{ status: "A", path: "agent.txt" }]);
      const raw = await call("getLog", { params: { id }, query: { view: "raw" } });
      expect(JSON.stringify(raw)).toContain("Unsaved prompt marker");
    } finally {
      await close();
    }
  });

  it("starts an OpenCode agent with the shipped connector and the model from the Default Agent card", async () => {
    const model: string = "opencode-go/deepseek-v4.1-flash";
    const connector = { ...(JSON.parse(await readFile(opencodeConnector, "utf8")) as Record<string, unknown>), providers: providerList(["opencode-go"]) };
    const setConfig = (id: string, value: string): object[] => [
      { expect: "session/set_config_option" },
      { send: { jsonrpc: "2.0", id: "$id", result: { configOptions: [{ id, currentValue: value }] } } },
    ];
    const { call, close } = await setup(true, {
      model,
      effort: "max",
      connector,
      steps: [
        ...init, ...session, ...setConfig("mode", "build"), ...setConfig("model", model), ...setConfig("effort", "max"), prompt,
        answer({ outcome: "approved", output: { baseSha: "0".repeat(40), reviews: [], riskSnippets: [] } }),
        usageAnswer,
      ],
    });
    try {
      const node = Node.parse({
        name: "review", description: "Review the change", kind: "agent", prompt: "review.md",
        outcomes: ["approved"], outputs: { approved: "code_review" }, filesAccess: "read", timeoutSec: 60,
        agent: { tier: "standard" },
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: { diff: "diff --git a/a b/a\n" }, sidecars: { "review.md": "Review the change." } } });
      expect(await finished(call, id)).toMatchObject({ state: "completed", outcome: "approved" });
      const raw = await call("getLog", { params: { id }, query: { view: "raw" } });
      const sent = raw.view === "raw" ? raw.lines.flatMap((line) => {
        const value = line as { dir?: string; msg?: { method?: string; params?: { configId?: string; value?: string } } };
        return value.dir === "out" && value.msg?.method === "session/set_config_option"
          ? [{ configId: value.msg.params?.configId, value: value.msg.params?.value }] : [];
      }) : [];
      expect(sent).toEqual([
        { configId: "mode", value: "build" },
        { configId: "model", value: model },
        { configId: "effort", value: "max" },
      ]);
    } finally {
      await close();
    }
  }, 20_000);

  it("fails an Agent node test when the account does not offer the card's model", async () => {
    const model: string = "opencode-go/deepseek-v4.1-flash";
    const connector = { ...(JSON.parse(await readFile(opencodeConnector, "utf8")) as Record<string, unknown>), providers: providerList(["opencode-go"]) };
    const { call, close } = await setup(true, {
      model,
      models: ["opencode/deepseek-v4.1-flash-free"],
      connector,
      steps: [
        ...init, ...session, prompt,
        answer({ outcome: "approved", output: { baseSha: "0".repeat(40), reviews: [], riskSnippets: [] } }),
        usageAnswer,
      ],
    });
    try {
      const node = Node.parse({
        name: "review", description: "Review the change", kind: "agent", prompt: "review.md",
        outcomes: ["approved"], outputs: { approved: "code_review" }, filesAccess: "read", timeoutSec: 60,
        agent: { tier: "standard" },
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: { "review.md": "Review the change." } } });
      expect(await finished(call, id)).toMatchObject({
        state: "failed",
        failureReason: "AGENT_UNAVAILABLE",
        error: expect.stringMatching(/opencode account opencode[\s\S]*deepseek-v4\.1-flash[\s\S]*Settings > Accounts/),
      });
    } finally {
      await close();
    }
  }, 20_000);

  it("shows a harness error's message instead of its raw JSON", async () => {
    const message: string = "Invalid params: model not found: opencode-go/deepseek-v4.1-flash";
    const { call, close } = await setup(true, {
      model: "opencode-go/deepseek-v4.1-flash",
      connector: { reader: "opencode" },
      steps: [
        ...init,
        { expect: "session/new" },
        { send: { jsonrpc: "2.0", id: "$id", error: { code: -32602, message, data: { providerId: "opencode-go", modelId: "opencode-go/deepseek-v4.1-flash" } } } },
      ],
    });
    try {
      const node = Node.parse({
        name: "review", description: "Review the change", kind: "agent", prompt: "review.md",
        outcomes: ["approved"], outputs: { approved: "code_review" }, filesAccess: "read", timeoutSec: 60,
        agent: { tier: "standard" },
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: { "review.md": "Review the change." } } });
      expect(await finished(call, id)).toMatchObject({ state: "failed", failureReason: "HARNESS_ERROR", error: message });
    } finally {
      await close();
    }
  });

  it("shows an auth wait's message instead of its raw JSON", async () => {
    const { call, close } = await setup(true, {
      steps: [
        ...init,
        { expect: "session/new" },
        { send: { jsonrpc: "2.0", id: "$id", error: { code: -32000, message: "Authentication required" } } },
      ],
    });
    try {
      const node = Node.parse({
        name: "review", description: "Review the change", kind: "agent", prompt: "review.md",
        outcomes: ["approved"], outputs: { approved: "code_review" }, filesAccess: "read", timeoutSec: 60,
        agent: { tier: "standard" },
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: { "review.md": "Review the change." } } });
      expect(await finished(call, id)).toMatchObject({ state: "failed", failureReason: "AGENT_UNAVAILABLE", error: "Authentication required" });
    } finally {
      await close();
    }
  });

  it("copies a symlinked sample and replaces an old test folder symlink without touching the source", async () => {
    const { call, close, source, home } = await setup(false, { sampleLink: true, existingLink: true });
    try {
      const { id } = await call("runNodeTest", { body: { node: command(), inputs: {}, sidecars: {} } });
      expect((await finished(call, id)).state).toBe("completed");
      expect(await readFile(join(source, "hello.txt"), "utf8")).toBe("hello\n");
      expect((await lstat(join(home, "test"))).isSymbolicLink()).toBe(false);
      await call("resetNodeTests");
      expect(await readFile(join(source, "hello.txt"), "utf8")).toBe("hello\n");
      expect(await readFile(join(home, "test", "repo", "hello.txt"), "utf8")).toBe("hello\n");
    } finally {
      await close();
    }
  });

  it("runs one test at a time", async () => {
    const { call, close } = await setup();
    try {
      const node = command({ name: "slow", script: "sleep 30" });
      const results = await Promise.allSettled([
        call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } }),
        call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } }),
      ]);
      const started = results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
      const rejected = results.flatMap((result) => result.status === "rejected" ? [result.reason] : []);
      expect(started).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0]).toMatchObject({ status: 409 });
      const id: string = started[0]!.id;
      expect((await call("getActiveNodeTest"))?.id).toBe(id);
      await call("stopNodeTest", { params: { id } });
      expect((await finished(call, id)).state).toBe("stopped");
      expect(await call("getActiveNodeTest")).toBeNull();
    } finally {
      await close();
    }
  });

  it("restores a read-only node that changed files and fails it", async () => {
    const { call, close, home } = await setup();
    try {
      const node = command({
        name: "read-only", filesAccess: "read",
        script: "printf 'not-a-sha'; printf 'x' > new.txt",
        outputs: { success: "sha" }, outputRules: { success: { stdoutLastLine: "sha" } },
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } });
      expect(await finished(call, id)).toMatchObject({
        state: "failed", failureReason: "READ_ONLY_VIOLATION", outcome: null, outputs: [], diff: "", files: [],
      });
      await expect(lstat(join(home, "test", "repo", "new.txt"))).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await close();
    }
  });

  it("restores a read-only node that changed files and then failed", async () => {
    const { call, close, home } = await setup();
    try {
      const node = command({
        name: "read-only-failed", filesAccess: "read", script: "printf 'x' > failed.txt; exit 1",
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } });
      const view = await finished(call, id);
      expect(view.state).toBe("failed");
      expect(view.error).toContain("marked read-only");
      await expect(lstat(join(home, "test", "repo", "failed.txt"))).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await close();
    }
  });

  it("restores a read-only node that changed files and was stopped", async () => {
    const { call, close, home } = await setup();
    try {
      const node = command({
        name: "read-only-stopped", filesAccess: "read", script: "printf 'x' > stopped.txt; sleep 30",
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } });
      const file: string = join(home, "test", "repo", "stopped.txt");
      await until(() => lstat(file).then(() => true, () => false));
      await call("stopNodeTest", { params: { id } });
      const view = await finished(call, id);
      expect(view.state).toBe("stopped");
      expect(view.error).toContain("marked read-only");
      await expect(lstat(file)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await close();
    }
  });

  it("fails a Command whose output does not match its artifact type", async () => {
    const { call, close } = await setup();
    try {
      const node = command({
        name: "invalid-output", filesAccess: "read", script: "printf 'not-a-sha'",
        outputs: { success: "sha" }, outputRules: { success: { stdoutLastLine: "sha" } },
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } });
      expect(await finished(call, id)).toMatchObject({
        state: "failed", failureReason: "INVALID_OUTPUT", outcome: null, outputs: [],
        error: expect.stringContaining("sha output is not valid"),
      });
    } finally {
      await close();
    }
  });

  it("clears a completed result when scratch files cannot be deleted", async () => {
    const { call, close } = await setup();
    try {
      const node = command({
        name: "break-scratch", filesAccess: "write", scratchPaths: ["tmp/**"],
        script: "rm -rf .git; printf 'note'",
        outputs: { success: "feedback" }, outputRules: { success: { stdoutLastLine: "note" } },
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } });
      expect(await finished(call, id)).toMatchObject({
        state: "failed", failureReason: "HARNESS_ERROR", outcome: null, outputs: [],
      });
    } finally {
      await close();
    }
  });

  it("clears a completed result when the file rules cannot be checked", async () => {
    const { call, close } = await setup();
    try {
      const node = command({
        name: "break-git", filesAccess: "read", script: "rm -rf .git; printf 'note'",
        outputs: { success: "feedback" }, outputRules: { success: { stdoutLastLine: "note" } },
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } });
      expect(await finished(call, id)).toMatchObject({
        state: "failed", failureReason: "HARNESS_ERROR", outcome: null, outputs: [],
        error: expect.stringContaining("Use Reset to restore the test folder."),
      });
    } finally {
      await close();
    }
  });

  it("leaves a deleted Git directory for Reset without creating an empty one", async () => {
    const { call, close, home } = await setup();
    try {
      const node = command({
        name: "read-git-deleted", filesAccess: "read", script: "rm -rf .git",
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } });
      const view = await finished(call, id);
      expect(view).toMatchObject({ state: "failed", failureReason: "HARNESS_ERROR", outcome: null, outputs: [] });
      expect(view.error).toContain("could not be checked");
      expect(view.error).toContain("is missing; it was left untouched and its changes were not restored.");
      expect(view.error).toContain("Use Reset to restore the test folder.");
      await expect(lstat(join(home, "test", "repo", ".git"))).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await close();
    }
  });

  it("leaves a symlinked Git directory and its target for Reset", async () => {
    const { call, close, home } = await setup();
    try {
      const node = command({
        name: "read-git-symlinked", filesAccess: "read",
        script: "mkdir -p external-git; printf 'outside\\n' > external-git/keep; rm -rf .git; ln -s external-git .git",
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } });
      const view = await finished(call, id);
      expect(view).toMatchObject({ state: "failed", failureReason: "HARNESS_ERROR", outcome: null, outputs: [] });
      expect(view.error).toContain("could not be checked");
      expect(view.error).toContain("was replaced; it was left untouched and its changes were not restored.");
      expect(view.error).toContain("Use Reset to restore the test folder.");
      const repo: string = join(home, "test", "repo");
      expect((await lstat(join(repo, ".git"))).isSymbolicLink()).toBe(true);
      expect(await readFile(join(repo, "external-git", "keep"), "utf8")).toBe("outside\n");
    } finally {
      await close();
    }
  });

  it("leaves a replacement Git directory for Reset without restoring into it", async () => {
    const { call, close, home } = await setup();
    try {
      const node = command({
        name: "read-git-replaced", filesAccess: "read",
        script: "mv .git old-git; mkdir .git; printf 'keep\\n' > .git/keep",
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } });
      const view = await finished(call, id);
      expect(view).toMatchObject({ state: "failed", failureReason: "HARNESS_ERROR", outcome: null, outputs: [] });
      expect(view.error).toContain("The Git directory");
      expect(view.error).toContain("was replaced; it was left untouched and its changes were not restored.");
      expect(view.error).toContain("Use Reset to restore the test folder.");
      const repo: string = join(home, "test", "repo");
      expect(await readdir(join(repo, ".git"))).toEqual(["keep"]);
      expect(await readFile(join(repo, ".git", "keep"), "utf8")).toBe("keep\n");
      expect(await readFile(join(repo, "old-git", "HEAD"), "utf8")).toContain("ref: refs/heads/main");
    } finally {
      await close();
    }
  });

  it("leaves a replacement repository in place when the Git directory changes", async () => {
    const { call, close, home } = await setup();
    try {
      const node = command({
        name: "read-git-reinitialized", filesAccess: "read",
        script: "mv .git old-git; git init -q; git config --local pecore.marker replacement; printf 'keep\\n' > .git/keep",
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } });
      const view = await finished(call, id);
      expect(view).toMatchObject({ state: "failed", failureReason: "HARNESS_ERROR", outcome: null, outputs: [] });
      expect(view.error).toContain("was replaced; it was left untouched and its changes were not restored.");
      expect(view.error).toContain("Use Reset to restore the test folder.");
      const repo: string = join(home, "test", "repo");
      expect((await gitWork(repo, ["config", "--local", "--get", "pecore.marker"])).trim()).toBe("replacement");
      expect(await readFile(join(repo, ".git", "keep"), "utf8")).toBe("keep\n");
      expect((await gitWorkResult(repo, ["rev-parse", "--verify", "-q", "refs/heads/main"])).code).not.toBe(0);
      expect(await readFile(join(repo, "old-git", "HEAD"), "utf8")).toContain("ref: refs/heads/main");
    } finally {
      await close();
    }
  });

  it("deletes a completed node's scratch files before showing file changes", async () => {
    const { call, close, home } = await setup();
    try {
      const node = command({
        name: "scratch", filesAccess: "read", scratchPaths: ["coverage/**"],
        script: "mkdir -p coverage && printf 'x' > coverage/report.txt && printf 'ok'",
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } });
      expect(await finished(call, id)).toMatchObject({ state: "completed", outcome: "success", diff: "", files: [] });
      await expect(lstat(join(home, "test", "repo", "coverage", "report.txt"))).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await close();
    }
  });

  it.skipIf(process.platform !== "linux")("stops a detached process that carries the test id", async () => {
    const { call, close, home } = await setup();
    try {
      const node = command({ name: "detached", script: "setsid sleep 30 & echo $! > detached.pid; wait" });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } });
      const pid = await until(async () => {
        const text = await readFile(join(home, "test", "repo", "detached.pid"), "utf8").catch(() => "");
        return text.trim() ? Number(text.trim()) : undefined;
      });
      await call("stopNodeTest", { params: { id } });
      expect((await finished(call, id)).state).toBe("stopped");
      await until(() => {
        try {
          process.kill(pid, 0);
          return false;
        } catch {
          return true;
        }
      });
    } finally {
      await close();
    }
  });

  it("returns a bad request when the sample project cannot be restored", async () => {
    const { call, close } = await setup(false, { missingSample: true });
    try {
      await expect(call("resetNodeTests")).rejects.toMatchObject({ status: 400 });
    } finally {
      await close();
    }
  });

  it("refuses an Agent node with tracker access instead of running without its tools", async () => {
    const { call, close } = await setup(true);
    try {
      const node = Node.parse({
        name: "tracker", description: "Read a ticket", kind: "agent", prompt: "tracker.md",
        outcomes: ["success"], filesAccess: "read", timeoutSec: 30, agent: { tier: "standard" },
        tracker: { access: "read", account: "project.account" },
      });
      const { id } = await call("runNodeTest", { body: { node, inputs: {}, sidecars: { "tracker.md": "Read the ticket." } } });
      expect(await finished(call, id)).toMatchObject({ state: "failed", failureReason: "AGENT_UNAVAILABLE", error: expect.stringContaining("Tracker access") });
    } finally {
      await close();
    }
  });

  it("gives Git Rebase a newer base that it reaches or conflicts with", async () => {
    const { call, close, home } = await setup(false, { upstream: true });
    try {
      const rebase: Node = await shippedNode("git-rebase");
      const clean = await call("runNodeTest", { body: { node: rebase, inputs: {}, sidecars: {} } });
      expect(await finished(call, clean.id)).toMatchObject({ state: "completed", outcome: "success", files: [{ status: "M", path: "greeting.txt" }] });
      expect(await readFile(join(home, "test", "repo", "greeting.txt"), "utf8")).toBe("Hi\n");

      await call("resetNodeTests");
      expect(await readFile(join(home, "test", "repo", "greeting.txt"), "utf8")).toBe("Hello\n");
      const edit = await call("runNodeTest", { body: { node: command({ name: "edit", script: "printf 'Howdy\\n' > greeting.txt" }), inputs: {}, sidecars: {} } });
      expect((await finished(call, edit.id)).state).toBe("completed");
      const conflict = await call("runNodeTest", { body: { node: rebase, inputs: {}, sidecars: {} } });
      expect(await finished(call, conflict.id)).toMatchObject({ state: "completed", outcome: "rebase_conflict", files: [] });
      expect(await readFile(join(home, "test", "repo", "greeting.txt"), "utf8")).toBe("Howdy\n");
    } finally {
      await close();
    }
  });

  it("commits with Git Commit and returns the new SHA", async () => {
    const { call, close } = await setup();
    try {
      const edit = await call("runNodeTest", { body: { node: command(), inputs: {}, sidecars: {} } });
      expect((await finished(call, edit.id)).state).toBe("completed");
      const commit = await call("runNodeTest", { body: { node: await shippedNode("git-commit"), inputs: {}, sidecars: {} } });
      const view = await finished(call, commit.id);
      expect(view).toMatchObject({ state: "completed", outcome: "success", outputs: [{ type: "sha", content: expect.stringMatching(/^[0-9a-f]{40}$/) }] });
      const head = await call("runNodeTest", { body: { node: command({ name: "head", filesAccess: "read", script: "git rev-parse HEAD" }), inputs: {}, sidecars: {} } });
      await finished(call, head.id);
      const log = await call("getLog", { params: { id: head.id }, query: { view: "events" } });
      expect(log).toMatchObject({ view: "events", events: [{ type: "output", text: expect.stringContaining(view.outputs[0]!.content) }] });
    } finally {
      await close();
    }
  });

  it("replaces a test folder made from an older sample", async () => {
    const { call, close, home } = await setup();
    try {
      const old: string = join(home, "test");
      await mkdir(old, { recursive: true });
      await writeFile(join(old, "old.txt"), "old\n");
      await execFileP("git", ["init", "-q"], { cwd: old });
      const { id } = await call("runNodeTest", { body: { node: command(), inputs: {}, sidecars: {} } });
      expect(await finished(call, id)).toMatchObject({ state: "completed", files: [{ status: "M", path: "hello.txt" }] });
      await expect(lstat(join(old, "old.txt"))).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await close();
    }
  });

  it("installs the sample's dependencies once and keeps them on reset", async () => {
    const { root, call, close, home } = await setup(false, { dependencies: true });
    const count: string = join(root, "npm-calls");
    await fakeNpm(root, `echo "$*" >> '${count}'; mkdir -p node_modules`);
    try {
      const first = await call("runNodeTest", { body: { node: command(), inputs: {}, sidecars: {} } });
      expect(await finished(call, first.id)).toMatchObject({ state: "completed", notice: null, files: [{ status: "M", path: "hello.txt" }] });
      expect(await readFile(count, "utf8")).toBe("ci --ignore-scripts --no-audit --no-fund\n");
      await writeFile(join(home, "test", "repo", "node_modules", "kept.txt"), "kept\n");
      await call("resetNodeTests");
      expect(await readFile(join(home, "test", "repo", "node_modules", "kept.txt"), "utf8")).toBe("kept\n");
      expect(await readFile(join(home, "test", "repo", "hello.txt"), "utf8")).toBe("hello\n");
      expect(await readFile(count, "utf8")).toBe("ci --ignore-scripts --no-audit --no-fund\n");
    } finally {
      vi.unstubAllEnvs();
      await close();
    }
  });

  it("reports a failed install in the panel and retries it on reset", async () => {
    const { root, call, close } = await setup(false, { dependencies: true });
    await fakeNpm(root, "echo 'npm error network unreachable' >&2; exit 1");
    try {
      const first = await call("runNodeTest", { body: { node: command(), inputs: {}, sidecars: {} } });
      expect(await finished(call, first.id)).toMatchObject({
        state: "completed", notice: expect.stringMatching(/could not be installed[\s\S]*Vitest Fails[\s\S]*network unreachable/),
      });
      await expect(call("resetNodeTests")).rejects.toMatchObject({ status: 400, message: expect.stringContaining("network unreachable") });
      await fakeNpm(root, "mkdir -p node_modules");
      await call("resetNodeTests");
      const second = await call("runNodeTest", { body: { node: command(), inputs: {}, sidecars: {} } });
      expect(await finished(call, second.id)).toMatchObject({ state: "completed", notice: null });
    } finally {
      vi.unstubAllEnvs();
      await close();
    }
  });

  it.each(["none", "read", "write"] as const)("explains that Commands with an account and Files Access %s cannot be tested", async (filesAccess) => {
    const { call, close } = await setup();
    try {
      const node = Node.parse({
        name: "publish", description: "Publish", kind: "command", filesAccess, timeoutSec: 120, account: "project.account",
        script: "git status", outcomes: ["success"],
        outcomeRules: [{ exitCode: 0, outcome: "success" }],
      });
      await expect(call("runNodeTest", { body: { node, inputs: {}, sidecars: {} } })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("Commands with an account") });
    } finally {
      await close();
    }
  });
});
