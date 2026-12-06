import { cp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ForgeAccount } from "@pecore/schemas";
import { describe, expect, it } from "vitest";
import { shippedTemplates, tempDir } from "../../test/tmp";
import { runDeliveryStep } from "./delivery";

const account: ForgeAccount = {
  id: "gh", kind: "forge", forge: "github", host: "github.com", tool: "gh",
  user: "tester", author: { name: "Test", email: "test@example.com" },
};

const context = {
  job: { id: "job", title: "Add hello", request: "x", branch: "factory/job", base: "base", oldBase: "base", target: "main", commit: "0".repeat(40) },
  ticketId: null,
  project: { repoDir: "/repo.git", repoUrl: null, baseBranch: "main" },
};

async function templatesWith(script: string, timeoutSec: number): Promise<string> {
  const dir: string = await tempDir();
  await cp(shippedTemplates, dir, { recursive: true });
  await writeFile(join(dir, "forges", "nodes", "github-pr.json"), JSON.stringify({
    name: "github-pr",
    description: "a hanging delivery",
    kind: "command",
    account: "project.account",
    inputs: ["pull_request"],
    outcomes: ["success", "needs_rework"],
    outputs: { success: "pull_request", needs_rework: "feedback" },
    failOutcomes: [],
    filesAccess: "write",
    script,
    outcomeRules: [{ exitCode: 0, outcome: "success" }, { exitCode: "other", outcome: "needs_rework" }],
    outputRules: { success: { file: ".pecore/delivery-pull-request.json" }, needs_rework: { file: ".pecore/delivery-feedback.txt" } },
    timeoutSec,
  }));
  return dir;
}

describe("delivery timeout", () => {
  it("returns needs_rework with timeout feedback when the command hangs", async () => {
    const templates: string = await templatesWith("sleep 5\n", 10);
    const workdir: string = await tempDir();
    const outcome = await runDeliveryStep({
      templates,
      account,
      updateBranches: "rebase",
      workdir,
      context,
      params: {},
      inputs: [{ type: "pull_request", content: JSON.stringify({ title: "Add hello", body: "Body" }) }],
      extraEnv: {},
      deadline: Date.now() + 300,
    });
    expect(outcome).toMatchObject({ kind: "needs_rework", feedback: expect.stringMatching(/timeout/i) });
  }, 30_000);
});
