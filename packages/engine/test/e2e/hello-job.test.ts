import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { apiClient } from "@pecore/schemas";
import { setTestConfiguration } from "../configuration";
import { handlers } from "../../src/api/handlers";
import { startApi } from "../../src/api/server";
import { Engine } from "../../src/main";
import { shippedTemplates, tempDir } from "../tmp";

const real = process.env.PECORE_REAL === "1";
const agentsRoot = fileURLToPath(new URL("../../../agents/", import.meta.url));
const connectorsDir = fileURLToPath(new URL("../../../app/resources/connectors/", import.meta.url));

const helloNode = {
  name: "hello-file",
  description: "writes hello.txt with hi",
  kind: "agent",
  prompt: "hello-file.md",
  agent: { tier: "strong" },
  outcomes: ["success"],
  changesFiles: true,
  timeoutSec: 300,
  retry: 0,
};

const helloRecipe = {
  name: "hello-file",
  description: "one agent node that writes hello.txt",
  start: "write",
  nodes: { write: { use: "hello-file" } },
  ends: [{ from: "write", on: "success", result: "succeeded" }],
};

describe.skipIf(!real)("one-node job through the local API with Claude Code, normal mode", () => {
  it("creates hello.txt and finishes", async () => {
    const root = await tempDir();
    const home = join(root, "home");
    const templates = join(root, "templates");
    await cp(shippedTemplates, templates, { recursive: true });
    await writeFile(join(templates, "nodes", "hello-file.json"), JSON.stringify(helloNode));
    await writeFile(join(templates, "nodes", "hello-file.md"), [
      "Create a file named `hello.txt` in the current directory with exactly the text `hi` followed by a newline.",
      "Do not change any other file.",
      "End your turn with the required JSON result and the `success` outcome.",
      "",
    ].join("\n"));
    await writeFile(join(templates, "recipes", "hello-file.json"), JSON.stringify(helloRecipe));
    await mkdir(home, { recursive: true });
    await setTestConfiguration(home, "accounts", { accounts: [{ id: "claude", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" }] });
    await setTestConfiguration(home, "profiles", { profiles: [{ id: "sonnet", account: "claude", model: "sonnet", effort: "medium" }] });
    await setTestConfiguration(home, "tiers", { tiers: { frontier: ["sonnet"], strong: ["sonnet"], standard: ["sonnet"], cheap: ["sonnet"] } });
    await setTestConfiguration(home, "agents", { agents: [{ id: "agent-default", kind: "agent", name: "Default Agent", color: "purple", model: { account: "claude", model: "sonnet", effort: "medium" }, compaction: { auto: 131_072, max: 262_144 } }] });
    const adapters = (await import(join(agentsRoot, "adapters.json"), { with: { type: "json" } })).default as { adapters: Record<string, { version: string; entry: string }> };
    const engine = await Engine.start({ home, templates, agents: { connectorsDir, adaptersDir: join(agentsRoot, "out", "adapters"), adapters: adapters.adapters }, checkLogins: false });
    const api = await startApi(engine, { handlers: handlers("0.0.0-test"), validateResponses: true });
    const call = apiClient({ port: api.port, token: api.token });
    try {
      expect(engine.global().settings.protectedMode).toBe(false);
      await call("createProject", { body: { project: { id: "hello", name: "Hello", repo: null, baseBranch: "main" } } });
      await call("instantiate", { body: { kind: "recipe", name: "hello-file", project: "hello" } });
      const { id } = await call("createJob", { body: { project: "hello", recipe: "hello-file", title: "Write hello.txt", request: "Create hello.txt containing hi." } });
      const p = engine.project("hello");
      const workdir = join(p.ctx.dir, "work", id);
      let seen: string | null = null;
      let detail = await call("getJob", { params: { id } });
      for (;;) {
        const content = await readFile(join(workdir, "hello.txt"), "utf8").catch(() => null);
        if (content !== null) seen = content;
        if (["succeeded", "failed", "not_delivered", "stopped"].includes(detail.job.state)) break;
        await new Promise((r) => setTimeout(r, 500));
        detail = await call("getJob", { params: { id } });
      }
      if (detail.job.state !== "succeeded") {
        console.log("FINAL", detail.job.state, detail.job.failureReason, detail.job.waitingReason);
        console.log(JSON.stringify(engine.why(id), null, 2));
        for (const attempt of detail.attempts) {
          console.log(`LOG ${attempt.nodeRunId} ${attempt.id}`);
          for (const line of p.ctx.db.logs.read(attempt.id)) console.log(JSON.stringify(line));
        }
      }
      expect(seen?.trim()).toBe("hi");
      expect(detail.job.state).toBe("succeeded");
    } finally {
      await api.close();
      await engine.shutdown();
    }
  }, 3_600_000);
});
