import { mkdir, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Node, Workflow } from "@pecore/schemas";
import { forgeHome, forgeProject, until } from "../../test/forge-project";
import { Engine } from "../main";
import { loadNodeFile } from "../definitions/load";
import { createProjectWithWorkflows } from "../../test/project";
import { tempDir } from "../../test/tmp";
import { gitApp, gitAppIn } from "../workdir/git-as";
import { branchHead } from "../workdir/repo";
import { readCreation, repoHost } from "./create";

const exists = (path: string) => stat(path).then(
  () => true,
  () => false,
);

describe("project creation with a remote (section Project creation, decision 13)", () => {
  it("clones an existing remote into repo.git with the PE/CORE config and origin", async () => {
    const { forge, engine } = await forgeProject();
    const p = engine.project("shop");
    const repo = join(p.ctx.dir, "repositories", "shop", "repo.git");
    expect(await branchHead(repo, "main")).toBe(forge.remoteHead("acme/shop", "main"));
    expect((await gitApp(repo, ["config", "remote.origin.url"])).trim()).toBe("https://github.com/acme/shop.git");
    expect((await gitApp(repo, ["config", "core.sharedRepository"])).trim()).toBe("group");
    expect(await readCreation(p.ctx.dir)).toBeNull();
    expect(engine.catalog.node("delivery")).not.toBeNull();
    expect(await exists(join(p.ctx.dir, "nodes"))).toBe(false);
    await engine.shutdown();
  });

  it("a new remote is created by the createRepo node in the project-setup-repository job, then set as origin", async () => {
    const { forge, home, templates } = await forgeHome();
    const engine = await Engine.start({ home, templates });
    await engine.createProject({ id: "fresh", name: "Fresh", repositories: [{ id: "repository", remote: { url: "https://github.com/acme/fresh.git", account: "gh-test" }, createRepo: "create-repo" }] });
    const p = engine.project("fresh");
    expect(await readCreation(p.ctx.dir)).toMatchObject({ step: 3 });
    await until(async () => !(await readCreation(p.ctx.dir)));
    const repo = join(p.ctx.dir, "repositories", "repository", "repo.git");
    expect(forge.remoteHead("acme/fresh", "main")).toBe(await branchHead(repo, "main"));
    expect((await gitApp(repo, ["config", "remote.origin.url"])).trim()).toBe("https://github.com/acme/fresh.git");
    expect(await branchHead(repo, "factory/project-setup-repository")).toBeNull();
    const created = p.ctx.db.events("project-setup-repository").find((event) => event.type === "job.created")!;
    expect(created.payload).toMatchObject({
      request: { key: "project-setup-repository", title: "Create the remote repository", request: "Create the remote repository.", workflow: "project-setup-repository", dependsOn: [], baseBranch: "main" },
      requestHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(engine.creating.has("fresh")).toBe(false);
    await engine.shutdown();
  });

  it("a new remote gets the project's base branch, not main", async () => {
    const { forge, home, templates } = await forgeHome();
    const engine = await Engine.start({ home, templates });
    await engine.createProject({ id: "dev", name: "Dev", repositories: [{ id: "repository", remote: { url: "https://github.com/acme/dev.git", account: "gh-test" }, baseBranch: "develop", createRepo: "create-repo" }] });
    const p = engine.project("dev");
    await until(async () => !(await readCreation(p.ctx.dir)));
    expect(forge.remoteHead("acme/dev", "develop")).toBe(await branchHead(join(p.ctx.dir, "repositories", "repository", "repo.git"), "develop"));
    expect(forge.remoteHead("acme/dev", "main")).toBeNull();
    await engine.shutdown();
  });

  it("does not report repository setup success when the remote branch has a different commit", async () => {
    const { forge, home, templates } = await forgeHome();
    const remote: string = await forge.createRepo("acme/existing");
    const engine = await Engine.start({ home, templates });
    try {
      await engine.createProject({ id: "existing", name: "Existing", repositories: [{ id: "repository", remote: { url: "https://github.com/acme/existing.git", account: "gh-test" }, createRepo: "create-repo" }] });
      const { ctx, executor } = engine.project("existing");
      await until(() => executor.job("project-setup-repository").state === "failed");
      expect(await readCreation(ctx.dir)).toMatchObject({ step: 3 });
      expect(forge.remoteHead("acme/existing", "main")).toBe(remote);
    } finally {
      await engine.shutdown();
    }
  });

  it("runs a customized repository setup script without approval", async () => {
    const { forge, home, templates } = await forgeHome();
    const engine = await Engine.start({ home, templates });
    try {
      const { value } = await loadNodeFile(join(templates, "forges", "nodes", "github-create-repo.json"));
      if (value?.kind !== "command" || !value.account) throw new Error("Expected a Command with an account");
      engine.catalog.saveNode(Node.parse({ ...value, name: "custom-setup", probe: undefined, script: value.script + "\nprintf 'custom setup\\n'\n" }));
      await engine.createProject({ id: "custom", name: "Custom", repositories: [{ id: "repository", remote: { url: "https://github.com/acme/custom.git", account: "gh-test" }, createRepo: "custom-setup" }] });
      const { ctx } = engine.project("custom");
      await until(async () => !(await readCreation(ctx.dir)));
      expect(ctx.db.db.prepare("SELECT id FROM human_queue WHERE kind = 'engine-node'").get()).toBeUndefined();
      expect((await forge.state()).repos).toContain("acme/custom");
    } finally {
      await engine.shutdown();
    }
  });

  it("cancel removes a project whose creation waits for the forge", async () => {
    const { forge, home, templates } = await forgeHome();
    await forge.set({ offline: true });
    const engine = await Engine.start({ home, templates });
    await engine.createProject({ id: "fresh", name: "Fresh", repositories: [{ id: "repository", remote: { url: "https://github.com/acme/fresh.git", account: "gh-test" }, createRepo: "create-repo" }] });
    const p = engine.project("fresh");
    await until(() => p.executor.job("project-setup-repository").waiting_reason === "network");
    const dir = p.ctx.dir;
    await engine.cancelCreation("fresh");
    expect(await exists(dir)).toBe(false);
    expect(engine.projects.has("fresh")).toBe(false);
    await engine.shutdown();
  });

  it("refuses an account that does not match the repository host", async () => {
    const { home, templates } = await forgeHome();
    const engine = await Engine.start({ home, templates });
    await expect(engine.createProject({ id: "bad", name: "Bad", repositories: [{ id: "repository", remote: { url: "https://gitlab.com/acme/x.git", account: "gh-test" } }] })).rejects.toThrow("step 1");
    expect(repoHost("git@github.com:acme/x.git")).toBe("github.com");
    await engine.shutdown();
  });

  it("creates a project with no workflows, and a job needs one (decisions 72, 77)", async () => {
    const { home, templates } = await forgeHome();
    const engine = await Engine.start({ home, templates });
    await engine.createProject({ id: "plain", name: "Plain", repositories: [{ id: "repository", remote: null }] });
    const p = engine.project("plain");
    expect(p.ctx.defs.workflows.size).toBe(0);
    expect(p.ctx.project).not.toHaveProperty("defaultWorkflow");
    await expect(engine.createJob("plain", { title: "Add a file", request: "add a file" })).rejects.toThrow("project plain has no workflows; add one");
    await engine.shutdown();
  });

  it("a job without a workflow uses the project's only workflow, and must choose when there are more (decision 77)", async () => {
    const { home, templates } = await forgeHome();
    const engine = await Engine.start({ home, templates });
    await createProjectWithWorkflows(engine, { id: "one", name: "One", repositories: [{ id: "repository", remote: null }] }, ["feature-to-local-commit"]);
    const id = await engine.createJob("one", { title: "Nothing", request: "nothing" });
    expect(JSON.parse(engine.project("one").executor.job(id).workflow)).toMatchObject({ name: "feature-to-local-commit" });
    engine.catalog.saveWorkflow(Workflow.parse({ name: "nothing", description: "No nodes" }));
    await createProjectWithWorkflows(engine, { id: "two", name: "Two", repositories: [{ id: "repository", remote: null }] }, ["feature-to-local-commit", "nothing"]);
    await expect(engine.createJob("two", { title: "Nothing", request: "nothing" })).rejects.toThrow("project two has 2 workflows; choose one");
    await engine.shutdown();
  });
});

async function userRepo(folder: string, branch = "main"): Promise<string> {
  await mkdir(folder, { recursive: true });
  await gitAppIn(folder, ["init", "-q", "-b", branch]);
  await writeFile(join(folder, "readme.md"), "mine\n");
  await gitAppIn(folder, ["add", "readme.md"]);
  await gitAppIn(folder, ["commit", "-q", "-m", "Mine"]);
  return (await gitAppIn(folder, ["rev-parse", "HEAD"])).trim();
}

const folderHead = async (folder: string, branch: string) => (await gitAppIn(folder, ["rev-parse", `refs/heads/${branch}`])).trim();
const remotes = async (folder: string) => (await gitAppIn(folder, ["remote", "-v"])).trim();

describe("project folder (decision 75)", () => {
  it("a local-only project with a new folder gets a copy of its repository there, and the folder is repo.git's origin", async () => {
    const { home, templates } = await forgeHome();
    const folder = join(await tempDir(), "code", "plain");
    const engine = await Engine.start({ home, templates });
    await engine.createProject({ id: "plain", name: "Plain", repositories: [{ id: "repository", remote: null, folder }] });
    const repo = join(engine.project("plain").ctx.dir, "repositories", "repository", "repo.git");
    expect(engine.project("plain").ctx.project.repositories[0]!.folder).toBe(folder);
    expect(await folderHead(folder, "main")).toBe(await branchHead(repo, "main"));
    expect(await remotes(folder)).toBe("");
    expect((await gitApp(repo, ["config", "remote.origin.url"])).trim()).toBe(folder);
    await engine.shutdown();
  });

  it("a local-only project with an existing repository folder starts from its base branch", async () => {
    const { home, templates } = await forgeHome();
    const folder = join(await tempDir(), "mine");
    const head = await userRepo(folder);
    const engine = await Engine.start({ home, templates });
    await engine.createProject({ id: "mine", name: "Mine", repositories: [{ id: "repository", remote: null, folder: `${folder}/` }] });
    const repo = join(engine.project("mine").ctx.dir, "repositories", "repository", "repo.git");
    expect(engine.project("mine").ctx.project.repositories[0]!.folder).toBe(folder);
    expect(await branchHead(repo, "main")).toBe(head);
    expect((await gitApp(repo, ["config", "remote.origin.url"])).trim()).toBe(folder);
    await engine.shutdown();
  });

  it("expands ~ to the user's home", async () => {
    const { home, templates } = await forgeHome();
    const user = await tempDir();
    const saved = process.env.HOME;
    process.env.HOME = user;
    try {
      const engine = await Engine.start({ home, templates });
      await engine.createProject({ id: "tilde", name: "Tilde", repositories: [{ id: "repository", remote: null, folder: "~/Projects/tilde" }] });
      expect(engine.project("tilde").ctx.project.repositories[0]!.folder).toBe(join(user, "Projects", "tilde"));
      expect(await exists(join(user, "Projects", "tilde", ".git"))).toBe(true);
      await engine.shutdown();
    } finally {
      process.env.HOME = saved;
    }
  });

  it("refuses a relative path, a file, a folder that is not a repository, and a repository without the base branch", async () => {
    const { home, templates } = await forgeHome();
    const root = await tempDir();
    await writeFile(join(root, "file"), "x");
    await mkdir(join(root, "stuff"));
    await writeFile(join(root, "stuff", "notes.txt"), "x");
    await userRepo(join(root, "dev"), "dev");
    const engine = await Engine.start({ home, templates });
    const create = (folder: string) => engine.createProject({ id: "bad", name: "Bad", repositories: [{ id: "repository", remote: null, folder }] });
    await expect(create("code/bad")).rejects.toThrow("step 1: the folder code/bad is not an absolute path");
    await expect(create(join(root, "file"))).rejects.toThrow(`step 1: ${join(root, "file")} is not a folder`);
    await expect(create(join(root, "stuff"))).rejects.toThrow(`step 1: the folder ${join(root, "stuff")} is not empty and is not a Git repository`);
    await expect(create(join(root, "dev"))).rejects.toThrow(`step 1: the folder ${join(root, "dev")} has no branch main`);
    expect(engine.projects.has("bad")).toBe(false);
    await engine.shutdown();
  });

  it("refuses a final symbolic link, a folder inside PE/CORE's data and the user's home", async () => {
    const { home, templates } = await forgeHome();
    const root = await tempDir();
    const linked = join(root, "linked");
    const link = join(root, "link");
    await mkdir(linked);
    await symlink(linked, link, "dir");
    const engine = await Engine.start({ home, templates });
    const create = (id: string, folder: string) => engine.createProject({ id, name: id, repositories: [{ id: "repository", remote: null, folder }] });
    try {
      await expect(create("link", link)).rejects.toThrow("step 1: the folder");
      await expect(create("inside", join(home, "inside"))).rejects.toThrow("step 1");
      const saved: string | undefined = process.env.HOME;
      const userHome: string = join(root, "user");
      await mkdir(userHome);
      await userRepo(userHome);
      process.env.HOME = userHome;
      try {
        await expect(create("home", userHome)).rejects.toThrow("home folder");
      } finally {
        process.env.HOME = saved;
      }
      expect(engine.projects.has("link")).toBe(false);
      expect(engine.projects.has("inside")).toBe(false);
      expect(engine.projects.has("home")).toBe(false);
    } finally {
      await engine.shutdown();
    }
  });

  it("refuses a folder used by another project", async () => {
    const { home, templates } = await forgeHome();
    const folder = join(await tempDir(), "shared");
    await userRepo(folder);
    const engine = await Engine.start({ home, templates });
    try {
      await engine.createProject({ id: "first", name: "First", repositories: [{ id: "repository", remote: null, folder }] });
      await expect(engine.createProject({ id: "second", name: "Second", repositories: [{ id: "repository", remote: null, folder }] }))
        .rejects.toThrow("overlaps another project's folder");
      expect(engine.projects.has("second")).toBe(false);
    } finally {
      await engine.shutdown();
    }
  });

  it("an existing remote is cloned into an empty folder with the remote as its origin", async () => {
    const { forge, home, templates } = await forgeHome();
    await forge.createRepo("acme/shop");
    const folder = join(await tempDir(), "shop");
    const engine = await Engine.start({ home, templates });
    await engine.createProject({ id: "shop", name: "Shop", repositories: [{ id: "repository", remote: { url: "https://github.com/acme/shop.git", account: "gh-test" }, folder }] });
    expect(await folderHead(folder, "main")).toBe(forge.remoteHead("acme/shop", "main"));
    expect((await gitAppIn(folder, ["config", "remote.origin.url"])).trim()).toBe("https://github.com/acme/shop.git");
    const repo = join(engine.project("shop").ctx.dir, "repositories", "repository", "repo.git");
    expect((await gitApp(repo, ["config", "remote.origin.url"])).trim()).toBe("https://github.com/acme/shop.git");
    await engine.shutdown();
  });

  it("an existing remote leaves a folder that is already a clone untouched", async () => {
    const { forge, home, templates } = await forgeHome();
    await forge.createRepo("acme/shop");
    const folder = join(await tempDir(), "shop");
    const head = await userRepo(folder, "work");
    await gitAppIn(folder, ["remote", "add", "origin", "git@github.com:acme/shop.git"]);
    const engine = await Engine.start({ home, templates });
    await engine.createProject({ id: "shop", name: "Shop", repositories: [{ id: "repository", remote: { url: "https://github.com/acme/shop.git", account: "gh-test" }, folder }] });
    expect(await folderHead(folder, "work")).toBe(head);
    expect((await gitAppIn(folder, ["config", "remote.origin.url"])).trim()).toBe("git@github.com:acme/shop.git");
    await engine.shutdown();
  });

  it("a new remote gets the code of an existing repository folder, which gets the remote as origin", async () => {
    const { forge, home, templates } = await forgeHome();
    const folder = join(await tempDir(), "fresh");
    const head = await userRepo(folder);
    const engine = await Engine.start({ home, templates });
    await engine.createProject({ id: "fresh", name: "Fresh", repositories: [{ id: "repository", remote: { url: "https://github.com/acme/fresh.git", account: "gh-test" }, createRepo: "create-repo", folder }] });
    const p = engine.project("fresh");
    await until(async () => !(await readCreation(p.ctx.dir)));
    expect(forge.remoteHead("acme/fresh", "main")).toBe(head);
    expect((await gitAppIn(folder, ["config", "remote.origin.url"])).trim()).toBe("https://github.com/acme/fresh.git");
    expect((await gitApp(join(p.ctx.dir, "repositories", "repository", "repo.git"), ["config", "remote.origin.url"])).trim()).toBe("https://github.com/acme/fresh.git");
    await engine.shutdown();
  });

  it("a new remote with a new folder: the folder gets the pushed base branch after the remote exists", async () => {
    const { forge, home, templates } = await forgeHome();
    const folder = join(await tempDir(), "fresh");
    const engine = await Engine.start({ home, templates });
    await engine.createProject({ id: "fresh", name: "Fresh", repositories: [{ id: "repository", remote: { url: "https://github.com/acme/fresh.git", account: "gh-test" }, createRepo: "create-repo", folder }] });
    const p = engine.project("fresh");
    expect(await exists(folder)).toBe(false);
    await until(async () => !(await readCreation(p.ctx.dir)));
    expect(await folderHead(folder, "main")).toBe(forge.remoteHead("acme/fresh", "main"));
    expect((await gitAppIn(folder, ["config", "remote.origin.url"])).trim()).toBe("https://github.com/acme/fresh.git");
    await engine.shutdown();
  });
});
