import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PullRequestState } from "@pecore/schemas";
import { until } from "../../test/forge-project";
import { shippedTemplates, tempDir } from "../../test/tmp";

const fixtures = fileURLToPath(new URL("../../test/fixtures/", import.meta.url));
const forgeNodes = join(shippedTemplates, "forges", "nodes");

type Options = {
  list?: string;
  pr?: string;
  checks?: string;
  comments?: string;
  codeCommitPr?: string;
  repoUrl?: string;
  fail?: string;
  noJq?: boolean;
};

function script(fixturesDir: string, options: Required<Pick<Options, "list" | "pr" | "checks" | "comments" | "fail">>): string {
  return `#!/bin/sh
${options.fail ? `printf 'curl: (22) The requested URL returned error: %s\\n' "${options.fail}" >&2; exit 22` : ""}
case "$*" in
  *mergeability/checks*) cat "${join(fixturesDir, options.checks)}" ;;
  *comments*) cat "${join(fixturesDir, options.comments)}" ;;
  *pullrequests/17*) cat "${join(fixturesDir, options.pr)}" ;;
  *pullrequests\\?*) cat "${join(fixturesDir, options.list)}" ;;
  *) exit 1 ;;
esac
`;
}

async function runState(scriptName: string, forge: "bitbucket" | "codecommit", options: Options = {}): Promise<PullRequestState> {
  const root: string = await tempDir();
  const bin: string = join(root, "bin");
  const home: string = join(root, "home");
  await mkdir(bin, { recursive: true });
  await mkdir(home, { recursive: true });
  const repoUrl: string = options.repoUrl ?? (forge === "bitbucket" ? "https://bitbucket.org/acme/shop.git" : "https://git-codecommit.eu-south-1.amazonaws.com/v1/repos/shop.git");
  if (forge === "bitbucket") {
    await writeFile(join(home, ".gitconfig"), '[credential]\n\thelper = "!f() { echo username=ada; echo password=token; }; f"\n');
    await writeFile(join(bin, "curl"), script(join(fixtures, "bitbucket"), {
      list: options.list ?? "pull-requests.json",
      pr: options.pr ?? "pull-request.json",
      checks: options.checks ?? "mergeability-checks.json",
      comments: options.comments ?? "comments.json",
      fail: options.fail ?? "",
    }), { mode: 0o755 });
    if (options.noJq) await writeFile(join(bin, "jq"), "#!/bin/sh\nprintf 'jq: not found\\n' >&2\nexit 127\n", { mode: 0o755 });
  } else {
    if (options.noJq) await writeFile(join(bin, "jq"), "#!/bin/sh\nprintf 'jq: not found\\n' >&2\nexit 127\n", { mode: 0o755 });
    await writeFile(join(bin, "aws"), `#!/bin/sh
command=""
status=""
previous=""
for arg in "$@"; do
  case "$arg" in
    list-pull-requests|get-pull-request|get-merge-conflicts|get-comments-for-pull-request) command="$arg" ;;
  esac
  [ "$previous" = "--pull-request-status" ] && status="$arg"
  previous="$arg"
done
${options.fail ? `printf '%s\\n' '${options.fail}' >&2; exit 255` : `case "$command" in
  list-pull-requests) if [ "$status" = "OPEN" ]; then printf '["17"]\\n'; else printf '[]\\n'; fi ;;
  get-pull-request) cat "${join(fixtures, "codecommit", options.codeCommitPr ?? "pull-request.json")}" ;;
  get-merge-conflicts) printf '{"mergeable":false}\\n' ;;
  get-comments-for-pull-request) cat "${join(fixtures, "codecommit", "comments.json")}" ;;
  *) exit 1 ;;
