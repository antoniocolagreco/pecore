import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { checkLogin, connectedProviders, connectedProvidersResult, listOptions } from "./index";
import { probeSession } from "./login";
import type { Spawn } from "./types";
import { login, processSpawn, resolved } from "../test/helpers";

const harness = String.raw`#!/usr/bin/env node
const readline = require("node:readline");
const args = process.argv.slice(2);
if (args[0] === "models") {
  process.stdout.write((process.env.FAKE_COMMAND_MODELS ?? "") + "\n");
  process.exit(Number(process.env.FAKE_COMMAND_MODELS_EXIT ?? 0));
}
if (args[0] === "auth" && args[1] === "status") {
  process.stdout.write((process.env.FAKE_STATUS ?? "") + "\n");
  process.exit(Number(process.env.FAKE_STATUS_EXIT ?? 0));
}
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  if (message.method === "initialize") {
    if (process.env.FAKE_ACCOUNT) send({ method: "auth/status_update", params: { state: "authenticated", accounts: [{ email: process.env.FAKE_ACCOUNT, active: true }] } });
    send({ id: message.id, result: { protocolVersion: 1, agentCapabilities: {} } });
  } else if (message.method === "session/new") {
    if (process.env.FAKE_AUTH_MISSING) {
      send({ id: message.id, error: { code: -32000, message: "Authentication required" } });
      return;
    }
    if (process.env.FAKE_SESSION_ERROR) {
      send({ id: message.id, error: { code: -32602, message: "Invalid params" } });
      return;
    }
    const models = (process.env.FAKE_MODELS ?? "").split(",").filter(Boolean);
    const names = JSON.parse(process.env.FAKE_MODEL_NAMES ?? "{}");
    const configOptions = [{ id: "model", category: "model", currentValue: models[0], options: models.map((value) => ({ value, name: names[value] ?? value })) }];
    send({ id: message.id, result: { sessionId: "s1", ...(process.env.FAKE_NO_MODEL_OPTIONS ? {} : { configOptions }) } });
  } else {
    send({ id: message.id, error: { code: -32601, message: "not supported" } });
  }
});
`;

function setup() {
  const root = mkdtempSync(join(tmpdir(), "pecore-login-"));
  const configDir = join(root, "config");
  mkdirSync(join(configDir, "probe"), { recursive: true });
  const script = join(root, "harness.js");
  writeFileSync(script, harness);
  return { ...login, configDir, home: root, command: ["{harnessPath}", script] };
}

