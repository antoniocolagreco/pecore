import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { hasCommandAccount, workflowNodeOutcomes } from "@pecore/schemas";
import { describe, expect, it } from "vitest";
import { shippedTemplates, tempDir } from "../../test/tmp";
import { loadNodeFile } from "../definitions/load";

const exec = promisify(execFile);
const nodeFile: string = join(shippedTemplates, "nodes", "check-ci.json");
const commit: string = "a".repeat(40);

async function runCi(forge: "github" | "gitlab", cli: string, includeUrl: boolean = true) {
  const dir: string = await tempDir();
  const url: string = forge === "github" ? "https://github.com/team/app/pull/3" : "https://gitlab.com/team/app/-/merge_requests/3";
  const env: NodeJS.ProcessEnv = {
    PATH: `${dir}:${process.env.PATH}`,
    GH_HOST: forge === "github" ? "github.com" : undefined,
    GITLAB_HOST: forge === "gitlab" ? "gitlab.com" : undefined,
    PECORE_PROJECT_REPO_OWNER: "team",
    PECORE_PROJECT_REPO_NAME: "app",
    PECORE_PROJECT_REPO_URL: `https://${forge}.com/team/app.git`,
    PECORE_JOB_COMMIT: commit,
    COMMIT: commit,
  };
  await writeFile(join(dir, forge === "github" ? "gh" : "glab"), `#!/bin/sh\n${cli}\n`, { mode: 0o700 });
  const { value: node } = await loadNodeFile(nodeFile);
  if (!hasCommandAccount(node)) throw new Error("Check CI needs a Command with an account");
  const child = exec("/bin/sh", ["-c", node.script, node.name], { cwd: dir, env, timeout: 5_000 });
  child.child.stdin!.end(JSON.stringify({ pull_request: { title: "CI fixture", body: "", ...(includeUrl ? { url } : {}) } }));
  const code: unknown = await child.then(() => 0, (error: { code: unknown }) => error.code);
  return { code, log: await readFile(join(dir, "ci-report.log"), "utf8") };
}

describe("Check CI", () => {
  it("runs as a Command with the project account and exposes the node wait outcomes", async () => {
    const loaded = await loadNodeFile(nodeFile);
    expect(loaded.errors).toEqual([]);
    expect(loaded.value).toMatchObject({ kind: "command", account: "project.account", wait: { intervalSec: 30, timeoutSec: 1800 }, outputs: { failure: "log" } });
    expect(workflowNodeOutcomes(loaded.value!.outcomes, true)).toEqual(["success", "failure", "timeout"]);
  });

  it("explains when the pull request has no URL", async () => {
    expect(await runCi("github", "exit 99", false)).toEqual({ code: 1, log: "CI needs a pull or merge request URL\n" });
  });

  it("waits while a reported check is pending and passes only when every check passes", async () => {
    const pending: string = `
if [ "$2" = view ]; then printf '%s\\n' "$COMMIT"; exit 0; fi
echo '[{"name":"unit, linux","bucket":"pass"},{"name":"lint","bucket":"pending"}]'
exit 8`;
    expect(await runCi("github", pending)).toEqual({ code: 75, log: "" });
    const passed: string = `
if [ "$2" = view ]; then printf '%s\\n' "$COMMIT"; exit 0; fi
echo '[{"name":"unit, linux","bucket":"pass"},{"name":"lint","bucket":"pass"}]'`;
    expect(await runCi("github", passed)).toEqual({ code: 0, log: `CI passed for ${commit}\n` });
    const missing: string = `
if [ "$2" = view ]; then printf '%s\\n' "$COMMIT"; exit 0; fi
echo '[]'`;
    expect(await runCi("github", missing)).toEqual({ code: 75, log: "" });
  });

  it("includes each failed check's name, description and link in its report", async () => {
    const result = await runCi("github", `
if [ "$2" = view ]; then printf '%s\\n' "$COMMIT"; exit 0; fi
echo '[{"name":"build","bucket":"cancel"},{"name":"unit","bucket":"fail","description":"broken test","link":"https://github.com/team/app/actions/runs/3"}]'
exit 1`);
    expect(result).toEqual({ code: 1, log: `CI failed for commit ${commit}\nbuild: cancel\n\nunit: broken test\nhttps://github.com/team/app/actions/runs/3\n` });
  });

  it("reports a changed request head as failure", async () => {
    expect(await runCi("github", "echo moved")).toEqual({ code: 1, log: `The request no longer targets commit ${commit} (head: moved)\n` });
  });

  it("checks the request head again after reading the checks", async () => {
    const cli: string = `
if [ "$2" = view ]; then
  if [ -f "$PWD/checked" ]; then printf 'moved\\n'; else printf '%s\\n' "$COMMIT"; fi
  exit 0
fi
: > "$PWD/checked"
echo '[{"name":"unit","bucket":"pass"}]'`;
    expect(await runCi("github", cli)).toEqual({ code: 1, log: `The request no longer targets commit ${commit} (head: moved)\n` });
  });

  it("waits for a GitLab pipeline on the saved commit and reports pipeline failure", async () => {
    expect(await runCi("gitlab", `printf '{"sha":"%s","head_pipeline":{"sha":"old","status":"success"}}\\n' "$COMMIT"`))
      .toEqual({ code: 75, log: "" });
    expect(await runCi("gitlab", `printf '{"sha":"%s","head_pipeline":{"sha":"%s","status":"failed"}}\\n' "$COMMIT" "$COMMIT"`))
      .toEqual({ code: 1, log: `CI failed for commit ${commit}\nPipeline: failed\n\n` });
  });

  it("reports a changed GitLab merge request head as failure", async () => {
    expect(await runCi("gitlab", `printf '{"sha":"moved","head_pipeline":{"sha":"%s","status":"success"}}\\n' "$COMMIT"`))
      .toEqual({ code: 1, log: `The request no longer targets commit ${commit} (head: moved)\n` });
  });

  it("waits for the GitLab pipeline of the saved commit and passes when it succeeds", async () => {
    const running: string = `printf '{"sha":"%s","head_pipeline":{"sha":"%s","status":"running"}}\\n' "$COMMIT" "$COMMIT"`;
    expect(await runCi("gitlab", running)).toEqual({ code: 75, log: "" });
    const passed: string = `printf '{"sha":"%s","head_pipeline":{"sha":"%s","status":"success"}}\\n' "$COMMIT" "$COMMIT"`;
    expect(await runCi("gitlab", passed)).toEqual({ code: 0, log: `CI passed for ${commit}\n` });
  });
});
