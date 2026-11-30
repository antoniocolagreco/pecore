import { execFile } from "node:child_process";
import { chmod, cp, lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { Accounts, Node, Recipe, Settings } from "@pecore/schemas";
import { AgentServices, protectedUser } from "../../src/accounts/agents";
import { homePaths } from "../../src/home/layout";
import { closeHome, moveLegacyFolders } from "../../src/home/legacy";
import { Engine } from "../../src/main";
import { appUser } from "../../src/runners/process";
import { gitApp } from "../../src/workdir/git-as";
import { forgeHome } from "../forge-project";
import { forgeAccount } from "../fake-forge";
import { createProjectWithRecipes } from "../project";
import { shippedTemplates, tempDir } from "../tmp";

const execFileP = promisify(execFile);
const enabled: boolean = process.env.PECORE_PROTECTED_E2E === "1" && process.platform === "linux";

const whoami = {
  name: "whoami",
  description: "writes the name of the user that runs the node",
  kind: "command",
  script: "id -un > who.txt",
  outcomes: ["done"],
  filesAccess: "write",
  outcomeRules: [{ exitCode: 0, outcome: "done" }],
  timeoutSec: 60,
};

const recipe = {
  name: "whoami-commit",
  description: "write who.txt and commit it",
  start: "write",
  successOutcomes: ["commit:success"],
  nodes: { write: { use: "whoami" }, commit: { use: "git-commit" } },
  edges: [{ from: "write", on: "done", to: "commit" }],
};

const slow = {
  name: "slow",
  description: "runs until stopped",
  kind: "command",
  script: "sleep 30",
  outcomes: ["success"],
  filesAccess: "read",
  outcomeRules: [{ exitCode: 0, outcome: "success" }],
  timeoutSec: 120,
};

const slowRecipe = {
  name: "slow",
  description: "a job that stays running",
  start: "slow",
  successOutcomes: ["slow:success"],
  nodes: { slow: { use: "slow" } },
  edges: [],
};

async function as(user: string, script: string, ...args: string[]): Promise<{ ok: boolean; out: string }> {
  return execFileP("sudo", ["-n", "-u", user, "--", "/bin/sh", "-c", script, "sh", ...args]).then(
    ({ stdout }) => ({ ok: true, out: stdout.trim() }),
    (error: { stdout?: string }) => ({ ok: false, out: (error.stdout ?? "").trim() }),
  );
}

async function admin(script: string): Promise<void> {
  await execFileP("sudo", ["-n", "/bin/sh", "-c", script]);
}

async function until<T>(fn: () => T | undefined | false, ms = 60000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = fn();
    if (value) return value;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function createSampleProject(root: string): Promise<string> {
  const sampleProject: string = join(root, "sample-project");
  const sample: string = join(sampleProject, "sample");
  await mkdir(join(sample, "src"), { recursive: true });
  await writeFile(join(sample, "README.md"), "Sample project\n");
  await writeFile(join(sample, "hello.txt"), "hello\n");
  await writeFile(join(sample, "src", "sample.txt"), "sample\n");
  await mkdir(join(sampleProject, "upstream", "src"), { recursive: true });
  await writeFile(join(sampleProject, "upstream", "src", "sample.txt"), "newer sample\n");
  for (const dir of [sampleProject, sample, join(sample, "src"), join(sampleProject, "upstream"), join(sampleProject, "upstream", "src")]) {
    await chmod(dir, 0o755);
  }
  for (const file of [join(sample, "README.md"), join(sample, "hello.txt"), join(sample, "src", "sample.txt"), join(sampleProject, "upstream", "src", "sample.txt")]) {
    await chmod(file, 0o644);
  }
  return sampleProject;
}

type SavedProcess = { home: string | undefined; path: string | undefined; umask: number };

function saveProcess(): SavedProcess {
  return { home: process.env.HOME, path: process.env.PATH, umask: process.umask() };
}

async function cleanup(engine: Engine | null, root: string | null, saved: SavedProcess): Promise<void> {
  try {
    if (engine) {
      await engine.setProtectedMode(false, true).catch((error: unknown) => console.error(error));
      await engine.shutdown();
    }
  } finally {
    process.env.HOME = saved.home;
    process.env.PATH = saved.path;
    process.umask(saved.umask);
    if (root) {
      await chmod(root, 0o700).catch(() => undefined);
      await execFileP("sudo", ["-n", "rm", "-rf", "--", root]);
    }
  }
}

describe.skipIf(!enabled)("protected mode on a real Linux system (PECORE_PROTECTED_E2E=1, passwordless sudo)", () => {
  it("pushes and opens a pull request as the app user while the workdir command has no forge token", async () => {
    const saved: SavedProcess = saveProcess();
    let root: string | null = null;
    let started: Engine | null = null;
    try {
      const fixture = await forgeHome();
      root = join(fixture.home, "..");
      await chmod(root, 0o711);
      await fixture.forge.createRepo("acme/shop");
      const sampleProject: string = await createSampleProject(root);
      const engine: Engine = await Engine.start({ home: fixture.home, templates: fixture.templates, sampleProject, admin });
      started = engine;
      await createProjectWithRecipes(engine, { id: "shop", name: "Shop", repo: { url: "https://github.com/acme/shop.git", account: forgeAccount.id } }, ["deliver"]);
      const delivery: Recipe = engine.catalog.recipe("deliver")!;
      const write: Node = engine.catalog.node("write-spec")!;
      if (write.kind !== "command") throw new Error("Expected a workdir command.");
      engine.catalog.saveNode(Node.parse({
        ...write, script: 'test -z "${GH_TOKEN:-}" || exit 1\n' + write.script,
      }));
      engine.catalog.saveNode(Node.parse({
        name: "verify-account", description: "Verify the account's isolated process", kind: "command",
        account: "project.account", filesAccess: "none", timeoutSec: 20, outcomes: ["success"],
        outcomeRules: [{ exitCode: 0, outcome: "success" }],
        script: 'test "$GH_TOKEN" = gho_fake && test -z "$(ls -A)" && test "$PWD" = "$PECORE_WORKDIR"',
      }));
      engine.catalog.saveNode(Node.parse({
        name: "verify-none", description: "Verify an isolated process without an account", kind: "command",
        filesAccess: "none", timeoutSec: 20, outcomes: ["success"],
        outcomeRules: [{ exitCode: 0, outcome: "success" }],
        script: 'test -z "$(ls -A)" && test "$PWD" = "$PECORE_WORKDIR"',
      }));
      engine.catalog.saveRecipe(Recipe.parse({
        ...delivery, start: "verify-none", nodes: { ...delivery.nodes, "verify-none": { use: "verify-none" }, verify: { use: "verify-account" } },
        edges: [{ from: "verify-none", on: "success", to: "verify" }, { from: "verify", on: "success", to: "write" }, ...delivery.edges],
      }));
      expect(await engine.reloadProject("shop")).toEqual([]);
      await engine.setProtectedMode(true);
      const { ctx, executor } = engine.project("shop");
      expect(ctx.user).toBe(protectedUser);
      const job: string = await engine.createJob("shop", { title: "Deliver in protected mode", request: "Write and push" });
      await until(() => executor.job(job).state === "succeeded");
      const branch: string = executor.job(job).branch;
      expect(fixture.forge.remoteHead("acme/shop", branch)).toBeTruthy();
      expect((await fixture.forge.state()).prs).toMatchObject([{ head: branch }]);
      expect(ctx.db.db.prepare("SELECT node, os_user FROM node_runs WHERE job_id = ? ORDER BY rowid").all(job)).toEqual([
        { node: "verify-none", os_user: protectedUser }, { node: "verify", os_user: appUser }, { node: "write", os_user: protectedUser }, { node: "commit", os_user: protectedUser },
        { node: "push", os_user: appUser }, { node: "pr", os_user: appUser },
      ]);
    } finally {
      await cleanup(started, root, saved);
    }
  }, 120000);

  it("runs jobs and chats as pecore-agent, which reaches only its own folders and never the app's tokens, and gives the project back to the app when turned off", async () => {
    const saved: SavedProcess = saveProcess();
    let root: string | null = null;
    let started: Engine | null = null;
    try {
      root = await tempDir();
      await chmod(root, 0o711);
      process.env.HOME = join(root, "user");
      await mkdir(process.env.HOME, { mode: 0o700 });
      const home: string = join(process.env.HOME, ".pecore");
      const templates: string = join(root, "templates");
      await cp(shippedTemplates, templates, { recursive: true });
      await writeFile(join(templates, "nodes", "whoami.json"), JSON.stringify(whoami));
      await writeFile(join(templates, "recipes", "whoami-commit.json"), JSON.stringify(recipe));
      const sampleProject: string = await createSampleProject(root);
      const engine: Engine = await Engine.start({ home, templates, sampleProject, admin });
      started = engine;
      await createProjectWithRecipes(engine, { id: "demo", name: "Demo", repo: null }, ["whoami-commit"]);
      const p = homePaths(home);
      const appLogin: string = join(p.harness, appUser, "claude");
      await mkdir(appLogin, { recursive: true, mode: 0o700 });
      await writeFile(join(appLogin, ".credentials.json"), "app-secret\n", { mode: 0o600 });
      await mkdir(p.templateNodes, { recursive: true, mode: 0o700 });
      await writeFile(join(p.templateNodes, "git-commit.json"), "{}\n", { mode: 0o600 });
      await mkdir(p.adapters, { recursive: true, mode: 0o755 });
      await writeFile(join(p.adapters, "version"), "0.0.0-test\n", { mode: 0o644 });

      const testNode = Node.parse({
        name: "whoami-test", description: "writes the test user", kind: "command",
        script: "id -un > who.txt", outcomes: ["success"], filesAccess: "write",
        outcomeRules: [{ exitCode: 0, outcome: "success" }], timeoutSec: 60,
      });
      const testFolder: string = join(homePaths(home).test, "repo");
      const normalId: string = await engine.nodeTests.run({ node: testNode, inputs: {}, sidecars: {} });
      await until(() => engine.nodeTests.get(normalId).state === "completed");
      expect(await readFile(join(testFolder, "who.txt"), "utf8")).toBe(`${appUser}\n`);
      const slow = Node.parse({
        name: "slow-test", description: "waits", kind: "command", script: "sleep 30",
        outcomes: ["success"], filesAccess: "read", outcomeRules: [{ exitCode: 0, outcome: "success" }], timeoutSec: 60,
      });
      const slowId: string = await engine.nodeTests.run({ node: slow, inputs: {}, sidecars: {} });
      await until(() => engine.nodeTests.get(slowId).state === "running");

      await engine.setProtectedMode(true);
      expect((await as(protectedUser, "id -un")).out).toBe(protectedUser);
      expect(await engine.nodeTests.activeView()).toBeNull();
      expect(() => engine.nodeTests.get(slowId)).toThrow();
      expect(await readFile(join(testFolder, "README.md"), "utf8")).toBe("Sample project\n");
      await expect(readFile(join(testFolder, "who.txt"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });

      const testId: string = await engine.nodeTests.run({ node: testNode, inputs: {}, sidecars: {} });
      await until(() => engine.nodeTests.get(testId).state === "completed");
      expect(await readFile(join(testFolder, "who.txt"), "utf8")).toBe(`${protectedUser}\n`);
      const isolated = Node.parse({
        name: "isolated-test", description: "runs without an account in an empty folder", kind: "command",
        script: 'test -z "$(ls -A)"', outcomes: ["success"], filesAccess: "none",
        outcomeRules: [{ exitCode: 0, outcome: "success" }], timeoutSec: 60,
      });
      const isolatedId: string = await engine.nodeTests.run({ node: isolated, inputs: {}, sidecars: {} });
      await until(() => engine.nodeTests.get(isolatedId).state !== "running");
      expect(engine.nodeTests.get(isolatedId)).toMatchObject({ state: "completed", outcome: "success" });
      expect((await execFileP("stat", ["-c", "%U", join(testFolder, ".git", "config")])).stdout.trim()).toBe(protectedUser);
      const shipped = async (name: string): Promise<Node> => Node.parse(JSON.parse(await readFile(join(templates, "nodes", `${name}.json`), "utf8")));
      const commitId: string = await engine.nodeTests.run({ node: await shipped("git-commit"), inputs: {}, sidecars: {} });
      await until(() => engine.nodeTests.get(commitId).state !== "running");
      expect(engine.nodeTests.get(commitId)).toMatchObject({ state: "completed", outcome: "success", outputs: [{ type: "sha" }] });
      const rebaseId: string = await engine.nodeTests.run({ node: await shipped("git-rebase"), inputs: {}, sidecars: {} });
      await until(() => engine.nodeTests.get(rebaseId).state !== "running");
      expect(engine.nodeTests.get(rebaseId)).toMatchObject({ state: "completed", outcome: "success" });
      expect(await readFile(join(testFolder, "src", "sample.txt"), "utf8")).toBe("newer sample\n");

      await closeHome(home);
      const marker: string = join(testFolder, "filter-ran");
      expect((await as(protectedUser, 'printf "%s" "$1" >> "$2"', `[filter "pecore-test"]\n\tclean = touch ${marker}\n`, join(testFolder, ".git", "config"))).ok).toBe(true);
      expect((await as(protectedUser, 'printf "%s" "$1" > "$2"', "* filter=pecore-test\n", join(testFolder, ".gitattributes"))).ok).toBe(true);
      const secondId: string = await engine.nodeTests.run({ node: testNode, inputs: {}, sidecars: {} });
      await until(() => engine.nodeTests.get(secondId).state === "completed");
      expect((await execFileP("stat", ["-c", "%U", marker])).stdout.trim()).toBe(protectedUser);

      const nestedNode = Node.parse({
        name: "nested-test", description: "creates nested files", kind: "command",
        script: "mkdir -p src/generated && printf 'nested\\n' > src/generated/file",
        outcomes: ["success"], filesAccess: "write",
        outcomeRules: [{ exitCode: 0, outcome: "success" }], timeoutSec: 60,
      });
      const nestedId: string = await engine.nodeTests.run({ node: nestedNode, inputs: {}, sidecars: {} });
      await until(() => engine.nodeTests.get(nestedId).state === "completed");
      expect((await as(protectedUser, 'test -f "$1"', join(testFolder, "src", "generated", "file"))).ok).toBe(true);
      await engine.nodeTests.reset();
      expect(await readFile(join(testFolder, "README.md"), "utf8")).toBe("Sample project\n");
      expect((await as(protectedUser, 'test ! -e "$1"', join(testFolder, "src", "generated"))).ok).toBe(true);

      const project = engine.project("demo");
      const job: string = await engine.createJob("demo", { title: "Who runs jobs", request: "write who.txt" });
      await until(() => project.executor.job(job).state === "succeeded");
      expect((await gitApp(join(project.ctx.dir, "repo.git"), ["show", `factory/${job}:who.txt`])).trim()).toBe(protectedUser);

      for (const secret of [join(appLogin, ".credentials.json"), join(project.ctx.dir, "pecore.db"), join(project.ctx.dir, "project.json"), join(p.templateNodes, "git-commit.json"), p.chatsDb]) {
        expect(await as(protectedUser, 'cat -- "$1"', secret), secret).toEqual({ ok: false, out: "" });
      }
      for (const folder of [home, p.harness, join(p.harness, appUser), appLogin, p.projects, p.templates]) {
        expect((await as(protectedUser, 'ls -- "$1"', folder)).ok, folder).toBe(false);
      }

      await mkdir(join(p.chats, "assistant", "session"), { recursive: true, mode: 0o700 });
      await chmod(join(p.chats, "assistant"), 0o700);
      await writeFile(join(p.chats, "assistant", "session", "state.json"), "{}\n", { mode: 0o600 });
      await engine.startAgentChats("http://127.0.0.1:9/mcp", "chat-token");
      expect((await as(protectedUser, 'echo "{}" > "$1"', join(p.chats, "assistant", "session", "state.json"))).ok).toBe(true);
      const chats: string[] = await readdir(p.chats);
      expect(chats).toContain("assistant");
      for (const chat of chats) {
        const token: string = join(p.chats, chat, "mcp-token");
        expect((await execFileP("stat", ["-c", "%U %a", token])).stdout.trim(), token).toBe(`${protectedUser} 600`);
        expect((await as(protectedUser, 'cat -- "$1"', token)).out).toContain("chat-token");
        expect((await as("nobody", 'cat -- "$1"', token)).ok).toBe(false);
        expect((await as(protectedUser, 'echo note > "$1"', join(p.chats, chat, "files-test.txt"))).ok).toBe(true);
      }
      expect((await as("nobody", 'ls -- "$1"', p.chats)).ok).toBe(false);

      const agentHome: string = (await as(protectedUser, 'printf %s "$HOME"')).out;
      expect((await as(protectedUser, 'mkdir -p "$1/.pecore-harness/legacy" "$1/.pecore-chats/x" && echo old-secret > "$1/.pecore-harness/legacy/auth.json" && chmod 600 "$1/.pecore-harness/legacy/auth.json"', agentHome)).ok).toBe(true);
      expect((await as(protectedUser, 'stat -c "%U %a" -- "$1"', join(agentHome, ".pecore-harness", "legacy", "auth.json"))).out).toBe(`${protectedUser} 600`);
      await moveLegacyFolders(home, true);
      expect((await as(protectedUser, 'cat -- "$1"', join(p.harness, protectedUser, "legacy", "auth.json"))).out).toBe("old-secret");
      expect((await as(protectedUser, 'stat -c "%U %a" -- "$1"', join(p.harness, protectedUser, "legacy", "auth.json"))).out).toBe(`${protectedUser} 600`);
      expect((await as(protectedUser, 'test -e "$1/.pecore-harness" || test -e "$1/.pecore-chats"', agentHome)).ok).toBe(false);
      expect((await as("nobody", 'cat -- "$1"', join(p.harness, protectedUser, "legacy", "auth.json"))).ok).toBe(false);

      const accounts = Accounts.parse({ accounts: [{ id: "codex-main", kind: "model", provider: "openai", connector: "codex", login: "subscription" }] });
      const services = new AgentServices({ connectorsDir: join(home, "none"), adaptersDir: join(home, "none"), adapters: {} }, home, () => Settings.parse({ protectedMode: true }), () => accounts);
      const [login] = await services.logins();
      expect(login!.configDir).toBe(join(p.harness, protectedUser, "codex-main"));
      await services.ensureProbeDir(login!);
      expect((await execFileP("stat", ["-c", "%U", join(login!.configDir, "probe")])).stdout.trim()).toBe(protectedUser);
      expect((await as(protectedUser, 'umask 077 && echo agent-secret > "$1"', join(login!.configDir, "auth.json"))).ok).toBe(true);
      expect((await as(protectedUser, 'cat -- "$1"', join(login!.configDir, "auth.json"))).out).toBe("agent-secret");
      expect((await as("nobody", 'cat -- "$1"', join(login!.configDir, "auth.json"))).ok).toBe(false);
      expect((await as("nobody", 'ls -- "$1"', join(p.harness, protectedUser))).ok).toBe(false);

      await engine.setProtectedMode(false, true);
      const repo: string = join(project.ctx.dir, "repo.git");
      expect((await execFileP("find", [repo, join(project.ctx.dir, "work"), "!", "-user", appUser])).stdout).toBe("");
      await gitApp(repo, ["update-ref", "-d", `refs/heads/factory/${job}`]);
      const after: string = await engine.createJob("demo", { title: "Who runs jobs now", request: "write who.txt" });
      await until(() => project.executor.job(after).state === "succeeded");
      expect((await gitApp(repo, ["show", `factory/${after}:who.txt`])).trim()).toBe(appUser);
    } finally {
      await cleanup(started, root, saved);
    }
  }, 300000);

  it("deletes a local-only project folder and a protected job's workdir in protected mode", async () => {
    const saved: SavedProcess = saveProcess();
    let root: string | null = null;
    let started: Engine | null = null;
    try {
      const fixture = await forgeHome();
      root = join(fixture.home, "..");
      await chmod(root, 0o711);
      await writeFile(join(fixture.templates, "nodes", "slow.json"), JSON.stringify(slow));
      await writeFile(join(fixture.templates, "recipes", "slow.json"), JSON.stringify(slowRecipe));
      const folder: string = join(root, "local");
      const sampleProject: string = await createSampleProject(root);
      const engine: Engine = await Engine.start({ home: fixture.home, templates: fixture.templates, sampleProject, admin });
      started = engine;
      await createProjectWithRecipes(engine, { id: "local", name: "Local", repo: null, folder }, ["slow"]);
      await engine.setProtectedMode(true);
      const job: string = await engine.createJob("local", { title: "Stay running", request: "wait" });
      await until(() => engine.project("local").executor.job(job).state === "running");
      await engine.project("local").executor.stop(job);
      const dir: string = engine.projectDir("local");
      expect((await lstat(join(dir, "work", job))).isDirectory()).toBe(true);
      expect((await lstat(folder)).isDirectory()).toBe(true);
      await expect(engine.deleteProject("local", "Wrong")).rejects.toThrow("Type Local");
      await engine.deleteProject("local", "Local");
      await expect(lstat(folder)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(lstat(dir)).rejects.toMatchObject({ code: "ENOENT" });
      expect(engine.projects.has("local")).toBe(false);
    } finally {
      await cleanup(started, root, saved);
    }
  }, 120000);
});
