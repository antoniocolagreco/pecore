import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { apiClient } from "@pecore/schemas";
import type { ForgeAccount, LiveMessage } from "@pecore/schemas";
import { setTestConfiguration } from "../../test/configuration";
import { until } from "../../test/forge-project";
import { createProjectWithWorkflows } from "../../test/project";
import { shippedTemplates, tempDir } from "../../test/tmp";
import { handlers } from "../api/handlers";
import { startApi } from "../api/server";
import { Engine } from "../main";
import { discoverForgeAccounts, forgeLoginUser } from "./forges";

afterEach(() => vi.unstubAllEnvs());

const github = `case "$2" in
login) printf 'Visit https://github.com/login/device\\n' ;;
status) printf '%s\\n' '{"hosts":{"github.com":[{"state":"success","active":false,"login":"ada"},{"state":"success","active":true,"login":"grace"},{"state":"error","active":false,"login":"expired"}],"github.example.com":[{"state":"success","active":true,"login":"enterprise"}]}}' ;;
token) printf 'fake-token\\n' ;;
esac`;

const gitlab = `case "$2" in
login) printf 'Visit https://gitlab.com/-/device\\n' ;;
status) printf '%s\\n' '{"hosts":[{"state":"success","host":"gitlab.com","user":"lin"},{"state":"success","host":"gitlab.example.com","user":"sam"},{"state":"error","host":"offline.example.com"}]}'; exit 1 ;;
get) printf 'fake-token\\n' ;;
esac`;

const aws = `case "$1 $2" in
"configure list-profiles") printf 'work\\nexpired\\nno-access\\n' ;;
"configure get") printf 'eu-west-1\\n' ;;
"sts get-caller-identity")
  [ "$4" != expired ] || exit 1
  printf '%s\\n' '{"Account":"123456789012","Arn":"arn:aws:iam::123456789012:user/ada"}' ;;
"codecommit list-repositories")
  [ "$4" != no-access ] || exit 1
  printf '%s\\n' '{"repositories":[]}' ;;
esac`;

async function cliFixture(scripts: Record<string, string>, installedOnly: boolean = false): Promise<string> {
  const home: string = await tempDir();
  const bin: string = join(home, "bin");
  await mkdir(bin);
  await Promise.all(Object.entries(scripts).map(([name, script]) => writeFile(join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o700 })));
  vi.stubEnv("HOME", home);
  vi.stubEnv("PATH", installedOnly ? bin : `${bin}:${process.env.PATH}`);
  vi.stubEnv("AWS_REGION", undefined);
  vi.stubEnv("AWS_DEFAULT_REGION", undefined);
  return home;
}

it("skips missing CLIs and installed CLIs with no authenticated identities", async () => {
  await cliFixture({}, true);
  expect(await discoverForgeAccounts()).toEqual([]);
  await cliFixture({ gh: "exit 1", glab: "exit 1", aws: "exit 1" }, true);
  expect(await discoverForgeAccounts()).toEqual([]);
});

it("reads authenticated users from older plain-text status commands", async () => {
  await cliFixture({
    gh: `case "$#" in
      2|4) printf 'Logged in to github.example.com account ada (keyring)\\n  - Active account: false\\nLogged in to github.example.com account grace (keyring)\\n  - Active account: true\\n' >&2 ;;
      *) exit 1 ;;
      esac`,
    glab: `[ "$#" = 2 ] || exit 1
      printf 'Logged in to gitlab.example.com as lin (config)\\n' >&2`,
  }, true);
  expect(await discoverForgeAccounts()).toEqual([
    { forge: "github", host: "github.example.com", user: "ada" },
    { forge: "github", host: "github.example.com", user: "grace" },
    { forge: "gitlab", host: "gitlab.example.com", user: "lin" },
  ]);
  expect(await forgeLoginUser({
    kind: "forge", id: "new", forge: "github", tool: "gh", host: "github.example.com", user: "", author: { name: "", email: "" },
  })).toBe("grace");
});

