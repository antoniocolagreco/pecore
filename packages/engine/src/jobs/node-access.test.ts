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

async function setup(filesAccess: "none" | "read" | "write") {
  const fixture = await apiProject();
  const { ctx, executor } = fixture.engine.project("demo");
  ctx.forgeAccount = (id: string) => id === account.id ? account : undefined;
  fixture.engine.catalog.saveNode(Node.parse({
    name: "account-files", description: "Use the job files with an account", kind: "command", account: account.id,
    filesAccess, script: 'test -e .git && test "$GH_TOKEN" = fixture-token', timeoutSec: 30,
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
