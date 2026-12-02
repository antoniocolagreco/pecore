import { chmod, cp, mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Accounts } from "@pecore/schemas";
import { shippedTemplates, tempDir } from "../../test/tmp";
import { AgentServices } from "../accounts/agents";
import { closeHome } from "./close";
import { homePaths, initHome } from "./layout";
import { appUser } from "../runners/process";

async function mode(path: string): Promise<number> {
  return (await stat(path)).mode & 0o777;
}

async function newHome(): Promise<string> {
  const home: string = join(await tempDir(), "home");
  await initHome(home);
  await cp(shippedTemplates, homePaths(home).templates, { recursive: true });
  return home;
}

describe("PECORE_HOME permissions", () => {
  it("keeps the home and the folders the app makes for itself private", async () => {
    const home: string = await newHome();
    const chats: string = homePaths(home).chats;
    await mkdir(chats, { recursive: true, mode: 0o700 });
    expect(await mode(home)).toBe(0o700);
    expect(await mode(chats)).toBe(0o700);
  });

  it("keeps each harness login under PECORE_HOME/harness/<user>/<account>, private to the app user", async () => {
    const home: string = await newHome();
    const accounts = Accounts.parse({ accounts: [
      { id: "claude-main", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
      { id: "claude-work", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
    ] });
    const services = new AgentServices({ connectorsDir: join(home, "none"), adaptersDir: join(home, "none"), adapters: {} }, home, () => accounts, () => false);
    const logins = await services.logins();
    expect(logins.map(({ configDir }) => configDir)).toEqual([join(home, "harness", appUser, "claude-main"), join(home, "harness", appUser, "claude-work")]);
    await services.ensureProbeDir(logins[1]!);
    expect(await mode(join(home, "harness", appUser))).toBe(0o700);
    expect(await mode(join(home, "harness", appUser, "claude-work", "probe"))).toBe(0o700);
  });
});

describe("closing PECORE_HOME at start", () => {
  it("makes every file private and stops others listing folders, but leaves adapters, chats, logins, work folders, test folders and repositories as they are", async () => {
    const home: string = await newHome();
    const p = homePaths(home);
    await writeFile(p.chatsDb, "", { mode: 0o644 });
    await mkdir(join(p.projects, "demo", "work"), { recursive: true, mode: 0o755 });
    await mkdir(join(p.projects, "demo", "repo.git"), { recursive: true, mode: 0o755 });
    await writeFile(join(p.projects, "demo", "project.json"), "{}\n", { mode: 0o644 });
    await writeFile(join(p.projects, "demo", "pecore.db"), "", { mode: 0o664 });
    await writeFile(join(p.projects, "demo", "work", "keep.txt"), "", { mode: 0o664 });
    await writeFile(join(p.projects, "demo", "repo.git", "HEAD"), "", { mode: 0o644 });
    await mkdir(p.test, { recursive: true, mode: 0o755 });
    await writeFile(join(p.test, "hello.txt"), "", { mode: 0o664 });
    await mkdir(join(p.adapters, "node"), { recursive: true, mode: 0o755 });
    await writeFile(join(p.adapters, "node", "node"), "", { mode: 0o755 });
    await mkdir(join(p.harness, appUser), { recursive: true, mode: 0o700 });
    await writeFile(join(p.harness, appUser, "auth.json"), "", { mode: 0o600 });
    const templateNode: string = join(p.templateNodes, "git-commit.json");
    await chmod(join(p.projects, "demo", "work", "keep.txt"), 0o664);
    await chmod(join(p.projects, "demo", "work"), 0o755);
    await chmod(join(p.test, "hello.txt"), 0o664);
    await chmod(templateNode, 0o644);

    await closeHome(home);

    for (const file of [p.chatsDb, templateNode, join(p.projects, "demo", "project.json"), join(p.projects, "demo", "pecore.db")]) expect((await mode(file)) & 0o077, file).toBe(0);
    expect((await mode(p.templates)) & 0o007).toBe(0);
    expect((await mode(join(p.projects, "demo"))) & 0o007).toBe(0);
    expect(await mode(join(p.projects, "demo", "work"))).toBe(0o755);
    expect(await mode(join(p.projects, "demo", "work", "keep.txt"))).toBe(0o664);
    expect(await mode(join(p.projects, "demo", "repo.git", "HEAD"))).toBe(0o644);
    expect(await mode(p.test)).toBe(0o755);
    expect(await mode(join(p.test, "hello.txt"))).toBe(0o664);
    expect(await mode(join(p.adapters, "node", "node"))).toBe(0o755);
    expect(await mode(join(p.harness, appUser))).toBe(0o700);
  });
});
