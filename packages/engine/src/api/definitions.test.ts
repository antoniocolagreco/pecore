import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Node, Workflow } from "@pecore/schemas";
import type { DefinitionEntry, LiveMessage } from "@pecore/schemas";
import { apiProject } from "../../test/api-project";
import { testConfiguration } from "../../test/configuration";
import { definitionOperations } from "./routes/definitions";

describe("definition routes", () => {
  it.each([
    { label: "Command", kind: "command", minimum: 30, fields: { script: "true", filesAccess: "read", outcomeRules: [{ exitCode: 0, outcome: "success" }] } },
    { label: "Agent", kind: "agent", minimum: 600, fields: { prompt: "wait-check.md", agent: { tier: "standard" }, filesAccess: "read" } },
  ])("refuses the $label wait interval below $minimum seconds on save", async ({ kind, minimum, fields }) => {
    const { call, close, engine } = await apiProject();
    try {
      const path: string = "templates/nodes/wait-check.json";
      const node = { ...fields, name: "wait-check", kind, description: "Check for readiness", outcomes: ["success"], timeoutSec: 60 };
      const message: string = `The minimum check interval is ${minimum} seconds.`;
      const below: string = JSON.stringify({ ...node, wait: { intervalSec: minimum - 1, timeoutSec: 1800 } });
      expect((await call("validateDefinition", { body: { path, content: below } })).errors).toMatchObject([{ path: "wait.intervalSec", message }]);
      await expect(call("saveDefinition", { params: { path }, body: { content: below, baseSha256: null } })).rejects.toMatchObject({ status: 400, message: expect.stringContaining(message) });
      const fractional: string = JSON.stringify({ ...node, wait: { intervalSec: minimum - 0.5, timeoutSec: 1800 } });
      await expect(call("saveDefinition", { params: { path }, body: { content: fractional, baseSha256: null } })).rejects.toMatchObject({ status: 400, message: expect.stringContaining(message) });
      expect(engine.catalog.node(node.name)).toBeNull();
      if (kind === "agent") {
        await call("saveDefinition", { params: { path: "templates/nodes/wait-check.md" }, body: { content: "Check for readiness.", baseSha256: null } });
      }
      const wait = { intervalSec: minimum, timeoutSec: 1800 };
      await call("saveDefinition", { params: { path }, body: { content: JSON.stringify({ ...node, wait }), baseSha256: null } });
      const { content } = await call("getDefinition", { params: { path } });
      expect(Node.parse(JSON.parse(content))).toMatchObject({ wait });
    } finally {
      await close();
    }
  });

  it("lists, reads and saves a project file with its hash; a stale hash is 409, an invalid file is 400", async () => {
    const { engine, call, close } = await apiProject();
    const live: LiveMessage[] = [];
    engine.on("live", (m: LiveMessage) => live.push(m));
    engine.catalog.saveNode(Node.parse({
      kind: "command", filesAccess: "none", timeoutSec: 120, name: "create-repo", description: "Project setup template", account: "project.account",
      outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
    }), true);
    const nodes = await call("listDefinitions", { query: { dir: "templates/nodes" } });
    expect(nodes.some(({ path }) => path === "templates/nodes/create-repo.json")).toBe(false);
    await expect(call("getDefinition", { params: { path: "templates/nodes/create-repo.json" } })).rejects.toMatchObject({ status: 404 });
    await expect(call("instantiate", { body: { kind: "node", name: "create-repo", project: "demo" } })).rejects.toMatchObject({ status: 404 });
    expect(nodes.find((n) => n.path === "templates/nodes/human-code-review.json")).toMatchObject({ value: { kind: "human", interface: "code-review" }, errors: [] });
    expect(nodes.some((n) => n.path === "templates/nodes/git-commit.json")).toBe(true);
    expect(nodes.some((n) => n.path === "templates/nodes/git-commit.sh")).toBe(false);
    expect((await call("listDefinitions", { query: { dir: "projects/demo/workflows" } })).map((r) => r.path)).toEqual(["templates/workflows/reviewed.json"]);

    const file = await call("getDefinition", { params: { path: "projects/demo/project.json" } });
    const edited = JSON.stringify({ ...(JSON.parse(file.content) as object), name: "Demo renamed" }, null, 2);
    await expect(call("saveDefinition", { params: { path: "projects/demo/project.json" }, body: { content: edited, baseSha256: "0".repeat(64) } })).rejects.toMatchObject({ status: 409 });
    await expect(call("saveDefinition", { params: { path: "projects/demo/project.json" }, body: { content: "{", baseSha256: file.sha256 } })).rejects.toMatchObject({ status: 400 });
    const saved = await call("saveDefinition", { params: { path: "projects/demo/project.json" }, body: { content: edited, baseSha256: file.sha256 } });
    expect((await call("getProject", { params: { id: "demo" } })).project?.name).toBe("Demo renamed");
    expect(live).toContainEqual({ type: "definition.changed", path: "projects/demo/project.json", sha256: saved.sha256 });
    await close();
  });

  it("validates names and paths", async () => {
    const { call, close } = await apiProject();
    const node = JSON.stringify({ name: "other", description: "x", kind: "human", interface: "decision", outcomes: ["ok"] });
    expect((await call("validateDefinition", { body: { path: "templates/nodes/mine.json", content: node } })).errors).toContainEqual(expect.objectContaining({ path: "name" }));
    await expect(call("getDefinition", { params: { path: "templates/../settings.json" } })).rejects.toMatchObject({ status: 400 });
    await expect(call("getDefinition", { params: { path: "templates/other/x.json" } })).rejects.toMatchObject({ status: 400 });
    await expect(call("getDefinition", { params: { path: "projects/nope/project.json" } })).rejects.toMatchObject({ status: 404 });
    await expect(call("getDefinition", { params: { path: "templates/nodes/missing.json" } })).rejects.toMatchObject({ status: 404 });
    await close();
  });

  it("rejects a former Tracker node during validation and save", async () => {
    const { engine, call, close } = await apiProject();
    try {
      const path: string = "templates/nodes/old-tracker.json";
      const content: string = JSON.stringify({
        kind: "tracker", name: "old-tracker", description: "Read a ticket", provider: "github", account: "project.account",
        script: "echo ticket", outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
      });
      expect((await call("validateDefinition", { body: { path, content } })).errors).toMatchObject([
        { path: "kind", message: "Choose Agent, Command or Human." },
      ]);
      await expect(call("saveDefinition", { params: { path }, body: { content, baseSha256: null } })).rejects.toMatchObject({ status: 400 });
      expect(engine.catalog.node("old-tracker")).toBeNull();
    } finally {
      await close();
    }
  });

  it("deletes unused templates and protects references and newer revisions", async () => {
    const { engine, call, close } = await apiProject();
    try {
      const live: LiveMessage[] = [];
      engine.on("live", (message: LiveMessage) => live.push(message));
      const node: string = "templates/nodes/delete-me.json";
      const workflow: string = "templates/workflows/delete-me.json";
      const { sha256: nodeHash } = await call("saveDefinition", { params: { path: node }, body: {
        content: JSON.stringify({ name: "delete-me", description: "Decide", kind: "human", interface: "decision", outcomes: ["yes"] }),
        baseSha256: null,
      } });
      const usage = () => call("getNodeTemplateUsage", { params: { name: "delete-me" } });
      expect(await usage()).toEqual([]);
      const { sha256: workflowHash } = await call("saveDefinition", { params: { path: workflow }, body: {
        content: JSON.stringify({
          name: "delete-me", description: "Decide", start: "decision",
          nodes: { decision: { use: "delete-me" } }, edges: [], ends: [{ from: "decision", on: "yes", result: "succeeded" }],
        }),
        baseSha256: null,
      } });
      expect(await usage()).toEqual(["workflow delete-me"]);
      await expect(call("deleteTemplate", { params: { path: node }, body: { baseSha256: nodeHash } })).rejects.toThrow("workflow delete-me");
      const assigned: string = "templates/workflows/reviewed.json";
      expect(await call("getNodeTemplateUsage", { params: { name: "write-hello" } })).toEqual(["workflow reviewed"]);
      const { sha256: assignedHash } = await call("getDefinition", { params: { path: assigned } });
      await expect(call("deleteTemplate", { params: { path: assigned }, body: { baseSha256: assignedHash } })).rejects.toThrow("project demo");
      await expect(call("deleteTemplate", { params: { path: workflow }, body: { baseSha256: "0".repeat(64) } })).rejects.toMatchObject({ status: 409 });

      await expect(call("deleteTemplate", { params: { path: workflow }, body: { baseSha256: workflowHash } })).resolves.toEqual({ ok: true });
      expect(await usage()).toEqual([]);
      await expect(call("deleteTemplate", { params: { path: node }, body: { baseSha256: nodeHash } })).resolves.toEqual({ ok: true });
      for (const path of [node, workflow]) {
        await expect(call("getDefinition", { params: { path } })).rejects.toMatchObject({ status: 404 });
        expect(live).toContainEqual({ type: "definition.changed", path, sha256: null });
      }
    } finally {
      await close();
    }
  });

  it("stores tags on the node template and returns them in the catalogue", async () => {
    const { engine, call, close } = await apiProject();
    try {
      const path: string = "templates/nodes/tagged.json";
      const content: string = JSON.stringify({
        name: "tagged", description: "Tagged node", kind: "human", interface: "decision", outcomes: ["yes"],
        tags: ["github", "Human", "pull request"],
      });
      await call("saveDefinition", { params: { path }, body: { content, baseSha256: null } });
      expect(engine.catalog.node("tagged")).toMatchObject({ kind: "human", interface: "decision", tags: ["github", "pull request"] });
      const nodes: DefinitionEntry[] = await call("listDefinitions", { query: { dir: "templates/nodes" } });
      expect(nodes.find((entry) => entry.path === path)).toMatchObject({ value: { tags: ["github", "pull request"] } });
    } finally {
      await close();
    }
  });

  it("lists Review Spec and Write Spec in the palette and the shipped workflows that use them", async () => {
    const { call, close } = await apiProject();
    try {
      const nodes: DefinitionEntry[] = await call("listDefinitions", { query: { dir: "templates/nodes" } });
      const reviewer: DefinitionEntry | undefined = nodes.find(({ path }) => path === "templates/nodes/review-spec.json");
      expect(Node.parse(reviewer?.value)).toMatchObject({
        name: "review-spec",
        description: "Checks the job's spec against the code: completes acceptance criteria, test cases and interfaces, asks when something is unclear, or rejects it with the reason.",
        outcomes: ["success", "rejected"],
        outputs: { success: "spec", rejected: "feedback" },
      });
      const writer: DefinitionEntry | undefined = nodes.find(({ path }) => path === "templates/nodes/write-spec.json");
      expect(Node.parse(writer?.value)).toMatchObject({
        name: "write-spec",
        outcomes: ["success"],
        outputs: { success: "spec" },
        filesAccess: "read",
      });
      expect(nodes.some(({ path }) => path === "templates/nodes/spec-writer.json")).toBe(false);
      const workflows: DefinitionEntry[] = await call("listDefinitions", { query: { dir: "templates/workflows" } });
      for (const name of ["feature-to-pr", "feature-to-local-commit", "bugfix-to-pr"]) {
        const workflow: DefinitionEntry | undefined = workflows.find(({ path }) => path === `templates/workflows/${name}.json`);
        expect(Workflow.parse(workflow?.value).nodes.spec).toMatchObject({ use: "review-spec" });
      }
    } finally {
      await close();
    }
  });

  it("lists Human Code Review and Human Report Review in the palette and the shipped workflows that use them", async () => {
    const { call, close } = await apiProject();
    try {
      const nodes: DefinitionEntry[] = await call("listDefinitions", { query: { dir: "templates/nodes" } });
      const codeReviewer: DefinitionEntry | undefined = nodes.find(({ path }) => path === "templates/nodes/human-code-review.json");
      expect(Node.parse(codeReviewer?.value)).toMatchObject({
        name: "human-code-review",
        description: "The user reviews the diff since the last human approval, with risky snippets first, and approves, asks for changes or rejects",
        interface: "code-review",
        outcomes: ["approved", "changes_requested", "rejected"],
        outputs: { approved: "code_review", changes_requested: "code_review", rejected: "code_review" },
      });
      const reportReviewer: DefinitionEntry | undefined = nodes.find(({ path }) => path === "templates/nodes/human-report-review.json");
      expect(Node.parse(reportReviewer?.value)).toMatchObject({
        name: "human-report-review",
        description: "The user reviews a report and approves, asks for changes or rejects",
        interface: "report-review",
        outcomes: ["approved", "changes_requested", "rejected"],
        outputs: { changes_requested: "feedback" },
      });
      expect(nodes.some(({ path }) => path === "templates/nodes/human-review.json")).toBe(false);
      const workflows: DefinitionEntry[] = await call("listDefinitions", { query: { dir: "templates/workflows" } });
      for (const name of ["feature-to-pr", "feature-to-local-commit", "bugfix-to-pr"]) {
        const workflow: DefinitionEntry | undefined = workflows.find(({ path }) => path === `templates/workflows/${name}.json`);
        expect(Workflow.parse(workflow?.value).nodes.human).toMatchObject({ use: "human-code-review" });
      }
    } finally {
      await close();
    }
  });

  it("blocks deletion when a project has a local workflow that uses the node", async () => {
    const { engine, call, close } = await apiProject();
    try {
      const path: string = "templates/nodes/write-hello.json";
      const { sha256, content } = await call("getDefinition", { params: { path } });
      const { ctx } = engine.project("demo");
      ctx.db.catalog.saveNode(Node.parse(JSON.parse(content)));
      ctx.db.catalog.saveWorkflow(Workflow.parse({
        name: "local", description: "Write a file", start: "write",
        nodes: { write: { use: "write-hello" } }, edges: [], ends: [{ from: "write", on: "done", result: "succeeded" }],
      }));
      ctx.db.definition.write({ ...ctx.project, workflows: undefined });
      expect(await engine.reloadProject("demo")).toEqual([]);

      expect(await call("getNodeTemplateUsage", { params: { name: "write-hello" } })).toContain("workflow local in project demo");
      await expect(call("deleteTemplate", { params: { path }, body: { baseSha256: sha256 } })).rejects.toThrow("workflow local in project demo");
    } finally {
      await close();
    }
  });

  it("lists bundled SVGs and saves reusable icons through the template definition store", async () => {
    const { call, close } = await apiProject();
    try {
      const bundled: DefinitionEntry[] = await call("listDefinitions", { query: { dir: "templates/icons" } });
      expect(bundled.map(({ path }) => path)).toContain("templates/icons/node-review-spec.svg");
      expect(bundled.map(({ path }) => path)).toContain("templates/icons/node-human-code-review.svg");
      expect(bundled.map(({ path }) => path)).toContain("templates/icons/node-human-report-review.svg");
      expect(bundled.flatMap(({ errors }) => errors)).toEqual([]);
      const path: string = "templates/icons/compass.svg";
      const content: string = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="m4 4 16 8-16 8 4-8z"/></svg>';
      await call("saveDefinition", { params: { path }, body: { content, baseSha256: null } });
      expect((await call("getDefinition", { params: { path } })).content).toBe(content);
      expect((await call("listDefinitions", { query: { dir: "templates/icons" } })).find((entry) => entry.path === path)?.value).toBe(content);
      const invalid: string = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><script/></svg>';
      await expect(call("saveDefinition", { params: { path: "templates/icons/invalid.svg" }, body: { content: invalid, baseSha256: null } }))
        .rejects.toMatchObject({ status: 400 });
      const node: string = JSON.stringify({ name: "mine", description: "Decide", icon: "compass", kind: "human", interface: "decision", outcomes: ["ok"] });
      await call("saveDefinition", { params: { path: "templates/nodes/mine.json" }, body: { content: node, baseSha256: null } });
      expect(JSON.parse((await call("getDefinition", { params: { path: "templates/nodes/mine.json" } })).content)).toMatchObject({ icon: "compass" });
    } finally {
      await close();
    }
  });

  it("assigns a shared workflow without copying its files or creating a queue item", async () => {
    const { engine, call, close } = await apiProject();
    const r = await call("instantiate", { body: { kind: "workflow", name: "feature-to-local-commit", project: "demo" } });
    expect(r.created).toEqual(["templates/workflows/feature-to-local-commit.json"]);
    expect(await call("listQueue", { query: { state: "open" } })).toEqual([]);
    expect(engine.project("demo").ctx.project.workflows).toEqual(["reviewed", "feature-to-local-commit"]);
    expect(existsSync(join(engine.projectDir("demo"), "nodes"))).toBe(false);
    const again = await call("instantiate", { body: { kind: "workflow", name: "feature-to-local-commit", project: "demo" } });
    expect(again).toMatchObject({ created: [], kept: ["templates/workflows/feature-to-local-commit.json"] });
    await close();
  });

  it("refuses to add or save a workflow that needs a remote repository in a local project (decision 72)", async () => {
    const { engine, call, close } = await apiProject();
    const refusal = "Delivery needs a remote repository. Add one in Project Settings or remove this step.";
    await expect(call("instantiate", { body: { kind: "workflow", name: "feature-to-pr", project: "demo" } })).rejects.toThrow(refusal);
    expect(existsSync(join(engine.projectDir("demo"), "workflows", "feature.json"))).toBe(false);
    expect(existsSync(join(engine.projectDir("demo"), "nodes", "delivery.json"))).toBe(false);
    const result = await definitionOperations(engine).instantiate({ kind: "workflow", name: "feature-to-pr", project: "demo" });
    expect(result.errors.map(({ message }) => message)).toContain(refusal);
    expect(await call("listQueue", { query: { state: "open" } })).toEqual([]);
    const content = JSON.stringify({ name: "push", description: "commit and push", start: "commit",
      nodes: { commit: { use: "git-commit" }, push: { use: "git-push" } }, edges: [{ from: "commit", on: "success", to: "push" }],
      ends: [
        { from: "commit", on: "failure", result: "failed" },
        { from: "push", on: "success", result: "succeeded" },
        { from: "push", on: "failure", result: "failed" },
      ] });
    await call("saveDefinition", { params: { path: "templates/workflows/push.json" }, body: { content, baseSha256: null } });
    const pushRefusal = "Git Push needs a remote repository. Add one in Project Settings or remove this step.";
    await expect(call("instantiate", { body: { kind: "workflow", name: "push", project: "demo" } })).rejects.toThrow(pushRefusal);
    expect(existsSync(join(engine.projectDir("demo"), "workflows", "push.json"))).toBe(false);
    expect((await call("instantiate", { body: { kind: "workflow", name: "feature-to-local-commit", project: "demo" } })).created).toContain("templates/workflows/feature-to-local-commit.json");
    await close();
  });

  it("gives a re-added repository a new ID when the old one has history or files left", async () => {
    const { call, close } = await apiProject();
    try {
      const path = "projects/demo/project.json";
      const read = async (): Promise<{ repositories: { id: string }[]; sha256: string; content: string }> => {
        const file = await call("getDefinition", { params: { path } });
        return { ...(JSON.parse(file.content) as { repositories: { id: string }[] }), sha256: file.sha256, content: file.content };
      };
      const save = async (repositories: object[]): Promise<unknown> => {
        const { content, sha256 } = await read();
        return call("saveDefinition", { params: { path }, body: { content: JSON.stringify({ ...(JSON.parse(content) as object), repositories }), baseSha256: sha256 } });
      };
      const [demo] = (await read()).repositories;
      await save([demo!, { ...demo!, id: "docs" }]);
      await save([demo!]);
      await save([demo!, { ...demo!, id: "docs" }]);
      expect((await read()).repositories.map(({ id }) => id)).toEqual(["demo", "docs-2"]);
    } finally {
      await close();
    }
  });

  it("removes a repository only when all its jobs are archived and keeps their history", async () => {
    const { call, close } = await apiProject();
    try {
      const path = "projects/demo/project.json";
      type Repositories = { repositories: { id: string }[] };
      const read = async (): Promise<{ repositories: { id: string }[]; sha256: string }> => {
        const file = await call("getDefinition", { params: { path } });
        return { ...(JSON.parse(file.content) as Repositories), sha256: file.sha256 };
      };
      const save = async (repositories: object[]): Promise<unknown> => {
        const file = await call("getDefinition", { params: { path } });
        const content: string = JSON.stringify({ ...(JSON.parse(file.content) as object), repositories });
        return call("saveDefinition", { params: { path }, body: { content, baseSha256: file.sha256 } });
      };
      const [demo] = (await read()).repositories;
      const docs = { ...demo!, id: "docs" };
      await save([demo!, docs]);
      const { id } = await call("createJob", { body: { project: "demo", title: "Write docs", request: "x", repositoryId: "docs" } });
      const refusal: string = "Archive the jobs for repository docs before removing it.";
      await expect(save([demo!])).rejects.toMatchObject({ status: 409, message: refusal });
      await call("stopJob", { params: { id } });
      await expect(save([demo!])).rejects.toMatchObject({ status: 409, message: refusal });
      await expect(save([])).rejects.toMatchObject({ status: 400 });
      await call("archiveJob", { params: { id } });
      await save([demo!]);
      expect((await read()).repositories.map(({ id: repositoryId }) => repositoryId)).toEqual(["demo"]);
      expect((await call("getJob", { params: { id } })).job).toMatchObject({ id, repositoryId: "docs", archived: true });
      expect((await call("listJobs", { query: { project: "demo", archived: "true" } })).map((job) => job.id)).toEqual([id]);
      await save([demo!, docs]);
      expect((await read()).repositories.map(({ id: repositoryId }) => repositoryId)).toEqual(["demo", "docs-2"]);
      await save([demo!]);
      await save([demo!, docs]);
      expect((await read()).repositories.map(({ id: repositoryId }) => repositoryId)).toEqual(["demo", "docs-3"]);
    } finally {
      await close();
    }
  });
});

