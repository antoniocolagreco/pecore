import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tempDir } from "../../test/tmp";
import { checkHome } from "./home-check";

describe.skipIf(process.platform === "darwin")("home check", () => {
  it("accepts a private home and private credential files", async () => {
    const home: string = await tempDir();
    await chmod(home, 0o700);
    await writeFile(join(home, ".claude.json"), "{}", { mode: 0o600 });
    await mkdir(join(home, ".config", "gh"), { recursive: true, mode: 0o700 });
    await writeFile(join(home, ".config", "gh", "hosts.yml"), "github.com:\n", { mode: 0o600 });
    await mkdir(join(home, ".config", "glab-cli"), { recursive: true, mode: 0o700 });
    await writeFile(join(home, ".config", "glab-cli", "config.yml"), "hosts:\n", { mode: 0o600 });
    expect(await checkHome(home)).toEqual([]);
  });

  it("reports a home and credential files that other users can read", async () => {
    const home: string = await tempDir();
    await chmod(home, 0o755);
    const claude: string = join(home, ".claude.json");
    const aws: string = join(home, ".aws");
    await writeFile(claude, "{}", { mode: 0o644 });
    await chmod(claude, 0o644);
    await mkdir(aws, { mode: 0o755 });
    await chmod(aws, 0o755);
    const findings = await checkHome(home);
    expect(findings).toHaveLength(3);
    expect(findings).toEqual(expect.arrayContaining([
      { path: home, mode: 0o755, fix: ["chmod", "go-r", "--", home] },
      { path: claude, mode: 0o644, fix: ["chmod", "go-r", "--", claude] },
      { path: aws, mode: 0o755, fix: ["chmod", "go-rwx", "--", aws] },
    ]));
  });
});
