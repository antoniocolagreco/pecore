import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Engine } from "../src/main";
import { setTestConfiguration } from "./configuration";
import { FakeForge, forgeAccount } from "./fake-forge";
import { createProjectWithRecipes } from "./project";
import { shippedTemplates, tempDir } from "./tmp";

const writeSpec = {
  name: "write-spec",
  description: "writes hello.txt and drafts a pull request",
  kind: "command",
  script: 'echo hello > hello.txt && mkdir -p .pecore && printf \'{"title":"Add hello","body":"Add hello.txt"}\' > .pecore/spec.json',
  outcomes: ["done"],
  outputs: { done: "pull_request" },
  filesAccess: "write",
  outcomeRules: [{ exitCode: 0, outcome: "done" }],
  outputRules: { done: { file: ".pecore/spec.json" } },
  timeoutSec: 30,
};

const deliver = {
  name: "deliver",
  description: "Write, commit, push and open a pull request",
  start: "write",
  nodes: { write: { use: "write-spec" }, commit: { use: "git-commit" }, push: { use: "git-push" }, pr: { use: "open-pr", reads: ["write"] } },
  edges: [
    { from: "write", on: "done", to: "commit" },
    { from: "commit", on: "success", to: "push" },
    { from: "push", on: "success", to: "pr" },
  ],
  ends: [
    { from: "commit", on: "failure", result: "failed" },
    { from: "push", on: "failure", result: "failed" },
    { from: "pr", on: "success", result: "succeeded" },
    { from: "pr", on: "failure", result: "failed" },
  ],
};

export async function until<T>(fn: () => T | undefined | false | Promise<T | undefined | false>, ms = 30000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
}

export async function forgeHome() {
  const forge = await FakeForge.start();
  const root = await tempDir();
  const home = join(root, "home");
  const templates = join(root, "templates");
  await cp(shippedTemplates, templates, { recursive: true });
  await writeFile(join(templates, "nodes", "write-spec.json"), JSON.stringify(writeSpec));
  await writeFile(join(templates, "recipes", "deliver.json"), JSON.stringify(deliver));
  await mkdir(home, { recursive: true });
  await setTestConfiguration(home, "accounts", { accounts: [forgeAccount] });
  return { forge, home, templates };
}

export async function forgeProject() {
  const h = await forgeHome();
  await h.forge.createRepo("acme/shop");
  const engine = await Engine.start({ home: h.home, templates: h.templates });
  await createProjectWithRecipes(engine, { id: "shop", name: "Shop", repo: { url: "https://github.com/acme/shop.git", account: forgeAccount.id } }, ["deliver"]);
  return { ...h, engine };
}
