import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { codeCommitProfile } from "@pecore/schemas";
import type { Account, ForgeAccount } from "@pecore/schemas";
import { gitIdentityEnv } from "../workdir/git-as";
import { baseEnv, run } from "./process";

const execFileP = promisify(execFile);

export class ToolAuthError extends Error {
  constructor(readonly account: string, detail: string) {
    super(`login of ${account} is not usable: ${detail}`);
  }
}

export function sessionEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of ["DBUS_SESSION_BUS_ADDRESS", "DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME", "SSH_AUTH_SOCK"]) {
    const value: string | undefined = process.env[key];
    if (value) env[key] = value;
  }
  return env;
}

function curlConfigValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

async function bitbucketIdentityOk(host: string): Promise<boolean> {
  const credential = await gitCredential(host);
  if (!credential) return false;
  const status = async (config: string): Promise<number | null> => {
    const result = await run({
      argv: ["curl", "-sS", "-o", "/dev/null", "-w", "%{http_code}", "--config", "-", "https://api.bitbucket.org/2.0/user"],
      env: { ...baseEnv(), ...sessionEnv() },
      cwd: baseEnv().HOME!,
      input: config,
      timeoutMs: 20_000,
    });
    if (result.code !== 0) return null;
    const code: number = Number(result.stdout.trim());
    return Number.isInteger(code) ? code : null;
  };
  const basic: number | null = await status(`user = "${curlConfigValue(credential.username)}:${curlConfigValue(credential.password)}"\n`);
  if (basic === null || basic === 403 || basic >= 500 || (basic >= 200 && basic < 300)) return true;
  if (basic !== 401) return false;
  const bearer: number | null = await status(`header = "Authorization: Bearer ${curlConfigValue(credential.password)}"\n`);
  return bearer === null || bearer === 403 || bearer >= 500 || (bearer >= 200 && bearer < 300);
}

export async function gitCredential(host: string): Promise<{ username: string; password: string } | null> {
  try {
    const result = await run({
      argv: ["git", "credential", "fill"],
      env: { ...baseEnv(), ...sessionEnv(), GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "/bin/false" },
      cwd: baseEnv().HOME!,
      input: `protocol=https\nhost=${host}\n\n`,
      timeoutMs: 15_000,
    });
    if (result.code !== 0) return null;
    const username: string = /^username=(.*)$/m.exec(result.stdout)?.[1] ?? "";
    const password: string = /^password=(.*)$/m.exec(result.stdout)?.[1] ?? "";
    return username && password ? { username, password } : null;
  } catch {
    return null;
  }
}

async function token(a: ForgeAccount): Promise<string> {
  if (!a.user) return "";
  if (a.tool === "gh") return (await execFileP("gh", ["auth", "token", "--user", a.user, "--hostname", a.host], { timeout: 20_000 })).stdout.trim();
  if (a.tool === "glab") return (await execFileP("glab", ["config", "get", "token", "--host", a.host], { timeout: 20_000 })).stdout.trim();
  return "";
}

async function codeCommitIdentityOk(a: ForgeAccount): Promise<boolean> {
  try {
    const result = await execFileP("aws", ["sts", "get-caller-identity", "--profile", codeCommitProfile(a), "--output", "json"], { timeout: 20_000 });
    return result.stdout.includes("Account");
  } catch (error) {
    const text: string = [(error as { stderr?: unknown }).stderr, (error as Error).message]
      .filter((part): part is string => typeof part === "string").join(" ");
    return /could not connect|connection|name resolution|network|proxy|endpoint|timed out/i.test(text);
  }
}

export async function identityOk(a: ForgeAccount): Promise<boolean> {
  try {
    if (a.tool === "gh" || a.tool === "glab") return (await token(a)) !== "";
    if (a.tool === "aws") return await codeCommitIdentityOk(a);
    if (a.forge === "bitbucket") return await bitbucketIdentityOk(a.host);
    return true;
  } catch {
    return false;
  }
}

export async function forgeEnv(a: Account): Promise<Record<string, string>> {
  if (a.kind !== "forge") return {};
  const defaults: Record<string, string> = a.author.name && a.author.email ? {} : await gitIdentityEnv();
  const name: string = a.author.name || defaults.GIT_AUTHOR_NAME!;
  const email: string = a.author.email || defaults.GIT_AUTHOR_EMAIL!;
  const env: Record<string, string> = { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email };
  Object.assign(env, sessionEnv());
  try {
    if (a.tool === "gh") {
      env.GH_TOKEN = await token(a);
      env.GH_ENTERPRISE_TOKEN = env.GH_TOKEN;
      env.GH_HOST = a.host;
    }
    if (a.tool === "glab") Object.assign(env, { GITLAB_TOKEN: await token(a), GITLAB_HOST: a.host });
    if (a.tool === "aws") env.AWS_PROFILE = codeCommitProfile(a);
  } catch (e) {
    throw new ToolAuthError(a.id, (e as Error).message);
  }
  if ((a.tool === "gh" || a.tool === "glab") && !(env.GH_TOKEN || env.GITLAB_TOKEN)) throw new ToolAuthError(a.id, "empty token");
  return env;
}

export function credentialHelper(helper: string): string[] {
  return credentialSettings(helper).flatMap(([key, value]) => ["-c", `${key}=${value}`]);
}

export function credentialSettings(helper: string): [string, string][] {
  const settings: [string, string][] = [["credential.helper", ""], ["credential.helper", helper]];
  if (helper === "!aws codecommit credential-helper $@") settings.push(["credential.useHttpPath", "true"]);
  return settings;
}