esac`}
`, { mode: 0o755 });
  }
  const body: string = await readFile(join(forgeNodes, scriptName), "utf8");
  const result: string = execFileSync("/bin/sh", ["-c", body, scriptName], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      HOME: home,
      PATH: `${bin}:${process.env.PATH}`,
      PECORE_PROJECT_REPO_OWNER: "acme",
      PECORE_PROJECT_REPO_NAME: "shop",
      PECORE_PROJECT_REPO_URL: repoUrl,
      PECORE_JOB_BRANCH: "factory/17",
      PECORE_JOB_TARGET: "main",
      AWS_PROFILE: "work",
    },
  });
  return PullRequestState.parse(JSON.parse(result.trim().split("\n").at(-1)!));
}

describe("forge pull request state from recorded responses", () => {
  it("reads a Bitbucket change request from the by-id response, not the list", async () => {
    expect(await runState("bitbucket-pr-state.sh", "bitbucket")).toEqual({
      url: "https://bitbucket.org/acme/shop/pull-requests/17",
      state: "open",
      draft: "draft",
      mergeable: "conflicting",
      review: "changes_requested",
      base: "main",
      comments: [{ id: "901", author: "Ada", body: "Use the schema.", createdAt: "2026-12-06T11:00:00.000000+00:00" }],
      checkedAt: expect.any(Number),
    });
  });

  it("reads a superseded Bitbucket pull request as closed", async () => {
    expect(await runState("bitbucket-pr-state.sh", "bitbucket", { list: "pull-requests-superseded.json", pr: "pull-request-superseded.json" })).toMatchObject({ state: "closed" });
  });

  it("reads a merged Bitbucket pull request as merged", async () => {
    expect(await runState("bitbucket-pr-state.sh", "bitbucket", { pr: "pull-request-merged.json" })).toMatchObject({ state: "merged" });
  });

  it("treats a Bitbucket merge_impossible check as conflicting", async () => {
    expect(await runState("bitbucket-pr-state.sh", "bitbucket", { checks: "mergeability-impossible.json" })).toMatchObject({ mergeable: "conflicting" });
  });

  it("reports a Bitbucket authentication failure instead of an empty state", async () => {
    await expect(runState("bitbucket-pr-state.sh", "bitbucket", { fail: "401" })).rejects.toThrow(/error: 401/);
  });

  it("reads CodeCommit open state and comments, and reports the states it does not expose as unknown", async () => {
    const state = await runState("codecommit-pr-state.sh", "codecommit");
    expect(state).toMatchObject({
      state: "open",
      draft: "ready",
      mergeable: "conflicting",
      review: "unknown",
      base: "main",
      comments: [{ id: "901", author: "ada", body: "Use the schema.", createdAt: "2026-12-06T11:00:00.000000+00:00" }],
    });
  });

  it("reads a merged CodeCommit pull request as merged", async () => {
    expect(await runState("codecommit-pr-state.sh", "codecommit", { codeCommitPr: "pull-request-merged.json" })).toMatchObject({ state: "merged" });
  });

  it("reads a closed, unmerged CodeCommit pull request as closed", async () => {
    expect(await runState("codecommit-pr-state.sh", "codecommit", { codeCommitPr: "pull-request-closed.json" })).toMatchObject({ state: "closed" });
  });

  it("builds the China CodeCommit console URL", async () => {
    const state = await runState("codecommit-pr-state.sh", "codecommit", {
      repoUrl: "https://git-codecommit.cn-north-1.amazonaws.com.cn/v1/repos/shop.git",
    });
    expect(state.url).toBe("https://cn-north-1.console.amazonaws.cn/codesuite/codecommit/repositories/shop/pull-requests/17");
  });

  it("fails instead of reporting no pull request when AWS returns an error", async () => {
    await expect(runState("codecommit-pr-state.sh", "codecommit", { fail: "AccessDeniedException" })).rejects.toThrow(/AccessDeniedException/);
  });

  it("fails when jq is missing instead of returning an empty state", async () => {
    await expect(runState("codecommit-pr-state.sh", "codecommit", { noJq: true })).rejects.toThrow(/jq/);
  });
});

