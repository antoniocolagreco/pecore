import { execFileSync } from "node:child_process";
import { setTestConfiguration } from "../configuration";
import { chmod, cp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { jobCommit } from "../../src/jobs/stacked";
import { Engine } from "../../src/main";
import { fakeAgentConfig, modelAccount, until } from "../forge-project";
import { readCreation } from "../../src/projects/create";
import { createProjectWithWorkflows } from "../project";
import { shippedTemplates, tempDir } from "../tmp";

type Request = { url: string; target: string };
type ForgeCase = {
  forge: "github" | "gitlab";
  tool: "gh" | "glab";
  host: string;
  createRepo: string;
  repo: string | undefined;
  user: string | undefined;
  requests(repo: string, branch: string): Request[];
};

const cases: ForgeCase[] = [
  {
    forge: "github",
    tool: "gh",
    host: "github.com",
    createRepo: "create-repo",
    repo: process.env.PECORE_E2E_GITHUB_REPO,
    user: process.env.PECORE_E2E_GITHUB_USER,
    requests: (repo, branch) =>
      (JSON.parse(execFileSync("gh", ["pr", "list", "--repo", repo, "--head", branch, "--state", "all", "--json", "url,baseRefName"], { encoding: "utf8" })) as { url: string; baseRefName: string }[]).map((r) => ({
        url: r.url,
        target: r.baseRefName,
      })),
  },
  {
    forge: "gitlab",
    tool: "glab",
    host: "gitlab.com",
    createRepo: "create-repo",
    repo: process.env.PECORE_E2E_GITLAB_REPO,
    user: process.env.PECORE_E2E_GITLAB_USER,
    requests: (repo, branch) =>
      (JSON.parse(execFileSync("glab", ["mr", "list", "-R", repo, "--source-branch", branch, "--all", "--output", "json"], { encoding: "utf8" })) as { web_url: string; target_branch: string }[]).map((r) => ({
        url: r.web_url,
        target: r.target_branch,
      })),
  },
];

const writeFileNode = {
  name: "write-job-file",
  description: "writes a file named after the job and drafts a pull request",
  kind: "command",
  script: 'echo "$PECORE_JOB_ID" > "e2e-$PECORE_JOB_ID.txt"',
  outcomes: ["done"],
  outputs: { done: "log" },
  filesAccess: "write",
  outcomeRules: [{ exitCode: 0, outcome: "done" }],
  timeoutSec: 30,
};

const workflow = {
  name: "forge-e2e",
  description: "write, commit and deliver a pull or merge request",
  start: "write",
  nodes: { write: { use: "write-job-file" }, commit: { use: "git-commit" }, delivery: { use: "delivery" } },
  edges: [
    { from: "write", on: "done", to: "commit" },
    { from: "commit", on: "success", to: "delivery" },
  ],
  ends: [
    { from: "commit", on: "failure", result: "failed" },
    { from: "delivery", on: "success", result: "succeeded" },
    { from: "delivery", on: "needs_rework", result: "not_delivered" },
  ],
};

const gitWrapper = (realGit: string, flag: string) => `#!/bin/sh
"${realGit}" "$@"
rc=$?
for a; do
  if [ "$a" = push ] && [ -f "${flag}" ]; then exec sleep 100000; fi
done
exit $rc
`;

const ended = (state: string) => ["succeeded", "failed", "not_delivered"].includes(state);

for (const c of cases) {
  describe.skipIf(!c.repo || !c.user)(`phase 4 gate: ${c.forge} delivery with the real ${c.tool} (e2e/forges)`, () => {
    it("creates the base branch if missing, opens one request per job, and delivers once after a kill during push", async () => {
      const repo = c.repo!;
      const url = `https://${c.host}/${repo}.git`;
      const remoteHead = (branch: string) => {
        const out = execFileSync("git", ["ls-remote", url, `refs/heads/${branch}`], { encoding: "utf8" }).trim();
        return out === "" ? null : out.split(/\s+/)[0]!;
      };
      const root = await tempDir();
      const home = join(root, "home");
      const templates = join(root, "templates");
      const bin = join(root, "bin");
      const flag = join(root, "hang-push");
      await cp(shippedTemplates, templates, { recursive: true });
      await writeFile(join(templates, "nodes", "write-job-file.json"), JSON.stringify(writeFileNode));
      await writeFile(join(templates, "workflows", "forge-e2e.json"), JSON.stringify(workflow));
      await mkdir(bin);
      await writeFile(join(bin, "git"), gitWrapper(execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim(), flag));
      await chmod(join(bin, "git"), 0o755);
      const path = process.env.PATH;
      process.env.PATH = `${bin}:${path}`;
      await mkdir(home, { recursive: true });
      const agents = await fakeAgentConfig(root);
      await setTestConfiguration(home, "accounts", { accounts: [{ id: c.forge, kind: "forge", forge: c.forge, host: c.host, tool: c.tool, user: c.user, author: { name: "PE/CORE Test", email: "pecore-test@example.com" } }, modelAccount] });
      await setTestConfiguration(home, "agents", { agents: [{
        id: "agent-default", kind: "agent", name: "Default Agent", color: "purple",
        model: { account: modelAccount.id, model: "m1", effort: null }, compaction: { auto: 131_072, max: 262_144 },
      }] });

      let engine = await Engine.start({ home, templates, agents, checkLogins: false });
      await createProjectWithWorkflows(engine, { id: "e2e", name: "E2E", repositories: [{ id: "repository", remote: { url, account: c.forge }, createRepo: c.createRepo }] }, ["forge-e2e"]);
      let p = engine.project("e2e");
      await until(async () => !(await readCreation(p.ctx.dir)), 180_000);
      expect(remoteHead("main")).not.toBeNull();

      const first = await engine.createJob("e2e", { title: "PE/CORE e2e: one request", request: "x" });
      await until(() => ended(p.executor.job(first).state), 300_000);
      expect(p.executor.job(first)).toMatchObject({ state: "succeeded" });
      expect(c.requests(repo, `factory/${first}`)).toMatchObject([{ target: "main" }]);

      await writeFile(flag, "");
      const second = await engine.createJob("e2e", { title: "PE/CORE e2e: kill during push", request: "x" });
      await until(() => p.ctx.db.events(second).some((e) => e.type === "effect.requested" && e.payload.node === "delivery"), 300_000);
      await new Promise((r) => setTimeout(r, 5000));
      await engine.shutdown();
      await rm(flag);

      engine = await Engine.start({ home, templates, agents, checkLogins: false });
      p = engine.project("e2e");
      expect(p.executor.job(second)).toMatchObject({ state: "paused", waiting_reason: "quit" });
      await p.executor.play(second);
      await until(() => ended(p.executor.job(second).state), 300_000);
      expect(p.executor.job(second)).toMatchObject({ state: "succeeded" });
      expect(remoteHead(`factory/${second}`)).toBe(jobCommit(p.ctx.db, p.ctx.db.events(second)));
      expect(c.requests(repo, `factory/${second}`)).toHaveLength(1);
      // The kill happened during the push, before the request existed, so the
      // restart runs delivery again; the repeat check keeps one request.
      expect(p.ctx.db.events(second).filter((e) => e.type === "effect.requested" && e.payload.node === "delivery")).toHaveLength(2);
      console.log(`${c.forge}: ${c.requests(repo, `factory/${first}`)[0]!.url} ${c.requests(repo, `factory/${second}`)[0]!.url}`);
      await engine.shutdown();
      process.env.PATH = path;
    }, 900_000);
  });
}
