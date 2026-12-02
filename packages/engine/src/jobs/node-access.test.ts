import { commandFilesAccessNote, Node, Recipe } from "@pecore/schemas";
import type { ForgeAccount } from "@pecore/schemas";
import { afterEach, expect, it, vi } from "vitest";
import { apiProject } from "../../test/api-project";
import * as repository from "../runners/repository";

const account: ForgeAccount = {
  id: "gh-test", kind: "forge", forge: "github", host: "github.com", tool: "gh", user: "tester",
  author: { name: "Test", email: "test@example.com" },
};

afterEach(() => vi.restoreAllMocks());

async function setup(filesAccess: "none" | "read" | "write", script = 'test -e .git && test "$GH_TOKEN" = fixture-token') {
  const fixture = await apiProject();
  const { ctx, executor } = fixture.engine.project("demo");
  ctx.forgeAccount = (id: string) => id === account.id ? account : undefined;
  fixture.engine.catalog.saveNode(Node.parse({
    name: "account-files", description: "Use the job files with an account", kind: "command", account: account.id,
    filesAccess, script, timeoutSec: 30,
    outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
  }));
  fixture.engine.catalog.saveRecipe(Recipe.parse({
    name: "account-files", description: "Use the job files with an account", start: "run",
    nodes: { run: { use: "account-files" } }, ends: [{ from: "run", on: "success", result: "succeeded" }],
  }));
  ctx.db.definition.write({ ...ctx.project, recipes: ["account-files"] });
  expect(await fixture.engine.reloadProject("demo")).toEqual([]);
  return { ...fixture, ctx, executor };
}

it("runs a no-account command with Files Access None in an empty job folder", async () => {
  const t = await apiProject();
  try {
    const { ctx, executor } = t.engine.project("demo");
    t.engine.catalog.saveNode(Node.parse({
      name: "webhook", description: "Call a public endpoint", kind: "command", filesAccess: "none",
      script: 'test -z "$(ls -A)"', timeoutSec: 30, outcomes: ["success"],
      outcomeRules: [{ exitCode: 0, outcome: "success" }],
    }));
    t.engine.catalog.saveRecipe(Recipe.parse({
      name: "webhook", description: "Call a public endpoint", start: "run",
      nodes: { run: { use: "webhook" } }, ends: [{ from: "run", on: "success", result: "succeeded" }],
    }));
    ctx.db.definition.write({ ...ctx.project, recipes: ["webhook"] });
    expect(await t.engine.reloadProject("demo")).toEqual([]);
    const job = await t.engine.createJob("demo", { title: "Webhook", request: "Call the webhook", recipe: "webhook" });
    await expect.poll(() => executor.job(job).state, { timeout: 10_000 }).toBe("succeeded");
  } finally {
    await t.close();
  }
}, 20_000);

it("runs an account command with Files Access Read in the job files in normal mode", async () => {
  vi.spyOn(repository, "repositoryEnv").mockResolvedValue({ GH_TOKEN: "fixture-token" });
  const t = await setup("read");
  try {
    const job = await t.engine.createJob("demo", { title: "Read files", request: "Read the job files", recipe: "account-files" });
    await expect.poll(() => t.executor.job(job).state, { timeout: 10_000 }).toBe("succeeded");
  } finally {
    await t.close();
  }
}, 20_000);

it("runs an account command with Files Access Write in the job files in normal mode", async () => {
  vi.spyOn(repository, "repositoryEnv").mockResolvedValue({ GH_TOKEN: "fixture-token" });
  const t = await setup("write", 'test "$GH_TOKEN" = fixture-token && printf "written\\n" > account-write.txt');
  try {
    const job = await t.engine.createJob("demo", { title: "Write files", request: "Write the job files", recipe: "account-files" });
    await expect.poll(() => t.executor.job(job).state, { timeout: 10_000 }).toBe("succeeded");
    const diff = t.ctx.db.events(job).flatMap((event) => event.type === "node_run.completed" ? event.payload.artifacts : []).find((artifact) => artifact.type === "diff");
    expect(diff).toBeTruthy();
  } finally {
    await t.close();
  }
}, 20_000);