it("retargets an open Bitbucket pull request to the requested target", async () => {
  const root: string = await tempDir();
  const bin: string = join(root, "bin");
  const home: string = join(root, "home");
  const calls: string = join(root, "calls");
  await mkdir(bin, { recursive: true });
  await mkdir(home, { recursive: true });
  await writeFile(join(home, ".gitconfig"), '[credential]\n\thelper = "!f() { echo username=ada; echo password=token; }; f"\n');
  await writeFile(join(bin, "curl"), `#!/bin/sh
printf '%s\\n' "$*" >> "${calls}"
printf '{"values":[{"id":17,"source":{"branch":{"name":"factory/17"}}}]}\n'
`, { mode: 0o755 });
  const body: string = await readFile(join(forgeNodes, "bitbucket-pr-retarget.sh"), "utf8");
  execFileSync("/bin/sh", ["-c", body, "bitbucket-pr-retarget.sh"], {
    cwd: root,
    env: {
      ...process.env,
      HOME: home,
      PATH: `${bin}:${process.env.PATH}`,
      PECORE_PROJECT_REPO_OWNER: "acme",
      PECORE_PROJECT_REPO_NAME: "shop",
      PECORE_JOB_BRANCH: "factory/17",
      PECORE_JOB_TARGET: "main",
    },
  });
  const log: string = await readFile(calls, "utf8");
  expect(log).toContain("-X PUT");
  expect(log).toContain('"destination":{"branch":{"name":"main"}}');
  expect(log).not.toContain("token");
});

