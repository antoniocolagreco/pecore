import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { tempDir } from "../../test/tmp";
import { shippedTemplates } from "../../test/tmp";

const scripts = join(shippedTemplates, "forges", "nodes");
afterEach(() => vi.unstubAllEnvs());

async function runScript(name: string, script: string, cwd: string, env: NodeJS.ProcessEnv, input = ""): Promise<{ code: number; stdout: string }> {
  const { execFile } = await import("node:child_process");
  return new Promise((resolve) => {
    const child = execFile("/bin/sh", ["-c", script, name], { cwd, env, maxBuffer: 10_000_000 }, (error, stdout) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout });
    });
    child.stdin?.end(input);
  });
}

async function git(cwd: string, args: string[]): Promise<string> {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

async function deliveryRepo(root: string): Promise<{ workdir: string; remote: string }> {
  const remote: string = join(root, "remote.git");
  const workdir: string = join(root, "work");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  await mkdir(workdir);
  await git(workdir, ["init", "-q", "-b", "main"]);
  await git(workdir, ["config", "user.name", "Test"]);
  await git(workdir, ["config", "user.email", "test@example.com"]);
  await writeFile(join(workdir, "README.md"), "base\n");
  await git(workdir, ["add", "."]);
  await git(workdir, ["commit", "-q", "-m", "base"]);
  await git(workdir, ["remote", "add", "origin", remote]);
  await git(workdir, ["push", "-q", "-u", "origin", "main"]);
  await git(workdir, ["checkout", "-q", "-b", "factory/job"]);
  await writeFile(join(workdir, "hello.txt"), "hello\n");
  await git(workdir, ["add", "."]);
  await git(workdir, ["commit", "-q", "-m", "hello"]);
  return { workdir, remote };
}

async function fakeGlab(root: string): Promise<string> {
  const bin: string = join(root, "bin");
  await mkdir(bin);
  const state: string = join(root, "glab-state.json");
  await writeFile(state, JSON.stringify({ next: 1, mrs: [] }));
  await writeFile(join(bin, "glab"), `#!/usr/bin/env node
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const file = ${JSON.stringify(state)};
const read = () => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (s) => fs.writeFileSync(file, JSON.stringify(s, null, 2));
const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const positional = args.slice(2).filter((a, i, rest) => !a.startsWith("-") && !["--target-branch", "--title", "--description", "--source-branch", "--output"].includes(rest[i - 1]));
const state = read();
const cmd = args.slice(0, 2).join(" ");
const head = () => execFileSync("git", ["rev-parse", "HEAD"], { cwd: process.cwd(), encoding: "utf8" }).trim();
const mrs = () => state.mrs.filter((m) => flag("--source-branch") === undefined || m.source_branch === flag("--source-branch"));
const done = (out) => { if (out !== undefined) process.stdout.write(out + "\\n"); process.exit(0); };
if (cmd === "mr list") done(JSON.stringify(mrs().map((m) => ({ iid: m.iid, state: m.state, web_url: m.web_url }))));
if (cmd === "mr view") {
  const mr = state.mrs.find((m) => String(m.iid) === String(positional[0]));
  if (!mr) done("{}");
  done(JSON.stringify({ ...mr, sha: head(), head_pipeline: { status: process.env.FAKE_GLAB_PIPELINE ?? "success", web_url: "https://gitlab.example.com/pipeline/1" } }));
}
if (cmd === "mr create") {
  const iid = state.next++;
  const mr = { iid, state: "opened", web_url: "https://gitlab.example.com/team/app/-/merge_requests/" + iid,
    source_branch: flag("--source-branch"), target_branch: flag("--target-branch"), title: flag("--title"),
    description: flag("--description") ?? "", draft: args.includes("--draft") };
  state.mrs.push(mr);
  write(state);
  done(mr.web_url);
}
if (cmd === "mr update") {
  const mr = state.mrs.find((m) => String(m.iid) === String(positional[0]));
  if (!mr) done();
  if (flag("--target-branch") !== undefined) mr.target_branch = flag("--target-branch");
  if (flag("--title") !== undefined) mr.title = flag("--title");
  if (flag("--description") !== undefined) mr.description = flag("--description");
  if (args.includes("--ready")) mr.draft = false;
  write(state);
  done();
}
done();
`, { mode: 0o700 });
  return state;
}

it("reads the GitLab merge request state and its conflict from the forge", async () => {
  const dir: string = await tempDir();
  const script: string = `#!/bin/sh
set -eu
case "$2" in
  list) printf '%s\\n' '[{"iid":3,"state":"opened","web_url":"https://gitlab.example.com/team/app/-/merge_requests/3","target_branch":"main","detailed_merge_status":"cannot_be_merged"}]' ;;
  view) printf '%s\\n' '{"state":"opened","web_url":"https://gitlab.example.com/team/app/-/merge_requests/3","target_branch":"main","draft":true,"detailed_merge_status":"cannot_be_merged","blocking_discussions_resolved":false}' ;;
  *) exit 2 ;;
esac`;
  await writeFile(join(dir, "glab"), script, { mode: 0o700 });
  vi.stubEnv("PATH", `${dir}:${process.env.PATH ?? ""}`);
  vi.stubEnv("PECORE_PROJECT_REPO_URL", "https://gitlab.example.com/team/app.git");
  vi.stubEnv("PECORE_JOB_BRANCH", "factory/job");
  const body: string = await readFile(join(scripts, "gitlab-mr-state.sh"), "utf8");
  const result = await runScript("gitlab-mr-state", body, process.cwd(), process.env);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    url: "https://gitlab.example.com/team/app/-/merge_requests/3",
    state: "open",
    draft: "draft",
    mergeable: "conflicting",
    review: "changes_requested",
    base: "main",
  });
});

