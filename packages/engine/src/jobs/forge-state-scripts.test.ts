import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PullRequestState } from "@pecore/schemas";
import { shippedTemplates, tempDir } from "../../test/tmp";

const fixtures = fileURLToPath(new URL("../../test/fixtures/", import.meta.url));
const forgeNodes = join(shippedTemplates, "forges", "nodes");

async function runState(script: string, forge: "bitbucket" | "codecommit"): Promise<PullRequestState> {
  const root: string = await tempDir();
  const bin: string = join(root, "bin");
  const home: string = join(root, "home");
  await mkdir(bin, { recursive: true });
  await mkdir(home, { recursive: true });
  if (forge === "bitbucket") {
    await writeFile(join(home, ".gitconfig"), '[credential]\n\thelper = "!f() { echo username=ada; echo password=token; }; f"\n');
    await writeFile(join(bin, "curl"), `#!/bin/sh
case "$*" in
  *mergeability/checks*) cat "${join(fixtures, "bitbucket", "mergeability-checks.json")}" ;;
  *comments*) cat "${join(fixtures, "bitbucket", "comments.json")}" ;;
  *pullrequests*) cat "${join(fixtures, "bitbucket", "pull-requests.json")}" ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
  } else {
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
case "$command" in
  list-pull-requests) if [ "$status" = "OPEN" ]; then printf '["17"]\\n'; else printf '[]\\n'; fi ;;
  get-pull-request) cat "${join(fixtures, "codecommit", "pull-request.json")}" ;;
  get-merge-conflicts) printf '{"mergeable":false}\\n' ;;
  get-comments-for-pull-request) cat "${join(fixtures, "codecommit", "comments.json")}" ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
  }
  const body: string = await readFile(join(forgeNodes, script), "utf8");
  const result: string = execFileSync("/bin/sh", ["-c", body, script], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      HOME: home,
      PATH: `${bin}:${process.env.PATH}`,
      PECORE_PROJECT_REPO_OWNER: "acme",
      PECORE_PROJECT_REPO_NAME: "shop",
      PECORE_PROJECT_REPO_URL: forge === "bitbucket" ? "https://bitbucket.org/acme/shop.git" : "https://git-codecommit.eu-south-1.amazonaws.com/v1/repos/shop.git",
      PECORE_JOB_BRANCH: "factory/17",
      PECORE_JOB_TARGET: "main",
      AWS_PROFILE: "work",
    },
  });
  return PullRequestState.parse(JSON.parse(result.trim().split("\n").at(-1)!));
}

describe("forge pull request state from recorded responses", () => {
  it("reads Bitbucket draft, conflict, change request and comments", async () => {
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

  it("reads CodeCommit merged or closed state and comments, and reports the states it does not expose as unknown", async () => {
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
});
