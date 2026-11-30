import { createHash } from "node:crypto";
import { cp, lstat, readdir, readFile, rm, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { errorMessage as harnessErrorMessage } from "@pecore/agents";
import { monotonicFactory } from "ulid";
import { accountEnabled, artifactContentProblem, defaultAgentId, nodeChangesFiles } from "@pecore/schemas";
import type { AccountOptions, AgentNode, ArtifactType, CommandNode, FailureReason, LiveMessage, Node, NodeAgent, NodeTestAnswerBody, NodeTestFile, NodeTestOutput, NodeTestRunBody, NodeTestView } from "@pecore/schemas";
import type { AgentQuestion } from "../runners/agent";
import type { AgentServices } from "../accounts/agents";
import { spawnFor } from "../accounts/agents";
import { nodeSidecars } from "../definitions/load";
import { homePaths } from "../home/layout";
import { logEvents } from "../observability/log-events";
import type { LogLine } from "../observability/logs";
import { privateDirectory, shareTree } from "../osuser/acl";
import { runAgentNode } from "../runners/agent";
import { outcomeOutputs, runCommandNode } from "../runners/command";
import type { CommandInput } from "../runners/command";
import { humanItem, humanResult } from "../runners/human";
import { paramsWithDefaults } from "../runners/placeholders";
import { appUser, baseEnv, killJobProcesses, run, stopGroup } from "../runners/process";
import { commitTreeMatches, deleteScratch, restoreWorkdir, workdirState, workdirStateChanged } from "../workdir/files-hash";
import type { WorkdirState } from "../workdir/files-hash";
import { mkdirAs, readFileAs, writeFileAs } from "../workdir/fs-as";
import { gitWork, gitWorkResult } from "../workdir/git-as";

const ulid = monotonicFactory();
const dependencies = "node_modules";
const installStamp = `${dependencies}/.pecore-sample`;
const installTimeoutMs = 10 * 60_000;
const sampleRef = "refs/pecore/sample";

export class NodeTestError extends Error {
  constructor(
    readonly code: "bad_request" | "not_found" | "conflict",
    message: string,
  ) {
    super(message);
  }
}

export type NodeTestManagerOptions = {
  home: string;
  sampleProject: string;
  nodeDir: string;
  agents: () => AgentServices | null;
  accountOptions: (id: string) => Promise<AccountOptions | null>;
  agentCard: (id: string) => NodeAgent | undefined;
  agentContext: (id: string) => string;
  user: () => string;
  development: boolean;
  live: (message: LiveMessage) => void;
};

type TestState = {
  id: string;
  node: Node;
  sidecars: Record<string, string>;
  inputs: CommandInput[];
  params: Record<string, unknown>;
  user: string;
  folder: string;
  head: string;
  base: string;
  oldBase: string;
  beforeTree: string;
  beforeState?: WorkdirState;
  state: NodeTestView["state"];
  outcome: string | null;
  failureReason: FailureReason | null;
  outputs: NodeTestOutput[];
  diff: string;
  files: NodeTestFile[];
  question: NodeTestView["question"];
  error: string | null;
  logs: LogLine[];
  startedAt: number;
  endedAt: number | null;
  stopRequested: boolean;
  pgid: number | null;
  pending: AgentQuestion | null;
  done: Promise<void> | null;
};

function asyncExists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class NodeTestManager {
  private readonly tests = new Map<string, TestState>();
  private active: string | null = null;
  private installProblem: string | null = null;
  private lock: Promise<void> = Promise.resolve();

  constructor(private readonly opts: NodeTestManagerOptions) {}

  private async exclusive<T>(work: () => Promise<T>): Promise<T> {
    const previous: Promise<void> = this.lock;
    let release!: () => void;
    this.lock = new Promise((resolve) => { release = resolve; });
    await previous;
    try {
      return await work();
    } finally {
      release();
    }
  }

  run(body: NodeTestRunBody): Promise<string> {
    return this.exclusive(async () => {
      if (this.active !== null) throw new NodeTestError("conflict", "A node test is already running.");
      const node = body.node;
      if (node.kind === "command" && node.account) throw new NodeTestError("bad_request", "Commands with an account can act on real remotes and cannot be tested here.");
      const inputs = this.checkedInputs(node, body.inputs);
      const sidecars = await this.sidecars(node, body.sidecars);
      const id = `node-test-${ulid()}`;
      this.active = id;
      const user = this.opts.user();
      let folder: string;
      let head: string;
      let base: string;
      let oldBase: string;
      let beforeTree: string;
      let beforeState: WorkdirState | undefined;
      try {
        folder = await this.ensureFolder();
        head = (await gitWork(user, folder, ["rev-parse", "HEAD"])).trim();
        base = await this.commitOf(folder, user, "refs/heads/upstream") ?? head;
        oldBase = await this.commitOf(folder, user, sampleRef) ?? head;
        beforeTree = await this.treeOf(folder, user);
        if (!nodeChangesFiles(node)) beforeState = await workdirState(user, folder);
      } catch (error) {
        this.active = null;
        throw error;
      }
      const test: TestState = {
        id,
        node,
        sidecars,
        inputs,
        params: paramsWithDefaults(node.params, undefined),
        user,
        folder,
        head,
        base,
        oldBase,
        beforeTree,
        ...(beforeState ? { beforeState } : {}),
        state: "running",
        outcome: null,
        failureReason: null,
        outputs: [],
        diff: "",
        files: [],
        question: null,
        error: null,
        logs: [],
        startedAt: Date.now(),
        endedAt: null,
        stopRequested: false,
        pgid: null,
        pending: null,
        done: null,
      };
      this.tests.set(id, test);
      this.changed(test);
      test.done = this.execute(test).catch(async (error: unknown) => {
        if (test.stopRequested) await this.finish(test, "stopped");
        else await this.fail(test, "HARNESS_ERROR", errorMessage(error));
      });
      return id;
    });
  }

  get(id: string): NodeTestView {
    return this.view(this.test(id));
  }

  activeView(): NodeTestView | null {
    const test = this.active === null ? undefined : this.tests.get(this.active);
    return test ? this.view(test) : null;
  }

  logs(id: string): LogLine[] | null {
    return this.tests.get(id)?.logs ?? null;
  }

  stop(id: string): Promise<void> {
    return this.exclusive(() => this.stopTest(id));
  }

  answer(id: string, body: NodeTestAnswerBody): Promise<void> {
    return this.exclusive(() => this.answerTest(id, body));
  }

  reset(): Promise<void> {
    return this.exclusive(async () => {
      if (this.active !== null) await this.stopTest(this.active);
      await this.killAllProcesses();
      this.tests.clear();
      this.active = null;
      await this.removeFolder();
      await this.ensureFolder();
      if (this.installProblem) throw new NodeTestError("bad_request", this.installProblem);
    });
  }

  close(): Promise<void> {
    return this.exclusive(async () => {
      if (this.active !== null) await this.stopTest(this.active).catch(() => undefined);
      await this.killAllProcesses();
    });
  }

  private async killAllProcesses(): Promise<void> {
    for (const test of this.tests.values()) await killJobProcesses(test.user, test.id).catch(() => undefined);
  }

  private async stopTest(id: string): Promise<void> {
    const test = this.test(id);
    if (test.state === "completed" || test.state === "failed" || test.state === "stopped") return;
    test.stopRequested = true;
    if (test.pgid !== null) await stopGroup(test.user, test.pgid);
    await killJobProcesses(test.user, test.id).catch(() => undefined);
    if (test.state === "waiting") {
      await this.finish(test, "stopped");
      return;
    }
    await test.done;
  }

  private async answerTest(id: string, body: NodeTestAnswerBody): Promise<void> {
    const test = this.test(id);
    if (test.state !== "waiting" || !test.question) throw new NodeTestError("bad_request", "This node test is not waiting for an answer.");
    if (test.question.kind === "human") {
      const node = test.node;
      if (node.kind !== "human") throw new NodeTestError("bad_request", "This node test is not a Human node.");
      const choice = body.choice;
      if (!choice || !node.outcomes.includes(choice)) throw new NodeTestError("bad_request", "Choose one of the node's outcomes.");
      const note = body.note.trim();
      const result = humanResult(node, choice, note || null);
      test.outcome = result.outcome;
      const type = node.outputs[result.outcome];
      const content = type === "code_review" ? JSON.stringify({ body: note, comments: [] }) : result.userNote;
      if (type && content) test.outputs.push({ type, content });
      await this.finish(test, "completed");
      return;
    }
    if (!body.note.trim()) throw new NodeTestError("bad_request", "An answer is required.");
    const pending = test.pending;
    if (!pending) throw new NodeTestError("bad_request", "This node test has no question to answer.");
    test.question = null;
    test.pending = null;
    test.state = "running";
    test.error = null;
    this.changed(test);
    test.done = this.runAgent(test, { ...pending, answer: body.note.trim() }).catch(async (error: unknown) => {
      if (test.stopRequested) await this.finish(test, "stopped");
      else await this.fail(test, "HARNESS_ERROR", errorMessage(error));
    });
  }

  private test(id: string): TestState {
    const test = this.tests.get(id);
    if (!test) throw new NodeTestError("not_found", `node test ${id} not found`);
    return test;
  }

  private view(test: TestState): NodeTestView {
    return {
      id: test.id,
      state: test.state,
      outcome: test.outcome,
      failureReason: test.failureReason,
      outputs: test.outputs,
      diff: test.diff,
      files: test.files,
      question: test.question,
      error: test.error,
      notice: this.installProblem,
      startedAt: test.startedAt,
      endedAt: test.endedAt,
    };
  }

  private changed(test: TestState): void {
    this.opts.live({ type: "node_test.updated", testId: test.id });
  }

  private log(test: TestState, line: LogLine): void {
    test.logs.push(line);
    for (const event of logEvents(line)) this.opts.live({ type: "log.line", attemptId: test.id, event });
  }

  private async execute(test: TestState): Promise<void> {
    if (test.node.kind === "human") {
      const item = humanItem(test.id, test.node.name, test.node, [], test.beforeTree, test.params.question,
        { title: test.node.name, request: test.node.description });
      test.state = "waiting";
      test.question = {
        kind: "human",
        text: item.subject.description,
        choices: item.choices,
        notes: item.subject.notes,
        inputs: test.inputs.map(({ type, content }) => ({ type, content })),
      };
      this.changed(test);
      return;
    }
    if (test.node.kind === "command") {
      await this.runCommand(test);
      return;
    }
    await this.runAgent(test, null);
  }

  private async runCommand(test: TestState): Promise<void> {
    const node = test.node as CommandNode;
    const result = await runCommandNode({
      node,
      outputs: outcomeOutputs(node),
      nodeDir: this.opts.nodeDir,
      sidecars: test.sidecars,
      params: test.params,
      user: test.user,
      workdir: test.folder,
      isolated: node.filesAccess === "none",
      context: this.context(test),
      inputs: test.inputs,
      extraEnv: { PECORE_JOB_ID: test.id },
      onStart: (pgid) => {
        test.pgid = pgid;
        if (test.stopRequested) void stopGroup(test.user, pgid);
      },
      stopping: () => test.stopRequested,
    });
    test.pgid = null;
    if (result.log) this.log(test, { dir: "cmd", text: result.log, at: Date.now() });
    if (test.stopRequested) return this.finish(test, "stopped");
    if (result.kind === "completed") {
      test.outputs = result.outputs;
      test.outcome = result.outcome;
      await this.finish(test, "completed");
      return;
    }
    if (result.kind === "failed") return this.fail(test, result.reason, result.log);
    await this.fail(test, "HARNESS_ERROR", `The node is waiting for ${result.reason}.`);
  }

  private async runAgent(test: TestState, continuation: (AgentQuestion & { answer: string }) | null): Promise<void> {
    const node = test.node as AgentNode;
    if (node.tracker) return this.fail(test, "AGENT_UNAVAILABLE", "Tracker access is not available in a node test.");
    const agents = this.opts.agents();
    if (!agents) return this.fail(test, "AGENT_UNAVAILABLE", "No harness service is available.");
    const card = this.opts.agentCard(defaultAgentId);
    const model = card?.model;
    if (!card || !model) return this.fail(test, "AGENT_UNAVAILABLE", `Choose a provider and model on the ${card?.name ?? "Default Agent"} card.`);
    const account = agents.account(model.account);
    if (!account) return this.fail(test, "AGENT_UNAVAILABLE", `The model account ${model.account} is unavailable.`);
    if (!accountEnabled(account)) return this.fail(test, "AGENT_UNAVAILABLE", `The model account ${account.id} is disabled.`);
    let connector;
    try {
      connector = await agents.resolve(account.connector);
    } catch (error) {
      return this.fail(test, "AGENT_UNAVAILABLE", `${account.connector}: ${errorMessage(error)}`);
    }
    const login = await agents.login(account.id);
    test.user = login.osUser;
    test.pgid = null;
    const options = await this.opts.accountOptions(account.id).catch(() => null);
    if (!options?.models.includes(model.model)) {
      return this.fail(test, "AGENT_UNAVAILABLE", `The ${account.connector} account ${account.id} does not offer ${model.model} to ${login.osUser}. Log in to ${account.connector} for ${login.osUser} in Settings > Accounts, or choose a model that account offers.`);
    }
    const result = await runAgentNode({
      node,
      nodeDir: this.opts.nodeDir,
      sidecars: test.sidecars,
      params: test.params,
      user: login.osUser,
      workdir: test.folder,
      context: this.context(test),
      inputs: test.inputs.map(({ type, content }) => ({ type, content, from: "the test inputs" })),
      attachments: [],
      knowledge: [],
      development: this.opts.development,
      agentContext: this.opts.agentContext(card.id),
      connector,
      login,
      spawn: spawnFor(login.osUser, { PECORE_JOB_ID: test.id }),
      model: model.model,
      effort: model.effort,
      resumeId: null,
      ...(continuation ? { continuation } : {}),
      timeoutMs: node.timeoutSec * 1000,
      onStart: (pgid) => {
        test.pgid = pgid;
        if (test.stopRequested) void stopGroup(login.osUser, pgid);
      },
      onRaw: (line) => {
        this.log(test, line);
      },
    });
    test.pgid = null;
    if (test.stopRequested) return this.finish(test, "stopped");
    if (result.kind === "completed") {
      test.outputs = result.outputs;
      test.outcome = result.outcome;
      await this.finish(test, "completed");
      return;
    }
    if (result.kind === "question") {
      test.pending = result.pending;
      test.question = { kind: "agent", text: result.pending.question, choices: [], notes: [], inputs: [] };
      test.state = "waiting";
      this.changed(test);
      return;
    }
    if (result.kind === "waiting") return this.fail(test, result.reason === "auth" ? "AGENT_UNAVAILABLE" : "HARNESS_ERROR", harnessErrorMessage(result.detail));
    await this.fail(test, result.reason, harnessErrorMessage(result.detail));
  }

  private async fail(test: TestState, reason: FailureReason, error: string): Promise<void> {
    test.error = error || null;
    test.failureReason = reason;
    await this.finish(test, "failed");
  }

  private async finish(test: TestState, state: "completed" | "failed" | "stopped"): Promise<void> {
    let finalState = state;
    if (test.node.kind !== "human") {
      try {
        await deleteScratch(test.user, test.folder, test.node.scratchPaths, test.beforeTree);
        if (!nodeChangesFiles(test.node) && test.beforeState) {
          let afterState: WorkdirState;
          try {
            afterState = await workdirState(test.user, test.folder);
          } catch (error) {
            await restoreWorkdir(test.user, test.folder, test.beforeState).catch(() => undefined);
            throw error;
          }
          let committed: boolean = false;
          if (state === "completed" && afterState.head) {
            for (const output of test.outputs) {
              if (output.type === "sha" && output.content === afterState.head && await commitTreeMatches(test.user, test.folder, output.content, test.beforeTree)) committed = true;
            }
          }
          const changedOutsideCommit: boolean = test.beforeState.tree !== afterState.tree || test.beforeState.config !== afterState.config || test.beforeState.ignored !== afterState.ignored;
          if (changedOutsideCommit || (workdirStateChanged(test.beforeState, afterState) && !committed)) {
            await restoreWorkdir(test.user, test.folder, test.beforeState, afterState);
            if (state === "completed") {
              test.failureReason = "READ_ONLY_VIOLATION";
              test.error = "The node changed files but is marked read-only.";
              test.outcome = null;
              test.outputs = [];
              finalState = "failed";
            } else {
              const notice: string = "The node changed files but is marked read-only; its changes were restored.";
              test.error = test.error ? `${test.error} ${notice}` : notice;
            }
          }
        }
      } catch (error) {
        test.failureReason = "HARNESS_ERROR";
        test.error = `The node's files could not be checked: ${errorMessage(error)}`;
        test.outcome = null;
        test.outputs = [];
        finalState = "failed";
      }
    }
    if (finalState === "completed" && test.node.kind === "command") {
      for (const output of test.outputs) {
        const problem = artifactContentProblem(output.type, output.content);
        if (problem) {
          test.failureReason = "INVALID_OUTPUT";
          test.error = `The ${output.type} output is not valid: ${problem}`;
          test.outcome = null;
          test.outputs = [];
          finalState = "failed";
          break;
        }
      }
    }
    test.endedAt = Date.now();
    await this.recordChanges(test);
    test.state = finalState;
    test.question = null;
    test.pending = null;
    if (this.active === test.id) this.active = null;
    this.keepOnly(test);
    this.changed(test);
  }

  private keepOnly(test: TestState): void {
    for (const id of this.tests.keys()) {
      if (id !== test.id) this.tests.delete(id);
    }
  }

  private async recordChanges(test: TestState): Promise<void> {
    try {
      const after = await this.treeOf(test.folder, test.user);
      if (after === test.beforeTree) return;
      test.diff = await gitWork(test.user, test.folder, ["diff", "--binary", "--no-color", test.beforeTree, after]);
      const names = await gitWork(test.user, test.folder, ["diff", "--name-status", "--no-renames", test.beforeTree, after]);
      test.files = names.split("\n").flatMap((line) => {
        const [status, ...path] = line.split("\t");
        return status && path.length ? [{ status, path: path.join("\t") }] : [];
      });
    } catch (error) {
      test.error ??= `The file changes could not be read: ${errorMessage(error)}`;
    }
  }

  private context(test: TestState): {
    job: { id: string; title: string; request: string; branch: string; base: string; oldBase: string; target: string; commit: string | null };
    ticketId: null;
    project: { repoDir: string; repoUrl: null; baseBranch: string };
  } {
    return {
      job: { id: test.id, title: test.node.name, request: test.node.description, branch: "test", base: test.base, oldBase: test.oldBase, target: "main", commit: test.head },
      ticketId: null,
      project: { repoDir: join(test.folder, ".git"), repoUrl: null, baseBranch: "main" },
    };
  }

  private checkedInputs(node: Node, values: NodeTestRunBody["inputs"]): CommandInput[] {
    const declared: Set<ArtifactType> = node.kind === "command" ? new Set([...node.inputs, ...node.optionalInputs]) : new Set();
    const inputs: CommandInput[] = [];
    for (const [type, content] of Object.entries(values) as [ArtifactType, string | undefined][]) {
      if (content === undefined || content.trim() === "") continue;
      if (node.kind === "command" && !declared.has(type)) throw new NodeTestError("bad_request", `${node.name} does not take a ${type} input.`);
      const problem = artifactContentProblem(type, content);
      if (problem) throw new NodeTestError("bad_request", `The ${type} input is not valid: ${problem}`);
      inputs.push({ type, content });
    }
    if (node.kind === "command") {
      const missing = node.inputs.filter((type) => !inputs.some((input) => input.type === type));
      if (missing.length) throw new NodeTestError("bad_request", `Fill the ${missing.join(", ")} ${missing.length === 1 ? "input" : "inputs"}.`);
    }
    return inputs;
  }

  private async sidecars(node: Node, provided: Record<string, string>): Promise<Record<string, string>> {
    const sidecars = { ...provided };
    for (const [, name] of nodeSidecars(node)) {
      if (sidecars[name] !== undefined) continue;
      const content = await readFile(join(this.opts.nodeDir, name), "utf8").catch(() => undefined);
      if (content === undefined) throw new NodeTestError("bad_request", `The node's ${name} file is missing.`);
      sidecars[name] = content;
    }
    return sidecars;
  }

  private paths(): { container: string; folder: string } {
    const container: string = homePaths(this.opts.home).test;
    return { container, folder: join(container, "repo") };
  }

  private async ensureFolder(): Promise<string> {
    const { container, folder } = this.paths();
    const user = this.opts.user();
    const outer = await lstat(container).catch(() => null);
    if (outer?.isDirectory() && await this.ownedBy(folder, user) && await asyncExists(join(folder, ".git")) && await this.commitOf(folder, user, sampleRef)) return folder;
    await this.removeFolder();
    await privateDirectory(container, user, this.opts.home);
    await mkdirAs(user, container, "repo");
    try {
      await cp(join(this.opts.sampleProject, "sample"), folder, { recursive: true, dereference: true });
    } catch (error) {
      throw new NodeTestError("bad_request", `The sample project could not be copied: ${errorMessage(error)}`);
    }
    await rm(join(folder, ".git"), { recursive: true, force: true });
    await shareTree(folder, user);
    await gitWork(user, folder, ["init", "-q", "-b", "main"]);
    await gitWork(user, folder, ["add", "-A"]);
    await gitWork(user, folder, ["commit", "-q", "-m", "Sample project"]);
    await gitWork(user, folder, ["update-ref", sampleRef, "HEAD"]);
    await this.commitUpstream(folder, user);
    await this.install(folder, user);
    return folder;
  }

  private async commitUpstream(folder: string, user: string): Promise<void> {
    const upstream: string = join(this.opts.sampleProject, "upstream");
    if (!await asyncExists(upstream)) return;
    await gitWork(user, folder, ["checkout", "-q", "-b", "upstream"]);
    await cp(upstream, folder, { recursive: true, dereference: true });
    await gitWork(user, folder, ["add", "-A"]);
    await gitWork(user, folder, ["commit", "-q", "-m", "Newer base"]);
    await gitWork(user, folder, ["checkout", "-q", "main"]);
  }

  private async install(folder: string, user: string): Promise<void> {
    this.installProblem = null;
    if (!await asyncExists(join(folder, "package-lock.json"))) return;
    const stamp: string = createHash("sha256").update(await readFileAs(user, folder, "package-lock.json")).digest("hex");
    if (await readFileAs(user, folder, installStamp).catch(() => null) === stamp) return;
    const problem = (detail: string): string => `The sample's TypeScript tools could not be installed, so Typecheck, ESLint and Vitest cannot run. Reset the test folder to try again. ${detail}`.trim();
    try {
      const result = await run({
        user,
        argv: ["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"],
        env: await baseEnv(user),
        cwd: folder,
        timeoutMs: installTimeoutMs,
      });
      if (result.timedOut) this.installProblem = problem("npm ci did not finish within 10 minutes.");
      else if (result.code !== 0) this.installProblem = problem(result.stderr.trim().split("\n").slice(-5).join("\n"));
    } catch (error) {
      this.installProblem = problem(`npm could not start: ${errorMessage(error)}`);
    }
    if (!this.installProblem) await writeFileAs(user, folder, installStamp, stamp);
  }

  private async commitOf(folder: string, user: string, ref: string): Promise<string | null> {
    const result = await gitWorkResult(user, folder, ["rev-parse", "--verify", "-q", `${ref}^{commit}`]);
    return result.code === 0 ? result.stdout.trim() : null;
  }

  private async ownedBy(folder: string, user: string): Promise<boolean> {
    const result = await run({ user, argv: ["/bin/sh", "-c", '[ -d "$1" ] && [ ! -L "$1" ] && [ -O "$1" ]', "sh", folder], env: await baseEnv(user), cwd: "/" });
    return result.code === 0;
  }

  private async removeFolder(): Promise<void> {
    const { container, folder } = this.paths();
    const info = await lstat(container).catch(() => null);
    if (!info) return;
    if (info.isSymbolicLink() || !info.isDirectory()) {
      await unlink(container);
      return;
    }
    const user = this.opts.user();
    const keep: boolean = await this.ownedBy(folder, user);
    try {
      for (const name of await readdir(container)) {
        if (name !== "repo" || !keep) await rm(join(container, name), { recursive: true, force: true });
      }
      if (keep) {
        for (const name of await readdir(folder)) {
          const entry = await lstat(join(folder, name));
          if (name !== dependencies || !entry.isDirectory()) await rm(join(folder, name), { recursive: true, force: true });
        }
      }
      return;
    } catch (error) {
      if (user === appUser) throw error;
    }
    const result = await run({
      user,
      argv: ["/bin/sh", "-c", [
        'chmod -R u+rwX -- "$1" 2>/dev/null',
        'find "$1" -mindepth 1 -maxdepth 1 \\( ! -name repo -o "$3" = no \\) -exec rm -rf -- {} +',
        '[ "$3" = no ] || find "$1/repo" -mindepth 1 -maxdepth 1 \\( ! -name "$2" -o ! -type d \\) -exec rm -rf -- {} +',
      ].join("; "), "sh", container, dependencies, keep ? "yes" : "no"],
      env: await baseEnv(user),
      cwd: "/",
    });
    if (result.code !== 0) throw new Error(`the test folder's contents could not be removed: ${result.stderr.trim()}`);
  }


  private async treeOf(folder: string, user: string): Promise<string> {
    const path = (await gitWork(user, folder, ["rev-parse", "--path-format=absolute", "--git-path", "pecore-node-test.index"])).trim();
    const env = { GIT_INDEX_FILE: path };
    try {
      await gitWork(user, folder, ["read-tree", "HEAD"], { env });
      await gitWork(user, folder, ["add", "-A"], { env });
      return (await gitWork(user, folder, ["write-tree"], { env })).trim();
    } finally {
      await run({ user, argv: ["rm", "-f", "--", path], env: await baseEnv(user), cwd: "/" }).catch(() => undefined);
    }
  }
}