it("fails an account command that changes files with Files Access Read", async () => {
  vi.spyOn(repository, "repositoryEnv").mockResolvedValue({ GH_TOKEN: "fixture-token" });
  const t = await setup("read", "printf 'changed\\n' > account-read.txt");
  try {
    const job = await t.engine.createJob("demo", { title: "Read files", request: "Change the job files", recipe: "account-files" });
    await expect.poll(() => t.executor.job(job).state, { timeout: 10_000 }).toBe("failed");
    expect(t.executor.job(job)).toMatchObject({ failure_reason: "READ_ONLY_VIOLATION" });
  } finally {
    await t.close();
  }
}, 20_000);

it("fails an agent node in protected mode without starting a session", async () => {
  const t = await apiProject();
  try {
    const { ctx, executor } = t.engine.project("demo");
    t.engine.catalog.saveContent("sandbox-agent.md", "Return a result.\n");
    t.engine.catalog.saveNode(Node.parse({
      name: "sandbox-agent", description: "Run an agent", kind: "agent", prompt: "sandbox-agent.md",
      outcomes: ["success"], timeoutSec: 30, agent: { tier: "standard" }, changesFiles: false,
    }));
    t.engine.catalog.saveRecipe(Recipe.parse({
      name: "sandbox-agent", description: "Run an agent", start: "run",
      nodes: { run: { use: "sandbox-agent" } }, ends: [{ from: "run", on: "success", result: "succeeded" }],
    }));
    ctx.db.definition.write({ ...ctx.project, recipes: ["sandbox-agent"] });
    expect(await t.engine.reloadProject("demo")).toEqual([]);
    await t.engine.setProtectedMode(true);
    const job = await t.engine.createJob("demo", { title: "Sandbox", request: "Run the agent", recipe: "sandbox-agent" });
    await expect.poll(() => executor.job(job).state, { timeout: 10_000 }).toBe("failed");
    expect(executor.job(job)).toMatchObject({ failure_reason: "SANDBOX_UNAVAILABLE" });
    expect(ctx.db.events(job).some((event) => event.type === "attempt.started")).toBe(false);
  } finally {
    await t.close();
  }
}, 20_000);

it("refuses an account command that reads the job files in protected mode", async () => {
  const t = await setup("read");
  try {
    t.ctx.settings = { ...t.ctx.settings, protectedMode: true };
    const job = await t.engine.createJob("demo", { title: "Read files", request: "Read the job files", recipe: "account-files" });
    await expect.poll(() => t.executor.job(job).state, { timeout: 10_000 }).toBe("failed");
    expect(t.executor.job(job)).toMatchObject({ failure_reason: "HARNESS_ERROR" });
    const detail = t.ctx.db.events(job).find((event) => event.type === "job.state_changed" && event.payload.state === "failed");
    expect(detail?.payload).toMatchObject({ detail: commandFilesAccessNote });
  } finally {
    await t.close();
  }
}, 20_000);

it("refuses an account command that writes the job files in protected mode", async () => {
  const t = await setup("write");
  try {
    t.ctx.settings = { ...t.ctx.settings, protectedMode: true };
    const job = await t.engine.createJob("demo", { title: "Write files", request: "Write the job files", recipe: "account-files" });
    await expect.poll(() => t.executor.job(job).state, { timeout: 10_000 }).toBe("failed");
    expect(t.executor.job(job)).toMatchObject({ failure_reason: "HARNESS_ERROR" });
    const detail = t.ctx.db.events(job).find((event) => event.type === "job.state_changed" && event.payload.state === "failed");
    expect(detail?.payload).toMatchObject({ detail: commandFilesAccessNote });
  } finally {
    await t.close();
  }
}, 20_000);
