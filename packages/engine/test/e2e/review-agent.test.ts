import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { Engine } from "../../src/main";
import { setTestConfiguration } from "../configuration";
import { createProjectWithWorkflows } from "../project";
import { shippedTemplates, tempDir } from "../tmp";

const fakeAgent = fileURLToPath(new URL("../../../agents/test/fake-agent/agent.mjs", import.meta.url));
const init = [
  { expect: "initialize" },
  { send: { jsonrpc: "2.0", id: "$id", result: { protocolVersion: 1, agentCapabilities: {} } } },
];
const newSession = [{ expect: "session/new" }, { send: { jsonrpc: "2.0", id: "$id", result: { sessionId: "S1" } } }];
const prompt = [{ expect: "session/prompt" }];
const replyWith = (text: string) => [
  { send: { jsonrpc: "2.0", method: "session/update", params: { sessionId: "S1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } } } },
  { send: { jsonrpc: "2.0", id: "$id", result: { stopReason: "end_turn" } } },
];

async function until<T>(fn: () => T | undefined, ms = 20000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = fn();
    if (value) return value;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function setup() {
  const root = await tempDir();
  const templates = join(root, "templates");
  await cp(shippedTemplates, templates, { recursive: true });
  await writeFile(join(templates, "nodes", "write-file.json"), JSON.stringify({
    name: "write-file",
    description: "writes hello.txt",
    kind: "command",
    script: "echo hello > hello.txt",
    outcomes: ["done"],
    filesAccess: "write",
    outcomeRules: [{ exitCode: 0, outcome: "done" }],
    timeoutSec: 30,
  }));
  await writeFile(join(templates, "workflows", "reviewed-agent.json"), JSON.stringify({
    name: "reviewed-agent",
    description: "command write, agent review, human review",
    start: "write",
    nodes: { write: { use: "write-file" }, review: { use: "code-review", reads: ["write"] }, human: { use: "human-code-review", reads: ["review"] } },
    edges: [
      { from: "write", on: "done", to: "review" },
      { from: "review", on: "approved", to: "human" },
      { from: "review", on: "changes_requested", to: "write" },
      { from: "human", on: "changes_requested", to: "write" },
    ],
    ends: [
      { from: "human", on: "approved", result: "succeeded" },
      { from: "human", on: "rejected", result: "not_delivered" },
    ],
  }));
  const script = join(root, "agent.jsonl");
  await writeFile(script, [
    ...init,
    ...newSession,
    ...prompt,
    ...replyWith(JSON.stringify({
      outcome: "approved",
      output: {
        baseSha: "0".repeat(40),
        reviews: [{
          id: "agent-review",
          author: { id: "code-review", name: "Code Review", type: "agent" },
          headSha: "0".repeat(40),
          verdict: "approved",
          summary: "Looks good.",
          comments: [],
          changeRequests: [],
          createdAt: "2026-01-01T00:00:00.000Z",
        }],
        riskSnippets: [],
      },
    })),
  ].map((step) => JSON.stringify(step)).join("\n") + "\n");
  const connectors = join(root, "connectors");
  await mkdir(connectors);
  await writeFile(join(connectors, "fake.json"), JSON.stringify({
    name: "fake", title: "Fake", kind: "native",
    harness: { program: "node", versionArgs: ["--version"], versionRange: ">=18.0.0" },
    command: ["{harnessPath}", fakeAgent],
    env: { FAKE_AGENT_SCRIPT: script },
    reader: "claude-code",
  }));
  const home = join(root, "home");
  await mkdir(home);
  await setTestConfiguration(home, "accounts", { accounts: [{ id: "fake", kind: "model", provider: "fakeco", connector: "fake", login: "subscription" }] });
  await setTestConfiguration(home, "profiles", { profiles: [{ id: "p1", account: "fake", model: "m1" }] });
  await setTestConfiguration(home, "tiers", { tiers: { strong: ["p1"], standard: ["p1"] } });
  const engine = await Engine.start({ home, templates, agents: { connectorsDir: connectors, adaptersDir: join(root, "adapters"), adapters: {} }, checkLogins: false });
  await createProjectWithWorkflows(engine, { id: "demo", name: "Demo", repositories: [{ id: "repository", remote: null }] }, ["reviewed-agent"]);
  return { engine, project: engine.project("demo") };
}

describe("agent code review", () => {
  it("keeps an agent review and the human review in one artifact", async () => {
    const { engine, project } = await setup();
    try {
      const id = await engine.createJob("demo", { title: "Agent review", request: "x" });
      const item = await until(() => project.ctx.db.db.prepare(
        "SELECT id, subject_hash FROM human_queue WHERE job_id = ? AND kind = 'human-node' AND state = 'open'",
      ).get(id) as { id: string; subject_hash: string } | undefined);
      const before = project.executor.artifacts(id).findLast(({ type }) => type === "code_review")!;
      const agent = JSON.parse(project.ctx.db.requireArtifact(before).toString("utf8")) as { reviews: { author: { type: string; id: string }; headSha: string }[] };
      expect(agent.reviews).toMatchObject([{ author: { type: "agent" }, summary: "Looks good." }]);
      expect(agent.reviews[0]?.author.id).toBe("code-review");
      expect(agent.reviews[0]?.headSha).toMatch(/^[0-9a-f]{40}$/);
      await project.executor.answer(item.id, "approved", "Approved.", item.subject_hash);
      await until(() => ["succeeded", "failed"].includes(project.executor.job(id).state));
      expect(project.executor.job(id).state).toBe("succeeded");
      const final = project.executor.artifacts(id).findLast(({ type }) => type === "code_review")!;
      const reviews = (JSON.parse(project.ctx.db.requireArtifact(final).toString("utf8")) as { reviews: { author: { type: string }; verdict: string }[] }).reviews;
      expect(reviews.map(({ author, verdict }) => ({ type: author.type, verdict }))).toEqual([
        { type: "agent", verdict: "approved" },
        { type: "human", verdict: "approved" },
      ]);
    } finally {
      await engine.shutdown();
    }
  }, 60000);
});