it("adds missing accounts on engine startup, preserves matches and uses the configured commit author", async () => {
  const home: string = await cliFixture({ gh: github, glab: gitlab, aws });
  await writeFile(join(home, ".gitconfig"), "[user]\n name = Local Author\n email = local@example.com\n");
  const author: ForgeAccount["author"] = { name: "Edited Author", email: "edited@example.com" };
  const existing: ForgeAccount[] = [
    { id: "github-existing", kind: "forge", forge: "github", host: "github.com", user: "Ada", tool: "gh", author, enabled: true },
    { id: "gitlab-existing", kind: "forge", forge: "gitlab", host: "gitlab.com", user: "lin", tool: "glab", author, enabled: true },
    { id: "aws-existing", kind: "forge", forge: "codecommit", host: "git-codecommit.eu-west-1.amazonaws.com", user: "work", tool: "aws", awsProfile: "work", author, enabled: true },
  ];
  await setTestConfiguration(home, "accounts", { accounts: existing });
  const options = { home, templates: shippedTemplates, discoverForges: true };
  const engine: Engine = await Engine.start(options);
  await engine.setupDone;
  try {
    const accounts = engine.global().accounts.accounts;
    expect(accounts.slice(0, 3)).toEqual(existing);
    expect(accounts).toHaveLength(6);
    expect(accounts.slice(3)).toEqual(expect.arrayContaining([
      { id: "gh-grace", kind: "forge", forge: "github", host: "github.com", tool: "gh", user: "grace", author: { name: "Local Author", email: "local@example.com" }, enabled: true },
      { id: "gh-enterprise", kind: "forge", forge: "github", host: "github.example.com", tool: "gh", user: "enterprise", author: { name: "Local Author", email: "local@example.com" }, enabled: true },
      { id: "glab-sam", kind: "forge", forge: "gitlab", host: "gitlab.example.com", tool: "glab", user: "sam", author: { name: "Local Author", email: "local@example.com" }, enabled: true },
    ]));
  } finally {
    await engine.shutdown();
  }
  const reopened: Engine = await Engine.start(options);
  await reopened.setupDone;
  try {
    expect(reopened.global().accounts.accounts).toHaveLength(6);
  } finally {
    await reopened.shutdown();
  }
});

it("checks every enabled forge account once at startup and keeps the state", async () => {
  const log: string = join(await tempDir(), "calls.log");
  const home: string = await cliFixture({
    gh: `echo "gh $@" >> ${log}\n${github}`,
    glab: `echo "glab $@" >> ${log}\n${gitlab}`,
    aws,
  });
  await writeFile(log, "");
  const author: ForgeAccount["author"] = { name: "", email: "" };
  await setTestConfiguration(home, "accounts", { accounts: [
    { id: "gh-ada", kind: "forge", forge: "github", host: "github.com", user: "ada", tool: "gh", author, enabled: true },
    { id: "glab-lin", kind: "forge", forge: "gitlab", host: "gitlab.com", user: "lin", tool: "glab", author, enabled: true },
    { id: "gh-grace", kind: "forge", forge: "github", host: "github.com", user: "grace", tool: "gh", author, enabled: false },
  ] });
  const engine: Engine = await Engine.start({ home, templates: shippedTemplates });
  try {
    await until(() => engine.accountStates()["gh-ada"] === "logged_in" && engine.accountStates()["glab-lin"] === "logged_in");
    expect(engine.accountStates()).toEqual({ "gh-ada": "logged_in", "glab-lin": "logged_in" });
    expect((await readFile(log, "utf8")).match(/^gh auth token .*--user ada/gm)).toHaveLength(1);
    expect(await readFile(log, "utf8")).not.toContain("grace");
    expect(await engine.recheckAccount("gh-ada")).toBe("logged_in");
    expect((await readFile(log, "utf8")).match(/^gh auth token .*--user ada/gm)).toHaveLength(2);
  } finally {
    await engine.shutdown();
  }
});

