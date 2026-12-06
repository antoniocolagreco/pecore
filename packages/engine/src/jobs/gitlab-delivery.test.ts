import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { tempDir } from "../../test/tmp";
import { shippedTemplates } from "../../test/tmp";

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
  const body: string = await readFile(join(shippedTemplates, "forges", "nodes", "gitlab-mr-state.sh"), "utf8");
  const result = await new Promise<{ code: number | null; stdout: string }>((resolve) => {
    import("node:child_process").then(({ execFile }) => {
      execFile("/bin/sh", ["-c", body, "gitlab-mr-state"], { env: process.env }, (error, stdout) => resolve({ code: error ? 1 : 0, stdout }));
    });
  });
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    url: "https://gitlab.example.com/team/app/-/merge_requests/3",
    state: "open",
    draft: true,
    mergeable: "conflicting",
    review: "changes_requested",
    base: "main",
  });
});