describe("connector login checks", () => {
  it("identity: reads the account the harness reports for the session", async () => {
    const probe = setup();
    const connector = resolved({ command: probe.command, loginCheck: { kind: "identity" } });
    const spawn = processSpawn({ FAKE_ACCOUNT: "ada@example.test" });
    expect(await checkLogin({ connector, login: probe, spawn })).toEqual({ state: "logged_in", email: "ada@example.test" });
  });

  it("identity: reads a JSON status command before starting a session", async () => {
    const probe = setup();
    const connector = resolved({
      command: probe.command,
      loginCheck: { kind: "identity" },
      identityCommand: [...probe.command, "auth", "status", "--json"],
      identityField: "loggedIn",
    });
    const spawn = processSpawn({
      FAKE_ACCOUNT: "session@example.test",
      FAKE_STATUS: JSON.stringify({ loggedIn: true, email: "ada@example.test", subscriptionType: "pro" }),
    });
    expect(await checkLogin({ connector, login: probe, spawn })).toEqual({ state: "logged_in", email: "ada@example.test", plan: "pro" });
  });

  it("identity: reads a logged-out JSON status command", async () => {
    const probe = setup();
    const connector = resolved({
      command: probe.command,
      loginCheck: { kind: "identity" },
      identityCommand: [...probe.command, "auth", "status", "--json"],
      identityField: "loggedIn",
    });
    const spawn = processSpawn({
      FAKE_ACCOUNT: "session@example.test",
      FAKE_STATUS: JSON.stringify({ loggedIn: false, email: "ada@example.test" }),
      FAKE_STATUS_EXIT: "1",
    });
    expect(await checkLogin({ connector, login: probe, spawn })).toEqual({ state: "logged_out" });
  });

  it("identity: runs the connector's before-start commands before reading the status", async () => {
    const probe = setup();
    const marker: string = join(probe.home, "before-start");
    const connector = resolved({
      command: probe.command,
      loginCheck: { kind: "identity" },
      identityCommand: [...probe.command, "auth", "status", "--json"],
      identityField: "loggedIn",
      beforeStart: [["/bin/sh", "-c", "printf before > before-start"]],
    });
    const spawn = processSpawn({ FAKE_STATUS: JSON.stringify({ loggedIn: true, email: "ada@example.test" }) });
    expect(await checkLogin({ connector, login: { ...probe, defaultDir: false }, spawn })).toEqual({ state: "logged_in", email: "ada@example.test" });
    expect(existsSync(marker)).toBe(true);
  });

  it("identity: an empty model option is a verified empty list, while a session without model options is unavailable", async () => {
    const probe = setup();
    const connector = resolved({ command: probe.command, loginCheck: { kind: "identity" } });
    expect(await listOptions({
      connector,
      login: probe,
      spawn: processSpawn({ FAKE_ACCOUNT: "ada@example.test", FAKE_MODELS: "" }),
      allowUnknownIdentity: true,
    })).toEqual({ models: [], efforts: [], defaultModel: null });
    expect(await listOptions({
      connector,
      login: probe,
      spawn: processSpawn({ FAKE_ACCOUNT: "ada@example.test", FAKE_NO_MODEL_OPTIONS: "1" }),
      allowUnknownIdentity: true,
    })).toBeNull();
  });

  it("identity: a failed session is unknown with an error", async () => {
    const probe = setup();
    const connector = resolved({ command: probe.command, loginCheck: { kind: "identity" } });
    expect(await checkLogin({
      connector,
      login: probe,
      spawn: processSpawn({ FAKE_SESSION_ERROR: "1" }),
    })).toEqual({ state: "unknown", failure: "error" });
  });

  it("starts one probe at a time for a login", async () => {
    const probe = setup();
    const connector = resolved({ command: probe.command, loginCheck: { kind: "identity" } });
    const base: Spawn = processSpawn({ FAKE_ACCOUNT: "ada@example.test", FAKE_MODELS: "fake/one" });
    let active: number = 0;
    let most: number = 0;
    const spawn: Spawn = async (p) => {
      active++;
      most = Math.max(most, active);
      const proc = await base(p);
      void proc.exited.then(() => { active--; });
      return proc;
    };
    await Promise.all([
      probeSession({ connector, login: probe, spawn }),
      probeSession({ connector, login: probe, spawn }),
    ]);
    expect(most).toBe(1);
  });

  it("lets a probe exit before stopping it", async () => {
    const probe = setup();
    const marker: string = join(probe.home, "exited");
    const script: string = join(probe.home, "slow-harness.js");
    writeFileSync(script, String.raw`#!/usr/bin/env node
const fs = require("node:fs");
const readline = require("node:readline");
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
const input = readline.createInterface({ input: process.stdin });
input.on("line", (line) => {
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  if (message.method === "initialize") send({ id: message.id, result: { protocolVersion: 1, agentCapabilities: {} } });
  else send({ id: message.id, result: { sessionId: "s1", configOptions: [] } });
});
input.on("close", () => setTimeout(() => { fs.writeFileSync(${JSON.stringify(marker)}, ""); process.exit(0); }, 1000));
`);
    const connector = resolved({ name: "claude-code", command: [process.execPath, script], loginCheck: { kind: "identity" } });
    expect(await probeSession({ connector, login: probe, spawn: processSpawn() })).toMatchObject({ state: { state: "unknown" } });
    expect(existsSync(marker)).toBe(true);
  }, 10_000);

  it("models from a command: a non-empty model list means logged in and supplies the choices", async () => {
    const probe = setup();
    const connector = resolved({
      command: probe.command,
      loginCheck: { kind: "models", source: "command", command: [...probe.command, "models"], pattern: "^[A-Za-z0-9._-]+/\\S+$" },
    });
    const spawn = processSpawn({
      FAKE_COMMAND_MODELS: "Loading models\nfake/one\nfake/two\nnot-a-model",
      FAKE_MODELS: "fake/one,fake/two",
    });
    expect(await checkLogin({ connector, login: probe, spawn })).toEqual({ state: "logged_in", email: "", models: ["fake/one", "fake/two"] });
    expect(await listOptions({ connector, login: probe, spawn, allowUnknownIdentity: true })).toEqual({
      models: ["fake/one", "fake/two"],
      efforts: [],
      defaultModel: "fake/one",
    });
  });

  it("models from a command: reuses a supplied list without running the command again", async () => {
    const probe = setup();
    const connector = resolved({
      command: probe.command,
      loginCheck: { kind: "models", source: "command", command: [...probe.command, "models"], pattern: "^[A-Za-z0-9._-]+/\\S+$" },
    });
    expect(await listOptions({ connector, login: probe, spawn: processSpawn(), models: ["fake/one", "fake/two"], allowUnknownIdentity: true })).toEqual({
      models: ["fake/one", "fake/two"],
      efforts: [],
      defaultModel: "fake/one",
    });
  });

  it("models from a command: reads the command even when the ACP session reports no login", async () => {
    const probe = setup();
    const connector = resolved({
      command: probe.command,
      loginCheck: { kind: "models", source: "command", command: [...probe.command, "models"], pattern: "^[A-Za-z0-9._-]+/\\S+$" },
    });
    const spawn = processSpawn({ FAKE_COMMAND_MODELS: "fake/one\nfake/two", FAKE_AUTH_MISSING: "1" });
    expect(await checkLogin({ connector, login: probe, spawn })).toEqual({ state: "logged_in", email: "", models: ["fake/one", "fake/two"] });
    expect(await listOptions({ connector, login: probe, spawn, allowUnknownIdentity: true })).toEqual({
      models: ["fake/one", "fake/two"],
      efforts: [],
      defaultModel: "fake/one",
    });
  });

  it("models from a command: a successful empty model list is verified", async () => {
    const probe = setup();
    const connector = resolved({
      command: probe.command,
      loginCheck: { kind: "models", source: "command", command: [...probe.command, "models"], pattern: "^[A-Za-z0-9._-]+/\\S+$" },
    });
    const spawn = processSpawn({ FAKE_COMMAND_MODELS: "Loading models\nnot-a-model" });
    expect(await checkLogin({ connector, login: probe, spawn })).toEqual({ state: "logged_in", email: "", models: [] });
  });

  it("models from a command: a failed model read is unknown with an error", async () => {
    const probe = setup();
    const connector = resolved({
      command: probe.command,
      loginCheck: { kind: "models", source: "command", command: [...probe.command, "models"], pattern: "^[A-Za-z0-9._-]+/\\S+$" },
    });
    const spawn = processSpawn({ FAKE_COMMAND_MODELS: "Loading models", FAKE_COMMAND_MODELS_EXIT: "1" });
    expect(await checkLogin({ connector, login: probe, spawn })).toEqual({ state: "unknown", failure: "error" });
  });

  it("models from a command: a successful empty list is verified, while a failed read is unavailable", async () => {
    const probe = setup();
    const connector = resolved({
      command: probe.command,
      loginCheck: { kind: "models", source: "command", command: [...probe.command, "models"], pattern: "^[A-Za-z0-9._-]+/\\S+$" },
    });
    expect(await listOptions({
      connector,
      login: probe,
      spawn: processSpawn({ FAKE_COMMAND_MODELS: "Loading models\nnot-a-model" }),
      allowUnknownIdentity: true,
    })).toEqual({ models: [], efforts: [], defaultModel: null });
    expect(await listOptions({
      connector,
      login: probe,
      spawn: processSpawn({ FAKE_COMMAND_MODELS: "", FAKE_COMMAND_MODELS_EXIT: "1" }),
      allowUnknownIdentity: true,
    })).toBeNull();
  });

  it("models from the session: a non-empty model list means logged in", async () => {
    const probe = setup();
    const connector = resolved({ command: probe.command, loginCheck: { kind: "models", source: "session", command: null, pattern: null } });
    const spawn = processSpawn({ FAKE_MODELS: "fake/one,fake/two" });
    expect(await checkLogin({ connector, login: probe, spawn })).toEqual({ state: "logged_in", email: "", models: ["fake/one", "fake/two"] });
  });

  it("models from the session: reads the names the harness gives for model aliases", async () => {
    const probe = setup();
    const connector = resolved({ command: probe.command, loginCheck: { kind: "models", source: "session", command: null, pattern: null } });
    const spawn = processSpawn({
      FAKE_MODELS: "opus,sonnet,claude-opus-4-8",
      FAKE_MODEL_NAMES: JSON.stringify({ opus: "Opus 5.5", sonnet: "Sonnet 5.5", "claude-opus-4-8": "Opus 4.8" }),
    });
    expect(await listOptions({ connector, login: probe, spawn, allowUnknownIdentity: true })).toEqual({
      models: ["opus", "sonnet", "claude-opus-4-8"],
      efforts: [],
      defaultModel: "opus",
      names: { opus: "Opus 5.5", sonnet: "Sonnet 5.5", "claude-opus-4-8": "Opus 4.8" },
    });
  });

  it("models from the session: a successful empty model list is verified", async () => {
    const probe = setup();
    const connector = resolved({ command: probe.command, loginCheck: { kind: "models", source: "session", command: null, pattern: null } });
    const spawn = processSpawn({ FAKE_MODELS: "" });
    expect(await checkLogin({ connector, login: probe, spawn })).toEqual({ state: "logged_in", email: "", models: [] });
  });
});