it("checks a forge account again when it is enabled", async () => {
  const log: string = join(await tempDir(), "calls.log");
  const home: string = await cliFixture({ gh: `echo "gh $@" >> ${log}\n${github}`, glab: "exit 1", aws: "exit 1" });
  await writeFile(log, "");
  const account: ForgeAccount = {
    id: "gh-ada", kind: "forge", forge: "github", host: "github.com", user: "ada", tool: "gh",
    author: { name: "", email: "" }, enabled: false,
  };
  await setTestConfiguration(home, "accounts", { accounts: [account] });
  const engine: Engine = await Engine.start({ home, templates: shippedTemplates });
  try {
    expect(engine.accountStates()).toEqual({});
    engine.configuration.write({ accounts: { accounts: [{ ...account, enabled: true }] } });
    await engine.reloadGlobal();
    await until(() => engine.accountStates()["gh-ada"] === "logged_in");
    expect((await readFile(log, "utf8")).match(/^gh auth token .*--user ada/gm)).toHaveLength(1);
  } finally {
    await engine.shutdown();
  }
});

it("checks a forge account added to the accounts file once", async () => {
  const log: string = join(await tempDir(), "calls.log");
  const home: string = await cliFixture({ gh: `echo "gh $@" >> ${log}\n${github}`, glab: "exit 1", aws: "exit 1" });
  await writeFile(log, "");
  const account: ForgeAccount = {
    id: "gh-ada", kind: "forge", forge: "github", host: "github.com", user: "ada", tool: "gh",
    author: { name: "", email: "" }, enabled: true,
  };
  const engine: Engine = await Engine.start({ home, templates: shippedTemplates });
  try {
    engine.configuration.write({ accounts: { accounts: [account] } });
    await engine.reloadGlobal();
    await until(() => engine.accountStates()["gh-ada"] === "logged_in");
    expect((await readFile(log, "utf8")).match(/^gh auth token .*--user ada/gm)).toHaveLength(1);
    await engine.reloadGlobal();
    expect((await readFile(log, "utf8")).match(/^gh auth token .*--user ada/gm)).toHaveLength(1);
  } finally {
    await engine.shutdown();
  }
});

it("checks an account found by discovery once", async () => {
  const log: string = join(await tempDir(), "calls.log");
  const home: string = await cliFixture({
    gh: `echo "gh $@" >> ${log}
case "$2" in
status) printf '%s\\n' '{"hosts":{"github.com":[{"state":"success","active":true,"login":"ada"}]}}' ;;
token) printf 'fake-token\\n' ;;
esac`,
    glab: "exit 1",
    aws: "exit 1",
    acli: "exit 1",
  });
  await writeFile(log, "");
  const engine: Engine = await Engine.start({ home, templates: shippedTemplates });
  try {
    await engine.discoverAccounts();
    await until(() => engine.global().accounts.accounts.some(({ id }) => id === "gh-ada") && engine.accountStates()["gh-ada"] === "logged_in");
    expect((await readFile(log, "utf8")).match(/^gh auth token .*--user ada/gm)).toHaveLength(1);
  } finally {
    await engine.shutdown();
  }
});

it("keeps a disabled forge account disabled while discovering new logins", async () => {
  const home: string = await cliFixture({ gh: github, glab: gitlab, aws });
  const disabled: ForgeAccount = {
    id: "gh-ada", kind: "forge", forge: "github", host: "github.com", user: "ada", tool: "gh",
    author: { name: "Ada", email: "ada@example.test" }, enabled: false,
  };
  await setTestConfiguration(home, "accounts", { accounts: [disabled] });
  const engine: Engine = await Engine.start({ home, templates: shippedTemplates, discoverForges: true });
  await engine.setupDone;
  try {
    const accounts: ForgeAccount[] = engine.global().accounts.accounts.filter((account): account is ForgeAccount => account.kind === "forge" && account.forge === "github");
    expect(accounts).toEqual([
      disabled,
      expect.objectContaining({ id: "gh-grace", user: "grace", enabled: true }),
      expect.objectContaining({ id: "gh-enterprise", user: "enterprise", enabled: true }),
    ]);
    expect(await engine.recheckAccount("gh-ada")).toBe("unknown");
  } finally {
    await engine.shutdown();
  }
});

