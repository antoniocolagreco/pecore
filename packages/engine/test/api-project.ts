import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTestConfiguration } from "./configuration";
import { apiClient } from "@pecore/schemas";
import { handlers } from "../src/api/handlers";
import { startApi } from "../src/api/server";
import { Engine } from "../src/main";
import { createProjectWithWorkflows } from "./project";
import { shippedTemplates, tempDir } from "./tmp";

const writeHello = {
  name: "write-hello",
  description: "writes hello.txt",
  kind: "command",
  script: "echo hello > hello.txt && echo wrote hello",
  outcomes: ["done"],
  filesAccess: "write",
  outcomeRules: [{ exitCode: 0, outcome: "done" }],
  timeoutSec: 30,
};

const reviewed = {
  name: "reviewed",
  description: "write, human review, commit",
  start: "write",
  nodes: { write: { use: "write-hello" }, human: { use: "human-code-review" }, commit: { use: "git-commit", unblockChildJobs: true } },
  edges: [
    { from: "write", on: "done", to: "human" },
    { from: "human", on: "approved", to: "commit" },
  ],
  ends: [
    { from: "human", on: "changes_requested", result: "not_delivered" },
    { from: "human", on: "rejected", result: "not_delivered" },
    { from: "commit", on: "success", result: "succeeded" },
    { from: "commit", on: "failure", result: "failed" },
  ],
};

export async function apiProject(minFreeDiskGb?: number) {
  const root = await tempDir();
  const home = join(root, "home");
  const templates = join(root, "templates");
  await cp(shippedTemplates, templates, { recursive: true });
  await writeFile(join(templates, "nodes", "write-hello.json"), JSON.stringify(writeHello));
  await writeFile(join(templates, "workflows", "reviewed.json"), JSON.stringify(reviewed));
  if (minFreeDiskGb !== undefined) {
    await mkdir(home);
    await setTestConfiguration(home, "settings", { minFreeDiskGb });
  }
  const engine = await Engine.start({ home, templates });
  await createProjectWithWorkflows(engine, { id: "demo", name: "Demo", repositories: [{ id: "demo", remote: null }] }, ["reviewed"]);
  const api = await startApi(engine, { handlers: handlers("0.0.0-test"), validateResponses: true });
  const call = apiClient({ port: api.port, token: api.token });
  const close = async () => {
    await api.close();
    await engine.shutdown();
  };
  return { home, engine, api, call, close };
}
