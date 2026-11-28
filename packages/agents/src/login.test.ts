import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkLogin, listOptions } from "./index";
import { login, processSpawn, resolved } from "../test/helpers";

const harness = String.raw`#!/usr/bin/env node
const readline = require("node:readline");
const args = process.argv.slice(2);
if (args[0] === "models") {
  process.stdout.write((process.env.FAKE_COMMAND_MODELS ?? "") + "\n");
  process.exit(0);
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
    const models = (process.env.FAKE_MODELS ?? "").split(",").filter(Boolean);
    const names = JSON.parse(process.env.FAKE_MODEL_NAMES ?? "{}");
    send({ id: message.id, result: { sessionId: "s1", configOptions: [{ id: "model", category: "model", currentValue: models[0], options: models.map((value) => ({ value, name: names[value] ?? value })) }] } });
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

  it("models from a command: an empty model list is unknown", async () => {
    const probe = setup();
    const connector = resolved({
      command: probe.command,
      loginCheck: { kind: "models", source: "command", command: [...probe.command, "models"], pattern: "^[A-Za-z0-9._-]+/\\S+$" },
    });
    const spawn = processSpawn({ FAKE_COMMAND_MODELS: "Loading models\nnot-a-model" });
    expect(await checkLogin({ connector, login: probe, spawn })).toEqual({ state: "unknown" });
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

  it("models from the session: an empty model list is unknown", async () => {
    const probe = setup();
    const connector = resolved({ command: probe.command, loginCheck: { kind: "models", source: "session", command: null, pattern: null } });
    expect(await checkLogin({ connector, login: probe, spawn: processSpawn() })).toEqual({ state: "unknown" });
  });
});