it("publishes ready accounts and serves settings while another forge is still checking", async () => {
  const gate: string = join(await tempDir(), "release");
  const home: string = await cliFixture({
    gh: github, glab: "exit 1",
    aws: `while [ ! -f "${gate}" ]; do /bin/sleep 0.05; done\nexit 1`,
  });
  const engine: Engine = await Engine.start({ home, templates: shippedTemplates, discoverForges: true });
  try {
    await until(() => engine.global().accounts.accounts.some(({ id }) => id === "gh-ada") && !engine.accountDiscovery().includes("github"), 3000);
    expect(engine.accountDiscovery()).toContain("codecommit");
    expect(engine.accountDiscovery()).not.toContain("github");
    const settings = await handlers("test")(engine).getSettings({ params: undefined, query: undefined, body: undefined });
    expect(settings.value).toHaveProperty("projectsFolder");
    expect(engine.accountDiscovery()).toContain("codecommit");
  } finally {
    await writeFile(gate, "");
    await engine.shutdown();
  }
});

it("discovers usable CodeCommit profiles with a separate identity and ignores profiles without access", async () => {
  await cliFixture({ aws }, true);
  expect(await discoverForgeAccounts()).toEqual([
    { forge: "codecommit", host: "git-codecommit.eu-west-1.amazonaws.com", user: "ada", awsProfile: "work" },
  ]);
});

it("reads a project's remote host, offers its login, adds the account and binds the project", async () => {
  const home: string = await cliFixture({
    gh: `case "$2" in
      login) printf 'Open https://github.com/login/device to continue\\n' ;;
      status) printf '%s\\n' '{"hosts":{"github.com":[{"state":"success","active":true,"login":"ada"}]}}' ;;
      token) printf 'fake-token\\n' ;;
      esac`,
    glab: "exit 1",
    aws: "exit 1",
  });
  const engine: Engine = await Engine.start({ home, templates: shippedTemplates });
  const project = async () => handlers("t")(engine).getProject({ params: { id: "shop" }, query: undefined, body: undefined });
  try {
    await createProjectWithWorkflows(engine, { id: "shop", name: "Shop", repositories: [{ id: "repository", remote: null }] }, []);
    const loaded = engine.projects.get("shop")!;
    loaded.ctx.db.definition.write({ ...loaded.ctx.project, repositories: [{ ...loaded.ctx.project.repositories[0]!, remote: { url: "https://github.com/acme/shop.git", account: "gh-missing" } }] });
    await engine.reloadProject("shop");

    expect((await project()).forges.repository).toMatchObject({ host: "github.com", forge: "github", tool: "gh", account: null, state: "not_checked", login: true });
    const started = await engine.startForgeLogin("github.com");
    expect(started.account).toMatch(/^gh-/);
    expect((await project()).forges.repository).toMatchObject({ account: started.account, state: "not_checked", login: false });

    await until(() => engine.accountStates()[started.account] === "logged_in");
    await until(() => engine.projects.get("shop")!.ctx.project.repositories[0]!.remote?.account === started.account);
    expect(engine.global().accounts.accounts.find(({ id }) => id === started.account)).toMatchObject({ forge: "github", host: "github.com", user: "ada" });
    expect((await project()).forges.repository).toEqual({
      host: "github.com", forge: "github", tool: "gh", account: started.account, state: "logged_in", enabled: true, login: false,
      capabilities: { draft: true, review: true, ci: true, retarget: true },
    });
  } finally {
    await engine.shutdown();
  }
});

