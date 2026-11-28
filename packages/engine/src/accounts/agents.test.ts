import { afterEach, expect, it } from "vitest";
import { spawnFor } from "./agents";
import { appUser } from "../runners/process";

const saved = process.env.XDG_CONFIG_HOME;

afterEach(() => {
  if (saved === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = saved;
});

it("passes the app user's XDG config home to login commands", async () => {
  process.env.XDG_CONFIG_HOME = "/tmp/pecore-xdg-home";
  const proc = await spawnFor(appUser)({ argv: ["/bin/sh", "-c", 'printf %s "$XDG_CONFIG_HOME"'], env: {}, cwd: "/" });
  let stdout = "";
  proc.stdout.on("data", (chunk: Buffer | string) => (stdout += chunk));
  proc.stdin.end();
  await proc.exited;
  expect(stdout).toBe("/tmp/pecore-xdg-home");
});