describe("global configuration routes", () => {
  it("returns the default settings", async () => {
    const { home, engine, call, close } = await apiProject();
    try {
      expect(await engine.reloadGlobal()).toEqual([]);
      const settings = await call("getSettings");
      expect(settings.value.limits).toEqual({ jobs: 4, agents: 4 });
      expect(settings.value.pullRequestCheckSec).toBe(3600);
      expect(settings.value.jobsWaitingForMerge).toBe(10);
      expect(engine.projectDir("demo")).toBe(join(home, "projects", "demo"));
      await expect(call("listDefinitions", { query: { dir: "connectors" } })).rejects.toMatchObject({ status: 400 });
    } finally {
      await close();
    }
  });

  it("saves settings with the hash and rolls back a profile that names a missing account", async () => {
    const { home, engine, call, close } = await apiProject();
    const s = await call("getSettings");
    await call("putSettings", { body: { value: { ...s.value, pullRequestCheckSec: 60 }, baseSha256: s.sha256 } });
    expect(engine.global().settings.pullRequestCheckSec).toBe(60);
    await expect(call("putSettings", { body: { value: { ...s.value, pullRequestCheckSec: 90 }, baseSha256: s.sha256 } })).rejects.toMatchObject({ status: 409 });
    const p = await call("getProfiles");
    const bad = { profiles: [{ id: "p1", account: "ghost", model: "m", effort: null }] };
    await expect(call("putProfiles", { body: { value: bad, baseSha256: p.sha256 } })).rejects.toMatchObject({ status: 400 });
    expect(engine.global().profiles.profiles).toEqual([]);
    expect((await call("getProfiles")).sha256).toBe(p.sha256);
    expect(await testConfiguration(home, (config) => config.settings())).toMatchObject({ pullRequestCheckSec: 60 });
    await close();
  });

  it("keeps knowledge flat, refuses broken links, and uploads, renames and deletes files with their links", async () => {
    const { engine, call, close } = await apiProject();
    try {
      const dir: string = join(engine.projectDir("demo"), "knowledge");
      const path = (name: string): string => `projects/demo/knowledge/${name}`;
      await expect(call("saveDefinition", { params: { path: "projects/demo/knowledge/docs/a.md" }, body: { content: "# A\n", baseSha256: null } })).rejects.toMatchObject({ status: 400 });
      await expect(call("saveDefinition", { params: { path: path("bad name.md") }, body: { content: "# A\n", baseSha256: null } })).rejects.toMatchObject({ status: 400 });
      await expect(call("saveDefinition", { params: { path: path("guide.md") }, body: { content: "# Guide\n\nSee [n](naming.md).\n", baseSha256: null } }))
        .rejects.toMatchObject({ status: 400, message: expect.stringContaining("line 3: naming.md is not a knowledge file of this project") });
      const checked = await call("validateDefinition", { body: { path: path("guide.md"), content: "# Guide\n# Again\n" } });
      expect(checked.errors).toEqual([]);
      expect(checked.warnings).toContainEqual(expect.objectContaining({ line: 2, message: expect.stringContaining("line 2:") }));

      expect(await call("uploadKnowledge", { params: { id: "demo" }, body: { files: [
        { name: "guide.md", content: "# Guide\n\nSee [n](naming.md).\n" },
        { name: "naming.md", content: "# Naming\n\nBack to [guide](guide.md).\n" },
      ] } })).toEqual({ saved: [path("guide.md"), path("naming.md")], removedLinks: [] });
      await expect(call("uploadKnowledge", { params: { id: "demo" }, body: { files: [{ name: "guide.md", content: "# Other\n" }] } })).rejects.toMatchObject({ status: 409 });
      expect(await call("uploadKnowledge", { params: { id: "demo" }, body: { files: [{ name: "extra.md", content: "See [x](nope.md) and [g](guide.md).\n" }] } }))
        .toEqual({ saved: [path("extra.md")], removedLinks: [{ file: "extra.md", link: "nope.md" }] });
      expect(await readFile(join(dir, "extra.md"), "utf8")).toBe("See x and [g](guide.md).\n");
      await call("deleteKnowledge", { params: { id: "demo", name: "extra.md" } });
      const listed: DefinitionEntry[] = await call("listDefinitions", { query: { dir: "projects/demo/knowledge" } });
      expect(listed.map((entry) => [entry.path, entry.value])).toEqual([[path("guide.md"), { links: ["naming.md"] }], [path("naming.md"), { links: ["guide.md"] }]]);

      expect(await call("renameKnowledge", { params: { id: "demo" }, body: { from: "naming.md", to: "names.md" } })).toEqual({ updated: [path("guide.md")] });
      expect(await readFile(join(dir, "guide.md"), "utf8")).toBe("# Guide\n\nSee [n](names.md).\n");
      expect(existsSync(join(dir, "naming.md"))).toBe(false);
      await expect(call("renameKnowledge", { params: { id: "demo" }, body: { from: "names.md", to: "guide.md" } })).rejects.toMatchObject({ status: 409 });
      await expect(call("renameKnowledge", { params: { id: "demo" }, body: { from: "gone.md", to: "other.md" } })).rejects.toMatchObject({ status: 404 });

      await call("deleteKnowledge", { params: { id: "demo", name: "names.md" } });
      expect(existsSync(join(dir, "names.md"))).toBe(false);
      await expect(call("deleteKnowledge", { params: { id: "demo", name: "names.md" } })).rejects.toMatchObject({ status: 404 });
    } finally {
      await close();
    }
  });
});