it("uses the user's Git credentials for a private host without creating a login", async () => {
  const home: string = await cliFixture({}, false);
  const first: Engine = await Engine.start({ home, templates: shippedTemplates });
  try {
    await createProjectWithWorkflows(first, { id: "shop", name: "Shop", repositories: [{ id: "repository", remote: null }] }, []);
    const loaded = first.projects.get("shop")!;
    loaded.ctx.db.definition.write({ ...loaded.ctx.project, repositories: [{ ...loaded.ctx.project.repositories[0]!, remote: { url: "https://git.example.test/acme/shop.git", account: "missing" } }] });
  } finally {
    await first.shutdown();
  }
  const engine: Engine = await Engine.start({ home, templates: shippedTemplates });
  try {
    await until(() => engine.global().accounts.accounts.some((account) => account.kind === "forge" && account.forge === "git" && account.host === "git.example.test"));
    const account = engine.global().accounts.accounts.find((entry) => entry.kind === "forge" && entry.forge === "git" && entry.host === "git.example.test")!;
    expect(engine.projects.get("shop")!.ctx.project.repositories[0]!.remote?.account).toBe(account.id);
    const view = await handlers("t")(engine).getProject({ params: { id: "shop" }, query: undefined, body: undefined });
    expect(view.forges.repository).toMatchObject({ host: "git.example.test", forge: "git", tool: "git", account: account.id, login: false });
    const ensured = await engine.ensureForgeAccount("git.other.test");
    expect(engine.global().accounts.accounts.find(({ id }) => id === ensured.account)).toMatchObject({ forge: "git", host: "git.other.test", tool: "git" });
  } finally {
    await engine.shutdown();
  }
});

it("creates a Bitbucket account from the user's Git credentials", async () => {
  const home: string = await cliFixture({}, false);
  await writeFile(join(home, ".gitconfig"), '[credential]\n\thelper = "!f() { echo username=ada; echo password=token; }; f"\n');
  const first: Engine = await Engine.start({ home, templates: shippedTemplates });
  try {
    await createProjectWithWorkflows(first, { id: "shop", name: "Shop", repositories: [{ id: "repository", remote: null }] }, []);
    const loaded = first.projects.get("shop")!;
    loaded.ctx.db.definition.write({ ...loaded.ctx.project, repositories: [{ ...loaded.ctx.project.repositories[0]!, remote: { url: "https://bitbucket.org/acme/shop.git", account: "missing" } }] });
  } finally {
    await first.shutdown();
  }
  const engine: Engine = await Engine.start({ home, templates: shippedTemplates });
  try {
    await until(() => engine.global().accounts.accounts.some((account) => account.kind === "forge" && account.forge === "bitbucket" && account.host === "bitbucket.org"));
    const account = engine.global().accounts.accounts.find((entry) => entry.kind === "forge" && entry.forge === "bitbucket" && entry.host === "bitbucket.org")!;
    expect(account).toMatchObject({ tool: "git", user: "ada" });
    expect(engine.projects.get("shop")!.ctx.project.repositories[0]!.remote?.account).toBe(account.id);
    const view = await handlers("t")(engine).getProject({ params: { id: "shop" }, query: undefined, body: undefined });
    expect(view.forges["repository"]).toMatchObject({ host: "bitbucket.org", forge: "bitbucket", tool: "git", account: account.id, login: false });
    const ensured = await engine.ensureForgeAccount("bitbucket.org");
    expect(ensured.account).toBe(account.id);
  } finally {
    await engine.shutdown();
  }
}, 60_000);

it("keeps a pending account check out of the kept states", async () => {
  const gate: string = join(await tempDir(), "release");
  const home: string = await cliFixture({
    gh: `while [ ! -f "${gate}" ]; do /bin/sleep 0.05; done\n${github}`,
    glab: "exit 1",
    aws: "exit 1",
  });
  await setTestConfiguration(home, "accounts", { accounts: [
    { id: "gh-ada", kind: "forge", forge: "github", host: "github.com", user: "ada", tool: "gh", author: { name: "", email: "" } },
  ] });
  const engine: Engine = await Engine.start({ home, templates: shippedTemplates, checkLogins: true });
  try {
    const check: Promise<string> = engine.recheckAccount("gh-ada");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(engine.accountStates()).toEqual({});
    await writeFile(gate, "");
    expect(await check).toBe("logged_in");
    expect(engine.accountStates()).toEqual({ "gh-ada": "logged_in" });
  } finally {
    await writeFile(gate, "");
    await engine.shutdown();
  }
});

