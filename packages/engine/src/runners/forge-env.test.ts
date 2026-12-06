import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { ForgeAccount } from "@pecore/schemas";
import { tempDir } from "../../test/tmp";
import { gitCredential, identityOk } from "./forge-env";

afterEach(() => vi.unstubAllEnvs());

async function credentialHome(helper: string): Promise<string> {
  const home: string = await tempDir();
  await writeFile(join(home, ".gitconfig"), `[credential]\n\thelper = "${helper}"\n`);
  return home;
}

it("passes the desktop session environment to a credential helper", async () => {
  const home: string = await credentialHome('!f() { test -n "$DBUS_SESSION_BUS_ADDRESS" || exit 1; echo username=ada; echo password=token; }; f');
  vi.stubEnv("HOME", home);
  vi.stubEnv("DBUS_SESSION_BUS_ADDRESS", "unix:path=/run/user/1000/bus");
  expect(await gitCredential("bitbucket.org")).toEqual({ username: "ada", password: "token" });


});

it("marks a Bitbucket account logged out when the API rejects its token", async () => {
  const root: string = await tempDir();
  const home: string = join(root, "home");
  const bin: string = join(root, "bin");
  await mkdir(home);
  await mkdir(bin);
  await writeFile(join(home, ".gitconfig"), '[credential]\n\thelper = "!f() { echo username=ada; echo password=token; }; f"\n');
  await writeFile(join(bin, "curl"), "#!/bin/sh\nprintf '401\\n'\n", { mode: 0o755 });
  vi.stubEnv("HOME", home);
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
  const account: ForgeAccount = { id: "git-bitbucket-org", kind: "forge", forge: "bitbucket", host: "bitbucket.org", tool: "git", user: "ada", author: { name: "", email: "" } };
  expect(await identityOk(account)).toBe(false);
});
