import { describe, expect, it } from "vitest";
import { Accounts } from "@pecore/schemas";
import type { ForgeAccount } from "@pecore/schemas";
import { apiProject } from "../../test/api-project";
import { shippedTemplates } from "../../test/tmp";
import { loadTemplates } from "../definitions/load";
import { prepareJob } from "../jobs/create";
import { repositorySetupDefinition } from "../runners/repository";
import { loadForgeDefaults } from "./defaults";

const cases = [
  { forge: "github", host: "github.com", tool: "gh", create: "gh repo view", awsProfile: undefined },
  { forge: "gitlab", host: "gitlab.example.com", tool: "glab", create: "glab repo view", awsProfile: undefined },
  { forge: "bitbucket", host: "bitbucket.org", tool: "git", create: null, awsProfile: undefined },
  { forge: "git", host: "git.example.com", tool: "git", create: null, awsProfile: undefined },
  { forge: "codecommit", host: "git-codecommit.eu-south-1.amazonaws.com", tool: "aws", create: null, awsProfile: "default" },
] as const;

describe("forge operations", () => {
  it.each(cases)("resolves Delivery for $forge when creating a job", async ({ forge, host, tool, create, awsProfile }) => {
    const { engine, close } = await apiProject();
    try {
      const account: ForgeAccount = { id: "remote", kind: "forge", forge, host, tool, user: "dev", ...(awsProfile ? { awsProfile } : {}), author: { name: "Developer", email: "dev@example.com" } };
      engine.configuration.write({ accounts: Accounts.parse({ accounts: [account] }) });
      await engine.reloadGlobal();
      const { ctx } = engine.project("demo");
      ctx.db.definition.write({ ...ctx.project, repositories: [{ ...ctx.project.repositories[0]!, remote: { url: `https://${host}/team/shop.git`, account: account.id } }], workflows: ["feature-to-pr", "bugfix-to-pr"] });
      expect(await engine.reloadProject("demo")).toEqual([]);
      for (const name of ["feature-to-pr", "bugfix-to-pr"]) {
        const { workflow, definitions } = await prepareJob(engine.project("demo").ctx, name, engine.project("demo").ctx.project.repositories[0]!);
        expect(workflow.nodes.delivery).toMatchObject({ use: "delivery" });
        expect(definitions.nodes.delivery!.definition).toMatchObject({ name: "delivery", kind: "agent", outputs: { success: "pull_request", needs_rework: "feedback" } });
        expect(definitions.nodes["open-pr"]).toBeUndefined();
        expect(ctx.defs.workflows.get(name)?.nodes.delivery).toBeDefined();
      }
      const setup = repositorySetupDefinition(engine.project("demo").ctx, engine.project("demo").ctx.project.repositories[0]!);
      if (create) await expect(setup).resolves.toMatchObject({ definition: { name: "create-repo", script: expect.stringContaining(create) } });
      else await expect(setup).rejects.toThrow("requires an existing repository");
    } finally {
      await close();
    }
  });

  it("keeps the provider definitions outside the template library", async () => {
    const { nodes, errors } = await loadTemplates(shippedTemplates);
    expect(errors).toEqual([]);
    expect([...nodes.keys()].filter((name) => /^(?:github|gitlab|bitbucket|codecommit)-|^git-delivery$/.test(name))).toEqual([]);
    expect(nodes.get("delivery")).toMatchObject({ kind: "agent" });
    expect(nodes.has("open-pr")).toBe(false);
    expect(nodes.has("create-repo")).toBe(false);
    expect((await loadForgeDefaults(shippedTemplates, "bitbucket")).delivery).toBe("bitbucket-pr");
    expect((await loadForgeDefaults(shippedTemplates, "codecommit")).pullRequestCheck).toBe("codecommit-pr-state.sh");
    expect((await loadForgeDefaults(shippedTemplates, "github")).credentialHelper).toBe("!gh auth git-credential");
  });

  it("instantiates Delivery from the shared template without forge-specific files", async () => {
    const { engine, call, close } = await apiProject();
    try {
      const account: ForgeAccount = {
        id: "work-gitlab", kind: "forge", forge: "gitlab", host: "gitlab.example.com", tool: "glab",
        user: "dev", author: { name: "Developer", email: "dev@example.com" },
      };
      engine.configuration.write({ accounts: Accounts.parse({ accounts: [account] }) });
      await engine.reloadGlobal();
      const { ctx } = engine.project("demo");
      ctx.db.definition.write({ ...ctx.project, repositories: [{ ...ctx.project.repositories[0]!, remote: { url: "https://gitlab.example.com/team/shop.git", account: account.id } }], workflows: undefined });
      await engine.reloadProject("demo");
      const result = await call("instantiate", { body: { kind: "workflow", name: "bugfix-to-pr", project: "demo" } });
      expect(ctx.db.catalog.workflow("bugfix-to-pr")?.nodes.delivery?.use).toBe("delivery");
      expect(ctx.db.catalog.workflow("bugfix-to-pr")?.nodes.comment).toBeUndefined();
      expect(result.created).toContain("projects/demo/nodes/delivery.json");
      expect(result.created.some((path) => /github-|gitlab-/.test(path))).toBe(false);
    } finally {
      await close();
    }
  });
});