it("stores the CLI username after a successful login", async () => {
  const home: string = await cliFixture({ gh: github, glab: gitlab });
  const author: ForgeAccount["author"] = { name: "", email: "" };
  await setTestConfiguration(home, "accounts", { accounts: [
    { id: "github-new", kind: "forge", forge: "github", host: "github.com", user: "", tool: "gh", author },
    { id: "gitlab-new", kind: "forge", forge: "gitlab", host: "gitlab.com", user: "", tool: "glab", author },
  ] });
  const engine: Engine = await Engine.start({ home, templates: shippedTemplates });
  const api = await startApi(engine, { handlers: handlers("t"), validateResponses: true });
  const call = apiClient({ port: api.port, token: api.token });
  try {
    for (const [id, username] of [["github-new", "grace"], ["gitlab-new", "lin"]] as const) {
      const done: Promise<void> = new Promise((resolve) => {
        const listener = (message: LiveMessage): void => {
          if (message.type === "login.progress" && message.done && message.loginId === `tool:${id}`) {
            engine.off("live", listener);
            resolve();
          }
        };
        engine.on("live", listener);
      });
      await call("startAccountLogin", { params: { id } });
      await done;
      expect((await call("getAccounts")).value.accounts.find((account) => account.id === id)).toMatchObject({ user: username, author });
    }
  } finally {
    await api.close();
    await engine.shutdown();
  }
});

it("reads the Jira CLI at startup and on Check and serves the kept state without probing again", async () => {
  const log: string = join(await tempDir(), "jira.log");
  const home: string = await cliFixture({
    acli: `echo "acli $@" >> ${log}\nprintf 'Site: https://team.atlassian.net\\nEmail: ada@example.test\\n'`,
    gh: "exit 1",
    glab: "exit 1",
    aws: "exit 1",
  });
  await writeFile(log, "");
  const engine: Engine = await Engine.start({ home, templates: shippedTemplates, discoverTrackers: true });
  const api = await startApi(engine, { handlers: handlers("t"), validateResponses: true });
  const call = apiClient({ port: api.port, token: api.token });
  const calls = async (): Promise<number> => (await readFile(log, "utf8")).match(/^acli jira auth status/gm)?.length ?? 0;
  try {
    await engine.setupDone;
    await until(() => engine.activeJira() !== null);
    expect(await calls()).toBe(1);
    const active = await call("getActiveJira");
    expect(active).toMatchObject({ site: "team.atlassian.net", account: { user: "ada@example.test" } });
    expect(await call("getActiveJira")).toEqual(active);
    expect(await calls()).toBe(1);
    await call("discoverAccounts");
    expect(await calls()).toBe(2);
    expect(await call("getActiveJira")).toEqual(active);
    expect(await calls()).toBe(2);
  } finally {
    await api.close();
    await engine.shutdown();
  }
});

it("rejects a Bitbucket login with or without an account", async () => {
  const home: string = await cliFixture({}, false);
  const engine: Engine = await Engine.start({ home, templates: shippedTemplates });
  try {
    await expect(engine.startForgeLogin("bitbucket.org")).rejects.toThrow(/Git credentials/);
    await setTestConfiguration(home, "accounts", { accounts: [
      { id: "git-bitbucket-org", kind: "forge", forge: "bitbucket", host: "bitbucket.org", tool: "git", user: "ada", author: { name: "", email: "" } },
    ] });
    await engine.reloadGlobal();
    await expect(engine.startForgeLogin("bitbucket.org")).rejects.toThrow(/Git credentials/);
    await expect(engine.startAccountLogin("git-bitbucket-org")).rejects.toThrow(/Git credentials/);
  } finally {
    await engine.shutdown();
  }
}, 60_000);