describe("connected providers", () => {
  function outputSpawn(output: string, code: number | null = 0) {
    const calls: { argv: string[]; env: Record<string, string>; cwd: string }[] = [];
    const spawn: Spawn = async (p) => {
      calls.push(p);
      const stdin = new PassThrough();
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      let finish!: (v: { code: number | null; signal: string | null }) => void;
      const exited = new Promise<{ code: number | null; signal: string | null }>((r) => (finish = r));
      setImmediate(() => {
        stdout.end(output);
        stderr.end();
        finish({ code, signal: null });
      });
      return { stdin, stdout, stderr, pgid: 1, exited, stop: async () => finish({ code, signal: null }) };
    };
    return { spawn, calls };
  }

  const opencodeProviders = {
    command: ["{harnessPath}", "auth", "list", "--standalone"],
    path: null,
    defaultPath: null,
    pattern: "^(.+?)\\s{2,}\\S.*(?:stored|environment)\\s*$",
  };

  it("reads opencode's provider names through the connector command and environment", async () => {
    const probe = setup();
    const connector = resolved({ name: "opencode", env: { OPENCODE_DISABLE_CLAUDE_CODE: "1" }, providers: opencodeProviders });
    const output = [
      "OpenCode Go  OpenCode Go                 stored",
      "OpenRouter   API key                      stored",
      "GitHub Copilot  work                     environment",
      "OpenRouter   other                      stored",
      "Anthropic    a-very-long-credential-label-xstored",
    ].join("\n");
    const { spawn, calls } = outputSpawn(output);
    expect(await connectedProviders({ connector, login: probe, spawn })).toEqual(["OpenCode Go", "OpenRouter", "GitHub Copilot", "Anthropic"]);
    expect(calls).toEqual([{
      argv: [process.execPath, "auth", "list", "--standalone"],
      env: { OPENCODE_DISABLE_CLAUDE_CODE: "1" },
      cwd: probe.home,
    }]);
  });

  it("returns no opencode providers for an empty list or other output", async () => {
    const probe = setup();
    const connector = resolved({ name: "opencode", providers: opencodeProviders });
    for (const output of ["No authenticated integrations\n", "", "● old-format api_key\n"]) {
      expect(await connectedProviders({ connector, login: probe, spawn: outputSpawn(output).spawn })).toEqual([]);
    }
  });

  it("keeps a successful empty provider list apart from a failed read", async () => {
    const probe = setup();
    const connector = resolved({ name: "opencode", providers: opencodeProviders });
    expect(await connectedProvidersResult({ connector, login: probe, spawn: outputSpawn("No authenticated integrations\n").spawn })).toEqual({ providers: [] });
    expect(await connectedProvidersResult({ connector, login: probe, spawn: outputSpawn("[]").spawn })).toEqual({ providers: [], ids: [] });
    expect(await connectedProvidersResult({ connector, login: probe, spawn: outputSpawn("", 1).spawn })).toBeNull();
  });

  it("reads stable provider IDs and display names from opencode's JSON list", async () => {
    const probe = setup();
    const connector = resolved({ name: "opencode", providers: opencodeProviders });
    const output = JSON.stringify([
      { id: "opencode-go", name: "OpenCode Go", connections: [{ type: "credential" }] },
      { id: "openrouter", name: "OpenRouter", connections: [{ type: "credential" }] },
      { id: "opencode-go", name: "OpenCode Go", connections: [{ type: "env" }] },
    ]);
    expect(await connectedProvidersResult({ connector, login: probe, spawn: outputSpawn(output).spawn })).toEqual({
      providers: ["OpenCode Go", "OpenRouter"],
      ids: ["opencode-go", "openrouter"],
    });
  });

  it("accepts a JSON wrapper and skips providers with no connections", async () => {
    const probe = setup();
    const connector = resolved({ name: "opencode", providers: opencodeProviders });
    const wrapped = JSON.stringify({ providers: [{ id: "openrouter", name: "OpenRouter", connections: [{ type: "key" }] }] });
    expect(await connectedProvidersResult({ connector, login: probe, spawn: outputSpawn(wrapped).spawn })).toEqual({
      providers: ["OpenRouter"],
      ids: ["openrouter"],
    });
    const disconnected = JSON.stringify([
      { id: "opencode-go", name: "OpenCode Go", connections: [] },
      { id: "openrouter", name: "OpenRouter", connections: [{ type: "key" }] },
    ]);
    expect(await connectedProvidersResult({ connector, login: probe, spawn: outputSpawn(disconnected).spawn })).toEqual({
      providers: ["OpenRouter"],
      ids: ["openrouter"],
    });
  });

  it("keeps display names but omits IDs when a JSON entry has no stable ID", async () => {
    const probe = setup();
    const connector = resolved({ name: "opencode", providers: opencodeProviders });
    const output = JSON.stringify([
      { id: "opencode-go", name: "OpenCode Go", connections: [{ type: "credential" }] },
      { name: "Unknown provider", connections: [{ type: "credential" }] },
    ]);
    expect(await connectedProvidersResult({ connector, login: probe, spawn: outputSpawn(output).spawn })).toEqual({
      providers: ["OpenCode Go", "Unknown provider"],
    });
  });

  it("treats an unreadable JSON provider list as unknown rather than empty", async () => {
    const probe = setup();
    const connector = resolved({ name: "opencode", providers: opencodeProviders });
    for (const output of ["[not json", "{}", "[{}]", '[{"id":""}]']) {
      expect(await connectedProvidersResult({ connector, login: probe, spawn: outputSpawn(output).spawn })).toBeNull();
    }
  });

  it("runs a keys-only extractor for pi's auth file and never receives its values", async () => {
    const root = mkdtempSync(join(tmpdir(), "pecore-pi-auth-"));
    const home = join(root, "home");
    mkdirSync(join(home, ".pi", "agent"), { recursive: true });
    const secret = "sk-live-very-secret-value";
    const file = join(home, ".pi", "agent", "auth.json");
    writeFileSync(file, JSON.stringify({ openrouter: { type: "api_key", key: secret }, anthropic: { type: "oauth", access: secret } }));
    const connector = resolved({
      name: "pi",
      providers: { command: ["jq", "-r", "keys[]", "{path}"], path: "auth.json", defaultPath: ".pi/agent/auth.json", pattern: null },
    });
    const calls: { argv: string[]; env: Record<string, string>; cwd: string }[] = [];
    const spawn: Spawn = async (p) => {
      calls.push(p);
      return processSpawn()(p);
    };
    const providers: string[] = await connectedProviders({ connector, login: { ...login, home }, spawn });
    expect(providers).toEqual(["anthropic", "openrouter"]);
    expect(calls).toEqual([{ argv: ["jq", "-r", "keys[]", file], env: {}, cwd: home }]);
    expect(JSON.stringify({ providers, calls })).not.toContain(secret);
  });

  it("reads pi's auth file for a managed login from the account config directory", async () => {
    const configDir = mkdtempSync(join(tmpdir(), "pecore-pi-config-"));
    const secret = "sk-live-very-secret-value";
    writeFileSync(join(configDir, "auth.json"), JSON.stringify({ "openai-codex": { type: "oauth", access: secret } }));
    const connector = resolved({
      name: "pi",
      providers: { command: ["jq", "-r", "keys[]", "{path}"], path: "auth.json", defaultPath: ".pi/agent/auth.json", pattern: null },
    });
    const calls: string[][] = [];
    const spawn: Spawn = async (p) => {
      calls.push(p.argv);
      return processSpawn()(p);
    };
    expect(await connectedProviders({ connector, login: { ...login, configDir, defaultDir: false }, spawn })).toEqual(["openai-codex"]);
    expect(calls).toEqual([["jq", "-r", "keys[]", join(configDir, "auth.json")]]);
  });

  it("returns no pi providers when the file is missing, invalid or empty", async () => {
    const home = mkdtempSync(join(tmpdir(), "pecore-pi-auth-"));
    const connector = resolved({
      name: "pi",
      providers: { command: ["jq", "-r", "keys[]", "{path}"], path: "auth.json", defaultPath: ".pi/agent/auth.json", pattern: null },
    });
    const probe = { ...setup(), home };
    const providers = async (): Promise<string[]> => connectedProviders({ connector, login: probe, spawn: processSpawn() });
    expect(await providers()).toEqual([]);
    mkdirSync(join(home, ".pi", "agent"), { recursive: true });
    writeFileSync(join(home, ".pi", "agent", "auth.json"), "not json");
    expect(await providers()).toEqual([]);
    writeFileSync(join(home, ".pi", "agent", "auth.json"), "{}");
    expect(await providers()).toEqual([]);
  });

  it("returns no providers when the command fails or cannot start", async () => {
    const probe = setup();
    const connector = resolved({ name: "opencode", providers: opencodeProviders });
    expect(await connectedProviders({ connector, login: probe, spawn: outputSpawn("", 1).spawn })).toEqual([]);
    const failing: Spawn = async () => {
      throw new Error("could not read the login's environment");
    };
    expect(await connectedProviders({ connector, login: probe, spawn: failing })).toEqual([]);
  });

  it("returns no providers for a connector that lists none", async () => {
    const probe = setup();
    expect(await connectedProviders({ connector: resolved(), login: probe, spawn: outputSpawn("ignored").spawn })).toEqual([]);
  });
});
