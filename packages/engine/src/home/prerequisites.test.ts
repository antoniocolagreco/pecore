import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { checkCompose, checkPrerequisites } from "./prerequisites";

function has(argv: string[]): boolean {
  try {
    execFileSync(argv[0]!, argv.slice(1), { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe("prerequisites (decision 12)", () => {
  it("checks only git when no feature needs more", async () => {
    const found = await checkPrerequisites();
    expect(found.map((p) => p.tool)).toEqual(["git"]);
    expect(found[0]).toMatchObject({ ok: true, problem: null });
    expect(found[0]!.version).toMatch(/^\d+\.\d+/);
  });

  it("adds the forge tool of each account", async () => {
    const found = await checkPrerequisites({
      accounts: [{ id: "work", kind: "forge", forge: "gitlab", tool: "glab", host: "gitlab.example.com", user: "ann", author: { name: "Ann", email: "ann@example.com" } }],
    });
    expect(found.map((p) => p.tool).sort()).toEqual(["git", "glab", "jq"]);
  });

  it("adds curl and jq for a Bitbucket account", async () => {
    const found = await checkPrerequisites({
      accounts: [{ id: "bb", kind: "forge", forge: "bitbucket", tool: "git", host: "bitbucket.org", user: "ann", author: { name: "Ann", email: "ann@example.com" } }],
    });
    expect(found.map((p) => p.tool).sort()).toEqual(["curl", "git", "jq"]);
  });

  it("adds jq for CodeCommit accounts", async () => {
    const found = await checkPrerequisites({
      accounts: [{ id: "aws", kind: "forge", forge: "codecommit", tool: "aws", host: "git-codecommit.eu-west-1.amazonaws.com", user: "ann", awsProfile: "work", author: { name: "Ann", email: "ann@example.com" } }],
    });
    expect(found.map((p) => p.tool).sort()).toEqual(["aws", "git", "jq"]);
  });

  it("skips the tools of disabled accounts", async () => {
    const found = await checkPrerequisites({
      accounts: [{ id: "work", kind: "forge", forge: "gitlab", tool: "glab", host: "gitlab.example.com", user: "ann", author: { name: "Ann", email: "ann@example.com" }, enabled: false }],
    });
    expect(found.map((p) => p.tool)).toEqual(["git"]);
  });

  it("reports Compose without a runtime as a problem", async () => {
    expect(await checkCompose(null)).toMatchObject({ tool: "compose", ok: false, problem: "Set servicesRuntime before using Compose" });
  });

  it.skipIf(!has(["docker", "compose", "version"]))("accepts Compose v2 or later", async () => {
    expect(await checkCompose("docker")).toMatchObject({ tool: "compose", ok: true, problem: null });
  });
});
