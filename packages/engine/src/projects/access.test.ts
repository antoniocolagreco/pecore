import { execFile } from "node:child_process";
import { chmod, mkdir, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { tempDir } from "../../test/tmp";
import { appUser } from "../runners/process";
import { projectAccessScript } from "./access";

const execFileP = promisify(execFile);

describe("project access", () => {
  it("keeps repositories/repository/repo.git owned by the app user with writable Git folders only", () => {
    const script = projectAccessScript("/home/ann/pecore/projects/demo", "ann", ["repository"]);
    expect(script).toContain("chown -hRP -- 'ann' '/home/ann/pecore/projects/demo/repositories/repository/repo.git/objects'");
    expect(script).toContain("chmod -R g-w -- '/home/ann/pecore/projects/demo/repositories/repository/repo.git/objects'");
    expect(script).toContain("chmod 00755 -- '/home/ann/pecore/projects/demo/repositories/repository/repo.git'");
    expect(script).toContain("chmod 00700 -- '/home/ann/pecore/projects/demo/work'");
  });

  it("refuses root and names that need quoting", () => {
    expect(() => projectAccessScript("/home/ann/p", "root", ["repository"])).toThrow();
    expect(() => projectAccessScript("/home/ann/p", "ann; rm -rf /", ["repository"])).toThrow();
  });

  it("applies the script and refuses a symlinked project", async () => {
    const root: string = await tempDir();
    const project: string = join(root, "project");
    await mkdir(join(project, "work"), { recursive: true });
    for (const name of ["objects", "refs", "logs", "worktrees", "hooks", "info"]) await mkdir(join(project, "repositories/repository/repo.git", name), { recursive: true });
    for (const name of ["config", "HEAD", "packed-refs"]) await writeFile(join(project, "repositories/repository/repo.git", name), "");
    await execFileP("sh", ["-c", projectAccessScript(project, appUser, ["repository"])]);
    expect((await stat(join(project, "work"))).mode & 0o777).toBe(0o700);
    await chmod(project, 0o755);
    const link: string = join(root, "link");
    await symlink(project, link);
    await expect(execFileP("sh", ["-c", projectAccessScript(link, appUser, ["repository"])])).rejects.toThrow();
  });
});