it("creates, updates and readies a GitLab merge request once", async () => {
  const root: string = await tempDir();
  const { workdir, remote } = await deliveryRepo(root);
  const glabState: string = await fakeGlab(root);
  vi.stubEnv("PATH", `${join(root, "bin")}:${process.env.PATH ?? ""}`);
  vi.stubEnv("PECORE_PROJECT_REPO_URL", remote);
  vi.stubEnv("PECORE_PROJECT_REPO_OWNER", "team");
  vi.stubEnv("PECORE_PROJECT_REPO_NAME", "app");
  vi.stubEnv("PECORE_JOB_BRANCH", "factory/job");
  vi.stubEnv("PECORE_JOB_TARGET", "main");
  vi.stubEnv("PECORE_PROJECT_UPDATE_BRANCHES", "rebase");
  const script: string = JSON.parse(await readFile(join(scripts, "gitlab-mr.json"), "utf8")).script as string;
  const probe: string = await readFile(join(scripts, "gitlab-mr-probe.sh"), "utf8");
  const input: string = JSON.stringify({ pull_request: { title: "Add hello", body: "Add hello.txt" } });

  const first = await runScript("gitlab-mr", script, workdir, process.env, input);
  expect(first.code).toBe(0);
  let state = JSON.parse(await readFile(glabState, "utf8")) as { mrs: { iid: number; draft: boolean; title: string; description: string }[] };
  expect(state.mrs).toMatchObject([{ iid: 1, draft: false, title: "Add hello", description: "Add hello.txt" }]);
  expect(JSON.parse(await readFile(join(workdir, ".pecore", "delivery-pull-request.json"), "utf8"))).toMatchObject({
    title: "Add hello", url: "https://gitlab.example.com/team/app/-/merge_requests/1",
  });

  const delivered = await runScript("gitlab-mr-probe", probe, workdir, process.env, input);
  expect(delivered.code).toBe(0);
  expect(JSON.parse(delivered.stdout)).toEqual({ state: "delivered" });

  await writeFile(join(workdir, "hello.txt"), "hello again\n");
  await git(workdir, ["add", "."]);
  await git(workdir, ["commit", "-q", "-m", "again"]);
  const second = await runScript("gitlab-mr", script, workdir, process.env, input);
  expect(second.code).toBe(0);
  state = JSON.parse(await readFile(glabState, "utf8")) as typeof state;
  expect(state.mrs).toHaveLength(1);

  vi.stubEnv("FAKE_GLAB_PIPELINE", "failed");
  await writeFile(join(workdir, "hello.txt"), "hello a third time\n");
  await git(workdir, ["add", "."]);
  await git(workdir, ["commit", "-q", "-m", "third"]);
  const failed = await runScript("gitlab-mr", script, workdir, process.env, input);
  expect(failed.code).toBe(1);
  expect(await readFile(join(workdir, ".pecore", "delivery-feedback.txt"), "utf8")).toContain("Pipeline: failed");
}, 60_000);
