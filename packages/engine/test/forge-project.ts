import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Engine } from "../src/main";
import { setTestConfiguration } from "./configuration";
import { FakeForge, forgeAccount } from "./fake-forge";
import { createProjectWithWorkflows } from "./project";
import { shippedTemplates, tempDir } from "./tmp";

const fakeAgent = fileURLToPath(new URL("../../agents/test/fake-agent/agent.mjs", import.meta.url));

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
  description: "Write, commit and deliver a pull request",
  start: "write",
  nodes: { write: { use: "write-spec" }, commit: { use: "git-commit", unblockChildJobs: true }, delivery: { use: "delivery", reads: ["write"] } },
  edges: [
    { from: "write", on: "done", to: "commit" },
    { from: "commit", on: "success", to: "delivery" },
    { from: "delivery", on: "needs_rework", to: "write" },
  ],
  ends: [
    { from: "commit", on: "failure", result: "failed" },
    { from: "delivery", on: "success", result: "succeeded" },
  ],
};

const init = [{ expect: "initialize" }, { send: { jsonrpc: "2.0", id: "$id", result: { protocolVersion: 1, agentCapabilities: { loadSession: false, sessionCapabilities: { resume: {} } } } } }];
const session = [{ expect: "session/new" }, { send: { jsonrpc: "2.0", id: "$id", result: { sessionId: "S1" } } }];
const prompt = { expect: "session/prompt" };
const answer = (value: object) => ({
  send: { jsonrpc: "2.0", method: "session/update", params: { sessionId: "S1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: JSON.stringify(value) } } } },
});
const usageAnswer = { send: { jsonrpc: "2.0", id: "$id", result: { stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 20, cachedReadTokens: 0, cachedWriteTokens: 0 } } } };

export async function until<T>(fn: () => T | undefined | false | Promise<T | undefined | false>, ms = 30000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
}

export const modelAccount = { id: "fake", kind: "model", provider: "fakeco", connector: "fake", login: "subscription" } as const;

export async function fakeAgentConfig(root: string): Promise<{ connectorsDir: string; adaptersDir: string; adapters: Record<string, never> }> {
  const connectors = join(root, "connectors");
  const script = join(root, "agent.jsonl");
  await mkdir(connectors, { recursive: true });
  await writeFile(script, [
    ...init, ...session, prompt,
    answer({ outcome: "success", output: { title: "Add hello", body: "Add hello.txt" } }),
    usageAnswer,
  ].map((step) => JSON.stringify(step)).join("\n") + "\n");
  await writeFile(join(connectors, "fake.json"), JSON.stringify({
    name: "fake", title: "Fake", kind: "native",
    harness: { program: "node", versionArgs: ["--version"], versionRange: ">=18.0.0" },
    command: ["{harnessPath}", fakeAgent],
    env: { FAKE_AGENT_SCRIPT: script },
    reader: "claude-code",
    loginCheck: { kind: "models", source: "command", command: ["/bin/sh", "-c", "printf '%s\\n' m1"], pattern: "^\\S+$" },
  }));
  return { connectorsDir: connectors, adaptersDir: join(root, "adapters"), adapters: {} };
}

export async function forgeHome() {
  const forge = await FakeForge.start();
  const root = await tempDir();
  const home = join(root, "home");
  const templates = join(root, "templates");
  await cp(shippedTemplates, templates, { recursive: true });
  await writeFile(join(templates, "nodes", "write-spec.json"), JSON.stringify(writeSpec));
  await writeFile(join(templates, "workflows", "deliver.json"), JSON.stringify(deliver));
  await mkdir(home, { recursive: true });
  await setTestConfiguration(home, "accounts", { accounts: [forgeAccount] });
  return { forge, root, home, templates };
}

export async function forgeProject(options: { deliveryTimeoutSec?: number; nodes?: Record<string, object>; severalRepositories?: boolean } = {}) {
  const h = await forgeHome();
  await h.forge.createRepo("acme/shop");
  if (options.severalRepositories) await h.forge.createRepo("acme/shop-admin");
  if (options.deliveryTimeoutSec !== undefined) {
    const file = join(h.templates, "nodes", "delivery.json");
    const node = JSON.parse(await readFile(file, "utf8")) as { timeoutSec: number };
    await writeFile(file, JSON.stringify({ ...node, timeoutSec: options.deliveryTimeoutSec }));
  }
  for (const [name, node] of Object.entries(options.nodes ?? {})) {
    await writeFile(join(h.templates, "nodes", `${name}.json`), JSON.stringify(node));
  }
  const agents = await fakeAgentConfig(h.root);
  await setTestConfiguration(h.home, "accounts", { accounts: [forgeAccount, modelAccount] });
  await setTestConfiguration(h.home, "agents", { agents: [{
    id: "agent-default", kind: "agent", name: "Default Agent", color: "purple",
    model: { account: modelAccount.id, model: "m1", effort: null }, compaction: { auto: 131_072, max: 262_144 },
  }] });
  const engine = await Engine.start({ home: h.home, templates: h.templates, agents, checkLogins: false });
  await createProjectWithWorkflows(engine, {
    id: "shop",
    name: "Shop",
    repositories: [
      { id: "shop", remote: { url: "https://github.com/acme/shop.git", account: forgeAccount.id } },
      ...(options.severalRepositories ? [{ id: "admin", remote: { url: "https://github.com/acme/shop-admin.git", account: forgeAccount.id } }] : []),
    ],
  }, ["deliver"]);
  return { ...h, agents, engine };
}
