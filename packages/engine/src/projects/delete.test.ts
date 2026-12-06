import { mkdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { apiProject } from "../../test/api-project";
import { forgeHome, until } from "../../test/forge-project";
import { createProjectWithWorkflows } from "../../test/project";
import { tempDir } from "../../test/tmp";
import { definitionOperations } from "../api/routes/definitions";
import { Engine } from "../main";
import { checkProjectFolder } from "./delete";

let savedHome: string | undefined;

beforeEach(() => {
  savedHome = process.env.HOME;
});

afterEach(() => {
  process.env.HOME = savedHome;
});

const exists = (path: string) => stat(path).then(
  () => true,
  () => false,
);

async function saveProject(engine: Engine, id: string, folder: string | null): Promise<void> {
  const { getDefinition, saveDefinition } = definitionOperations(engine).handlers;
  const params = { path: `projects/${id}/project.json` };
  const file = await getDefinition({ params, query: undefined, body: undefined });
  const project = JSON.parse(file.content) as { repositories: Record<string, unknown>[] };
  const repositories = [{ ...project.repositories[0]!, folder }, ...project.repositories.slice(1)];
  await saveDefinition({ params, query: undefined, body: { content: JSON.stringify({ ...project, repositories }), baseSha256: file.sha256 } });
}

describe("project deletion", () => {
  it("removes the project folder and PE/CORE's data and leaves the remote repository and pull requests untouched", async () => {
    const { forge, home, templates } = await forgeHome();
    await forge.createRepo("acme/shop");
    await forge.set({ prs: [{ number: 1, url: "https://github.com/acme/shop/pull/1", repo: "acme/shop", head: "factory/existing", base: "main", title: "Existing", body: "", state: "OPEN" }] });
    const folder: string = join(dirname(home), "shop");
    const engine: Engine = await Engine.start({ home, templates });
    try {
      await engine.createProject({ id: "shop", name: "Shop", repositories: [{ id: "repository", remote: { url: "https://github.com/acme/shop.git", account: "gh-test" }, folder }] });
      await writeFile(join(folder, "notes.md"), "mine\n");
      const dir: string = engine.projectDir("shop");
      const remote = await forge.state();
      await engine.deleteProject("shop");
      expect(await exists(folder)).toBe(false);
      expect(await exists(dir)).toBe(false);
      expect(await forge.state()).toEqual(remote);
      expect(engine.projects.has("shop")).toBe(false);
    } finally {
      await engine.shutdown();
    }
  });

  it("refuses a project folder that became a symbolic link and keeps the project", async () => {
    const { forge, home, templates } = await forgeHome();
    await forge.createRepo("acme/shop");
    const folder: string = join(dirname(home), "shop");
    const outside: string = join(dirname(home), "outside");
    await mkdir(outside);
    await writeFile(join(outside, "keep.txt"), "keep\n");
    const engine: Engine = await Engine.start({ home, templates });
    try {
      await engine.createProject({ id: "shop", name: "Shop", repositories: [{ id: "repository", remote: { url: "https://github.com/acme/shop.git", account: "gh-test" }, folder }] });
      await rm(folder, { recursive: true });
      await symlink(outside, folder, "dir");
      await expect(engine.deleteProject("shop")).rejects.toThrow("symbolic link");
      expect(await exists(join(outside, "keep.txt"))).toBe(true);
      expect(engine.projects.has("shop")).toBe(true);
    } finally {
      await engine.shutdown();
    }
  });

  it("checks every destructive path against the filesystem root, home, PE/CORE data, other projects and symbolic links", async () => {
    const root: string = await tempDir();
    const home: string = join(root, "home");
    const code: string = join(root, "code");
    await mkdir(home);
    await mkdir(code);
    await mkdir(join(home, "projects", "a"), { recursive: true });
    const file: string = join(root, "file");
    await writeFile(file, "x");
    const linked: string = join(root, "linked");
    const link: string = join(root, "link");
    await mkdir(linked);
    await symlink(linked, link, "dir");
    const real: string = join(root, "real");
    const parent: string = join(root, "parent");
    await mkdir(join(real, "code"), { recursive: true });
    await symlink(real, parent, "dir");

    const rejected: [string, string, RegExp][] = [
      ["empty", "", /absolute path/],
      ["dot", ".", /absolute path/],
      ["dot dot", "..", /absolute path/],
      ["filesystem root", sep, /filesystem root/],
      ["home", homedir(), /home folder/],
      ["parent of home", dirname(homedir()), /home folder|filesystem root/],
      ["PE/CORE home", home, /overlaps/],
      ["inside PE/CORE home", join(home, "projects", "a"), /overlaps/],
      ["a file", file, /not a folder/],
      ["a final symbolic link", link, /symbolic link/],
      ["another project's folder", code, /another project/],
      ["a folder inside another project", code, /another project/],
    ];
    for (const [label, path, message] of rejected) {
      const others: string[] = label === "another project's folder" ? [code]
        : label === "a folder inside another project" ? [join(code, "nested")]
          : [];
      await expect(checkProjectFolder(path, home, others), label).rejects.toThrow(message);
    }
    expect(await checkProjectFolder(null, home)).toBeNull();
    expect(await checkProjectFolder(join(root, "missing"), home)).toBeNull();
    expect(await checkProjectFolder(code, home)).toBe(code);
    expect(await checkProjectFolder(code, home, [join(root, "outside")])).toBe(code);
    expect(await checkProjectFolder(join(parent, "code"), home)).toBe(join(await realpath(real), "code"));
  });

  it("refuses project folders shared with or nested around another project, at creation and in Settings", async () => {
    const { home, templates } = await forgeHome();
    const root: string = await tempDir();
    const outer: string = join(root, "outer");
    const inner: string = join(outer, "inner");
    const other: string = join(root, "other");
    const engine: Engine = await Engine.start({ home, templates });
    try {
      await engine.createProject({ id: "one", name: "One", repositories: [{ id: "repository", remote: null, folder: outer }] });
      await expect(engine.createProject({ id: "two", name: "Two", repositories: [{ id: "repository", remote: null, folder: outer }] })).rejects.toThrow("step 1");
      await expect(engine.createProject({ id: "three", name: "Three", repositories: [{ id: "repository", remote: null, folder: inner }] })).rejects.toThrow("step 1");
      expect(engine.projects.has("two")).toBe(false);
      expect(engine.projects.has("three")).toBe(false);

      await engine.createProject({ id: "two", name: "Two", repositories: [{ id: "repository", remote: null, folder: other }] });
      await expect(saveProject(engine, "two", outer)).rejects.toThrow("another project");
      await expect(saveProject(engine, "two", inner)).rejects.toThrow("another project");
      expect(engine.project("two").ctx.project.repositories[0]!.folder).toBe(other);

      const two = engine.project("two").ctx.project;
      await mkdir(inner);
      two.repositories[0]!.folder = outer;
      await expect(engine.deleteProject("two", "Two")).rejects.toThrow("another project");
      two.repositories[0]!.folder = inner;
      expect(engine.project("two").ctx.project.repositories[0]!.folder).toBe(inner);
      expect(engine.projectFolders("two")).toContain(outer);
      await expect(engine.deleteProject("two", "Two")).rejects.toThrow("another project");
      two.repositories[0]!.folder = other;
      expect(await exists(outer)).toBe(true);
      expect(await exists(other)).toBe(true);

      const nestedParent: string = join(root, "nested-parent");
      await engine.createProject({ id: "four", name: "Four", repositories: [{ id: "repository", remote: null, folder: join(nestedParent, "inner") }] });
      await expect(engine.createProject({ id: "five", name: "Five", repositories: [{ id: "repository", remote: null, folder: nestedParent }] })).rejects.toThrow("step 1");
      expect(engine.projects.has("five")).toBe(false);

      await engine.deleteProject("one", "One");
      await engine.deleteProject("two", "Two");
      await engine.deleteProject("four", "Four");
      expect(await exists(outer)).toBe(false);
      expect(await exists(other)).toBe(false);
      expect(await exists(join(nestedParent, "inner"))).toBe(false);
    } finally {
      await engine.shutdown();
    }
  });

  it("deletes a project folder reached through a symlinked parent", async () => {
    const { home, templates } = await forgeHome();
    const root: string = await tempDir();
    const real: string = join(root, "real");
    const link: string = join(root, "link");
    await mkdir(real);
    await symlink(real, link, "dir");
    const folder: string = join(link, "shop");
    const engine: Engine = await Engine.start({ home, templates });
    try {
      await engine.createProject({ id: "shop", name: "Shop", repositories: [{ id: "repository", remote: null, folder }] });
      await writeFile(join(folder, "notes.md"), "mine\n");
      await engine.deleteProject("shop", "Shop");
      expect(await exists(join(real, "shop"))).toBe(false);
      expect(await exists(link)).toBe(true);
      expect(engine.projects.has("shop")).toBe(false);
    } finally {
      await engine.shutdown();
    }
  });

  it("deletes a project whose folder is already missing", async () => {
    const { home, templates } = await forgeHome();
    const folder: string = join(await tempDir(), "gone");
    const engine: Engine = await Engine.start({ home, templates });
    try {
      await engine.createProject({ id: "gone", name: "Gone", repositories: [{ id: "repository", remote: null, folder }] });
      await rm(folder, { recursive: true });
      await engine.deleteProject("gone", "Gone");
      expect(engine.projects.has("gone")).toBe(false);
      expect(await exists(engine.projectDir("gone"))).toBe(false);
    } finally {
      await engine.shutdown();
    }
  });

  it("requires the project name for a local-only project and accepts it only when it matches", async () => {
    const { home, templates } = await forgeHome();
    const root: string = await tempDir();
    const folder: string = join(root, "only");
    const engine: Engine = await Engine.start({ home, templates });
    try {
      await engine.createProject({ id: "only", name: "Only", repositories: [{ id: "repository", remote: null, folder }] });
      await expect(engine.deleteProject("only")).rejects.toThrow("Type Only");
      await expect(engine.deleteProject("only", "Wrong")).rejects.toThrow("Type Only");
      expect(await exists(folder)).toBe(true);
      expect(engine.projects.has("only")).toBe(true);
      await engine.deleteProject("only", "Only");
      expect(await exists(folder)).toBe(false);
      expect(engine.projects.has("only")).toBe(false);
    } finally {
      await engine.shutdown();
    }
  });

  it("refuses to delete a project while a job is running and deletes it after the job stops", async () => {
    const { home, templates } = await forgeHome();
    await writeFile(join(templates, "nodes", "slow.json"), JSON.stringify({
      name: "slow", description: "runs until stopped", kind: "command", script: "sleep 30",
      outcomes: ["success"], filesAccess: "read", outcomeRules: [{ exitCode: 0, outcome: "success" }], timeoutSec: 120,
    }));
    await writeFile(join(templates, "workflows", "slow.json"), JSON.stringify({
      name: "slow", description: "a job that stays running", start: "slow",
      nodes: { slow: { use: "slow" } }, edges: [],
      ends: [{ from: "slow", on: "success", result: "succeeded" }],
    }));
    const folder: string = join(await tempDir(), "slow");
    const engine: Engine = await Engine.start({ home, templates });
    try {
      await createProjectWithWorkflows(engine, { id: "slow", name: "Slow", repositories: [{ id: "repository", remote: null, folder }] }, ["slow"]);
      const id = await engine.createJob("slow", { title: "Running job", request: "wait" });
      await until(() => engine.project("slow").executor.job(id).state === "running");
      await expect(engine.deleteProject("slow", "Slow")).rejects.toThrow("stop the running jobs first");
      expect(engine.projects.has("slow")).toBe(true);
      await engine.project("slow").executor.stop(id);
      await engine.deleteProject("slow", "Slow");
      expect(engine.projects.has("slow")).toBe(false);
      expect(await exists(folder)).toBe(false);
    } finally {
      await engine.shutdown();
    }
  });

  it("reports a service container failure and keeps the project and its folder", async () => {
    const { engine, close } = await apiProject();
    const folder: string = join(await tempDir(), "local");
    try {
      await createProjectWithWorkflows(engine, { id: "local", name: "Local", repositories: [{ id: "repository", remote: null, folder }] }, ["reviewed"]);
      const id = await engine.createJob("local", { title: "Waiting job", request: "x" });
      await until(() => engine.project("local").executor.job(id).state === "waiting");
      await engine.project("local").executor.stop(id);
      const services = engine.project("local").executor.services;
      const down = services.down.bind(services);
      services.down = async () => { throw new Error("service failure"); };
      try {
        await expect(engine.deleteProject("local", "Local")).rejects.toThrow("service failure");
      } finally {
        services.down = down;
      }
      expect(await exists(folder)).toBe(true);
      expect(engine.projects.has("local")).toBe(true);
      await engine.deleteProject("local", "Local");
      expect(await exists(folder)).toBe(false);
    } finally {
      await close();
    }
  });

  it("keeps the project and its folder when PE/CORE cleanup fails before the folder is removed", async () => {
    const { engine, close } = await apiProject();
    const folder: string = join(await tempDir(), "local");
    try {
      await createProjectWithWorkflows(engine, { id: "local", name: "Local", repositories: [{ id: "repository", remote: null, folder }] }, ["reviewed"]);
      const db = engine.project("local").ctx.db;
      const closeDb = db.close.bind(db);
      db.close = () => { throw new Error("database still open"); };
      try {
        await expect(engine.deleteProject("local", "Local")).rejects.toThrow("database still open");
      } finally {
        db.close = closeDb;
      }
      expect(await exists(folder)).toBe(true);
      expect(await exists(engine.projectDir("local"))).toBe(true);
      expect(engine.projects.has("local")).toBe(true);
      await engine.deleteProject("local", "Local");
      expect(await exists(folder)).toBe(false);
    } finally {
      await close();
    }
  });
});