it("recovers a Bitbucket delivery from the probe only when the pull request is ready and CI is green", async () => {
  const root: string = await tempDir();
  const bin: string = join(root, "bin");
  const home: string = join(root, "home");
  const remote: string = join(root, "remote.git");
  const work: string = join(root, "work");
  await mkdir(bin, { recursive: true });
  await mkdir(home, { recursive: true });
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  execFileSync("git", ["init", "-q", "-b", "main", work]);
  execFileSync("git", ["-C", work, "config", "user.name", "Test"]);
  execFileSync("git", ["-C", work, "config", "user.email", "test@example.com"]);
  await writeFile(join(work, "hello.txt"), "hello\n");
  execFileSync("git", ["-C", work, "add", "."]);
  execFileSync("git", ["-C", work, "commit", "-q", "-m", "initial"]);
  execFileSync("git", ["-C", work, "remote", "add", "origin", remote]);
  execFileSync("git", ["-C", work, "push", "-q", "origin", "main"]);
  execFileSync("git", ["-C", work, "checkout", "-q", "-b", "factory/17"]);
  await writeFile(join(work, "hello.txt"), "hello again\n");
  execFileSync("git", ["-C", work, "commit", "-q", "-am", "change"]);
  execFileSync("git", ["-C", work, "push", "-q", "origin", "factory/17"]);
  const head: string = execFileSync("git", ["-C", work, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  await writeFile(join(home, ".gitconfig"), '[credential]\n\thelper = "!f() { echo username=ada; echo password=token; }; f"\n');
  const curl = (statuses: string): string => `#!/bin/sh
case "$*" in
  *statuses*) printf '{"values":[%s]}\n' "${statuses}" ;;
  *pullrequests/17*) printf '{"id":17,"title":"Add hello","summary":{"raw":"Add hello.txt"},"draft":false,"state":"OPEN","links":{"html":{"href":"https://bitbucket.org/acme/shop/pull-requests/17"}},"source":{"branch":{"name":"factory/17"},"commit":{"hash":"${head}"}},"destination":{"branch":{"name":"main"}}}' ;;
  *) printf '{"values":[{"id":17,"state":"OPEN","source":{"branch":{"name":"factory/17"}}}]}' ;;
esac
`;
  await writeFile(join(bin, "curl"), curl(""), { mode: 0o755 });
  const body: string = await readFile(join(forgeNodes, "bitbucket-pr-probe.sh"), "utf8");
  const input: string = JSON.stringify({ pull_request: { title: "Add hello", body: "Add hello.txt" } });
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, PECORE_PROJECT_REPO_OWNER: "acme", PECORE_PROJECT_REPO_NAME: "shop", PECORE_JOB_BRANCH: "factory/17", PECORE_JOB_TARGET: "main" };
  const delivered: string = execFileSync("/bin/sh", ["-c", body, "bitbucket-pr-probe.sh"], { cwd: work, env, input, encoding: "utf8" });
  expect(JSON.parse(delivered.trim())).toEqual({ state: "delivered" });
  expect(JSON.parse(await readFile(join(work, ".pecore", "delivery-pull-request.json"), "utf8"))).toMatchObject({ title: "Add hello", url: "https://bitbucket.org/acme/shop/pull-requests/17" });

  await writeFile(join(bin, "curl"), `#!/bin/sh
case "$*" in
  *statuses*) printf '{"values":[{"name":"check","state":"FAILED"}]}\\n' ;;
  *pullrequests/17*) printf '{"id":17,"title":"Add hello","summary":{"raw":"Add hello.txt"},"draft":false,"state":"OPEN","links":{"html":{"href":"https://bitbucket.org/acme/shop/pull-requests/17"}},"source":{"branch":{"name":"factory/17"},"commit":{"hash":"${head}"}},"destination":{"branch":{"name":"main"}}}\\n' ;;
  *) printf '{"values":[{"id":17,"state":"OPEN","source":{"branch":{"name":"factory/17"}}}]}\\n' ;;
esac
`, { mode: 0o755 });
  const needed: string = execFileSync("/bin/sh", ["-c", body, "bitbucket-pr-probe.sh"], { cwd: work, env, input, encoding: "utf8" });
  expect(JSON.parse(needed.trim())).toEqual({ state: "needed" });
});

it("keeps the Bitbucket token only on curl's stdin, with no file left when a delivery is stopped", async () => {
  const root: string = await tempDir();
  const bin: string = join(root, "bin");
  const home: string = join(root, "home");
  const tmp: string = join(root, "tmp");
  const marker: string = join(root, "called");
  const argv: string = join(root, "argv");
  const stdin: string = join(root, "stdin");
  await mkdir(bin, { recursive: true });
  await mkdir(home, { recursive: true });
  await mkdir(tmp);
  await writeFile(join(home, ".gitconfig"), '[credential]\n\thelper = "!f() { echo username=ada; echo password=token; }; f"\n');
  await writeFile(join(bin, "curl"), `#!/bin/sh
printf '%s\\n' "$*" >> "${argv}"
cat > "${stdin}"
touch "${marker}"
while :; do sleep 1; done
`, { mode: 0o755 });
  const body: string = await readFile(join(forgeNodes, "bitbucket-pr-state.sh"), "utf8");
  const child = spawn("/bin/sh", ["-c", body, "bitbucket-pr-state.sh"], {
    cwd: root,
    detached: true,
    stdio: "ignore",
    env: {
      ...process.env,
      HOME: home,
      TMPDIR: tmp,
      PATH: `${bin}:${process.env.PATH}`,
      PECORE_PROJECT_REPO_OWNER: "acme",
      PECORE_PROJECT_REPO_NAME: "shop",
      PECORE_JOB_BRANCH: "factory/17",
      PECORE_JOB_TARGET: "main",
    },
  });
  await until(() => existsSync(marker));
  process.kill(-child.pid!, "SIGTERM");
  await new Promise((resolve) => child.once("exit", resolve));
  expect(await readdir(tmp)).toEqual([]);
  expect(await readFile(stdin, "utf8")).toContain('user = "ada:token"');
  expect(await readFile(argv, "utf8")).not.toContain("token");
});
