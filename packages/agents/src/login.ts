import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Connector } from "@pecore/schemas";
import { requestTimeoutMs, RpcError } from "./acp/client";
import { connectorProcess, fill, forPlatform } from "./connectors";
import { closeClient, openConnection, runBefore } from "./session";
import { withLoginStart } from "./start-lock";
import type { Login, ResolvedConnector, Spawn } from "./types";

export function loginConfigFiles({ connector: c, login }: { connector: Connector; login: Login }): { path: string; content: string }[] {
  return login.defaultDir ? [] : c.configDirFiles.map((f) => ({ path: join(login.configDir, f.path), content: f.content }));
}

export function prepareLogin({ connector: c, login, provider }: { connector: ResolvedConnector; login: Login; provider?: string }) {
  const loginCommand = forPlatform(c.loginCommand, c.platform);
  if (!loginCommand) throw new Error(`connector ${c.name} has no login command for ${c.platform}`);
  if (c.loginProviders && !provider) throw new Error(`choose a ${c.title} provider to log in`);
  const { env } = connectorProcess(c, login);
  const extra: Record<string, string> = provider ? { home: login.home, provider } : { home: login.home };
  return {
    files: loginConfigFiles({ connector: c, login }),
    before: login.defaultDir ? [] : (forPlatform(c.beforeLogin, c.platform) ?? []).map((cmd) => cmd.map((a) => fill(a, c, extra))),
    command: { argv: loginCommand.map((a) => fill(a, c, extra)), env: provider ? { ...env, PECORE_LOGIN_PROVIDER: provider } : env },
    urlPattern: c.loginUrlPattern ?? "https://\\S+",
    readsCode: c.loginReadsCode,
  };
}

export function prepareLoginProviders({ connector: c, login }: { connector: ResolvedConnector; login: Login }) {
  const command = forPlatform(c.loginProviders?.command, c.platform);
  if (!c.loginProviders || !command) return null;
  const { env } = connectorProcess(c, login);
  return { command: { argv: command.map((a) => fill(a, c, { home: login.home })), env }, pattern: c.loginProviders.pattern };
}

export function parseLoginProviders(output: string, pattern: string): string[] {
  const list: string | undefined = new RegExp(pattern).exec(output)?.[1];
  return list ? [...new Set(list.split(",").map((provider) => provider.trim()).filter(Boolean))] : [];
}

function parseProviderNames(output: string, pattern: string | null = null): string[] {
  const regex: RegExp | null = pattern === null ? null : new RegExp(pattern);
  const names: string[] = output.split(/\r?\n/).flatMap((line) => {
    const name: string | undefined = regex ? regex.exec(line)?.[1]?.trim() : line.trim() || undefined;
    return name ? [name] : [];
  });
  return [...new Set(names)];
}

function providerCommand({ connector: c, login }: { connector: ResolvedConnector; login: Login }): { argv: string[]; env: Record<string, string> } | null {
  const providers = c.providers;
  if (!providers) return null;
  const command = forPlatform(providers.command, c.platform);
  if (!command) return null;
  const file: string | null = providers.path === null ? null : join(login.defaultDir ? login.home : login.configDir, login.defaultDir ? providers.defaultPath! : providers.path);
  const { env } = connectorProcess(c, login);
  return { argv: command.map((arg) => fill(arg, c, { home: login.home, ...(file === null ? {} : { path: file }) })), env };
}

export type ProvidersResult = { providers: string[]; ids?: string[] } | null;

function parseProviderResults(output: string, pattern: string | null): { providers: string[]; ids?: string[] } | null {
  const trimmed: string = output.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    let value: unknown;
    try {
      value = JSON.parse(trimmed);
    } catch {
      return null;
    }
    const entries: unknown = Array.isArray(value)
      ? value
      : typeof value === "object" && value !== null && Array.isArray((value as { providers?: unknown }).providers)
        ? (value as { providers: unknown[] }).providers
        : null;
    if (!Array.isArray(entries)) return null;
    const providers: string[] = [];
    const ids: string[] = [];
    let valid: number = 0;
    let complete: boolean = true;
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") {
        complete = false;
        continue;
      }
      const record = entry as { id?: unknown; name?: unknown; connections?: unknown };
      const stable: string | undefined = typeof record.id === "string" && record.id.trim() ? record.id.trim() : undefined;
      const label: string | undefined = typeof record.name === "string" && record.name.trim() ? record.name.trim() : stable;
      if (!stable && !label) {
        complete = false;
        continue;
      }
      valid++;
      if (Array.isArray(record.connections) && record.connections.length === 0) continue;
      if (stable) ids.push(stable);
      else complete = false;
      if (label) providers.push(label);
    }
    if (!valid && entries.length) return null;
    const uniqueProviders: string[] = [...new Set(providers)];
    const uniqueIds: string[] = [...new Set(ids)];
    if (!complete && !uniqueProviders.length) return null;
    return { providers: uniqueProviders, ...(complete ? { ids: uniqueIds } : {}) };
  }
  return { providers: parseProviderNames(output, pattern) };
}

export async function connectedProvidersResult(p: LoginProbeParams): Promise<ProvidersResult> {
  try {
    const plan = providerCommand(p);
    if (!plan) return null;
    const proc = await p.spawn({ argv: plan.argv, env: plan.env, cwd: p.login.home });
    let stdout = "";
    proc.stdout.on("data", (chunk: Buffer | string) => (stdout += chunk));
    proc.stderr.on("data", () => undefined);
    proc.stdin.on("error", () => undefined);
    proc.stdin.end();
    const timeout: AbortController = new AbortController();
    try {
      const exit = await Promise.race([proc.exited, delay(requestTimeoutMs, null, { signal: timeout.signal })]);
      if (exit === null) await proc.stop();
      if (exit?.code !== 0) return null;
      return parseProviderResults(stdout, p.connector.providers?.pattern ?? null);
    } finally {
      timeout.abort();
    }
  } catch {
    return null;
  }
}

export async function connectedProviders(p: LoginProbeParams): Promise<string[]> {
  return (await connectedProvidersResult(p))?.providers ?? [];
}

export type LoginState = { state: "logged_in"; email: string; plan?: string; models?: string[]; providers?: string[] } | { state: "logged_out"; providers?: string[] } | { state: "unknown"; failure?: "error" | "unknown"; providers?: string[] };

type ConfigOption = { id: string; category?: string; currentValue?: unknown; options?: { value: string; name?: string }[] };
type SessionOptions = { sessionId?: string; configOptions?: ConfigOption[]; models?: { availableModels?: unknown; currentModelId?: unknown } };
type LoginProbeParams = { connector: ResolvedConnector; login: Login; spawn: Spawn };
export type SessionProbe = { state: LoginState; options: ConfigOption[]; models: string[]; defaultModel: string | null; modelAvailable: boolean; complete: boolean; modelsKnown: boolean; failed: boolean };

export function probeSession(p: LoginProbeParams & { model?: string }): Promise<SessionProbe> {
  return withLoginStart(p.login, () => probeSessionUnlocked(p));
}

async function probeSessionUnlocked(p: LoginProbeParams & { model?: string }): Promise<SessionProbe> {
  const cwd = join(p.login.configDir, "probe");
  const conn = await openConnection({ connector: p.connector, login: p.login, spawn: p.spawn, cwd });
  try {
    const meta = p.connector.sessionMeta ?? undefined;
    let missingAuth = false;
    let failed = false;
    const s: SessionOptions | undefined = await conn.client
      .request<SessionOptions>("session/new", { cwd, mcpServers: [], ...(meta ? { _meta: meta } : {}) })
      .catch((error: unknown) => {
        missingAuth = error instanceof RpcError && error.error.code === -32000 && error.error.message.startsWith("Authentication required");
        failed = !missingAuth;
        return undefined;
      });
    const a = conn.account();
    const state: LoginState = a ?? (missingAuth ? { state: "logged_out" } : { state: "unknown", ...(failed ? { failure: "error" as const } : {}) });
    const availableModels: unknown = s?.models?.availableModels;
    const models: string[] = p.connector.reader === "codex" && Array.isArray(availableModels)
      ? availableModels.flatMap((model: { modelId?: unknown } | null) => typeof model?.modelId === "string" && model.modelId ? [model.modelId] : [])
      : [];
    const initial: ConfigOption[] = s?.configOptions ?? [];
    const model: ConfigOption | undefined = initial.find((option) => option.category === "model");
    const modelsKnown: boolean = s !== undefined && (initial.some((option) => option.category === "model") || (p.connector.reader === "codex" && Array.isArray(availableModels)));
    const current: unknown = model?.currentValue ?? s?.models?.currentModelId;
    const defaultModel: string | null = typeof current === "string" && current ? current : null;
    let options: ConfigOption[] = initial;
    let modelAvailable: boolean = s !== undefined;
    if (p.model !== undefined && p.model !== defaultModel) {
      options = [];
      modelAvailable = false;
      if (s?.sessionId && model) {
        const configured: SessionOptions | undefined = await conn.client.request<SessionOptions>("session/set_config_option", {
          sessionId: s.sessionId, configId: model.id, value: p.model,
        }).catch(() => undefined);
        if (configured?.configOptions?.some((option) => option.id === model.id && option.currentValue === p.model)) {
          options = configured.configOptions;
          modelAvailable = true;
        }
      }
    }
    return { state, options, models, defaultModel, modelAvailable, complete: s !== undefined, modelsKnown, failed };
  } finally {
    await closeClient(conn.client);
  }
}

function checkStatus(p: LoginProbeParams, command: string[], field: string): Promise<LoginState> {
  return withLoginStart(p.login, () => checkStatusUnlocked(p, command, field));
}

async function checkStatusUnlocked(p: LoginProbeParams, command: string[], field: string): Promise<LoginState> {
  if (!p.login.defaultDir) await runBefore(p.spawn, forPlatform(p.connector.beforeStart, p.connector.platform), p.connector, p.login);
  const { env } = connectorProcess(p.connector, p.login);
  const proc = await p.spawn({ argv: command.map((arg) => fill(arg, p.connector, { home: p.login.home })), env, cwd: join(p.login.configDir, "probe") });
  let stdout = "";
  proc.stdout.on("data", (chunk: Buffer | string) => (stdout += chunk));
  proc.stderr.on("data", () => undefined);
  proc.stdin.on("error", () => undefined);
  proc.stdin.end();
  const timeout: AbortController = new AbortController();
  try {
    const exit = await Promise.race([proc.exited, delay(requestTimeoutMs, null, { signal: timeout.signal })]);
    if (exit === null) await proc.stop();
    let value: unknown;
    try {
      value = JSON.parse(stdout);
    } catch {
      return { state: "unknown", failure: "error" };
    }
    if (!value || typeof value !== "object") return { state: "unknown", failure: "error" };
    const record = value as Record<string, unknown>;
    if (typeof record[field] !== "boolean") return { state: "unknown" };
    if (!record[field]) return { state: "logged_out" };
    const email: string = typeof record.email === "string" ? record.email : "";
    const plan: string | undefined = typeof record.subscriptionType === "string" && record.subscriptionType ? record.subscriptionType : undefined;
    return { state: "logged_in", email, ...(plan ? { plan } : {}) };
  } finally {
    timeout.abort();
  }
}

function checkLoggedOut(p: LoginProbeParams, command: string[], loggedOutText: string): Promise<LoginState> {
  return withLoginStart(p.login, () => checkLoggedOutUnlocked(p, command, loggedOutText));
}

async function checkLoggedOutUnlocked(p: LoginProbeParams, command: string[], loggedOutText: string): Promise<LoginState> {
  const { env } = connectorProcess(p.connector, p.login);
  const proc = await p.spawn({ argv: command.map((arg) => fill(arg, p.connector, { home: p.login.home })), env, cwd: join(p.login.configDir, "probe") });
  let stdout = "";
  let stderr = "";
  proc.stdout.on("data", (chunk: Buffer | string) => (stdout += chunk));
  proc.stderr.on("data", (chunk: Buffer | string) => (stderr += chunk));
  proc.stdin.on("error", () => undefined);
  proc.stdin.end();
  const timeout: AbortController = new AbortController();
  try {
    const exit = await Promise.race([proc.exited, delay(requestTimeoutMs, null, { signal: timeout.signal })]);
    if (exit === null) await proc.stop();
    if (exit?.code === 1 && [stdout, stderr].some((output) => output.trim() === loggedOutText)) return { state: "logged_out" };
    return { state: "unknown" };
  } finally {
    timeout.abort();
  }
}

export function modelsFromSession(probe: SessionProbe): string[] {
  const configured: string[] = probe.options.filter((option) => option.category === "model").flatMap((option) => (option.options ?? []).map((value) => value.value));
  const listed: string[] = configured.length ? configured : probe.models;
  return probe.defaultModel && !listed.includes(probe.defaultModel) ? [probe.defaultModel, ...listed] : listed;
}

export function listLoginModels(p: LoginProbeParams): Promise<string[] | null> {
  return withLoginStart(p.login, () => listLoginModelsUnlocked(p));
}

async function listLoginModelsUnlocked(p: LoginProbeParams): Promise<string[] | null> {
  const check = p.connector.loginCheck;
  if (check.kind !== "models" || check.source !== "command" || !check.command || !check.pattern) return null;
  const command = forPlatform(check.command, p.connector.platform);
  if (!command) return null;
  const { env } = connectorProcess(p.connector, p.login);
  const proc = await p.spawn({
    argv: command.map((arg) => fill(arg, p.connector, { home: p.login.home })),
    env,
    cwd: p.login.home,
  });
  let stdout = "";
  proc.stdout.on("data", (chunk: Buffer | string) => (stdout += chunk));
  proc.stderr.on("data", () => undefined);
  proc.stdin.on("error", () => undefined);
  proc.stdin.end();
  const timeout: AbortController = new AbortController();
  try {
    const exit = await Promise.race([proc.exited, delay(requestTimeoutMs, null, { signal: timeout.signal })]);
    if (exit === null) await proc.stop();
    if (exit?.code !== 0) return null;
    const pattern: RegExp = new RegExp(check.pattern);
    return [...new Set(stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && pattern.test(line)))];
  } finally {
    timeout.abort();
  }
}

async function checkModels(p: LoginProbeParams): Promise<LoginState> {
  const check = p.connector.loginCheck;
  if (check.kind !== "models") return { state: "unknown" };
  if (check.source === "command") {
    const models: string[] | null = await listLoginModels(p).catch(() => null);
    return models === null ? { state: "unknown", failure: "error" } : { state: "logged_in", email: "", models };
  }
  const probe: SessionProbe | null = await probeSession(p).catch(() => null);
  if (probe?.state.state === "logged_out") return probe.state;
  if (!probe) return { state: "unknown", failure: "error" };
  if (!probe.complete || !probe.modelsKnown) return { state: "unknown", failure: probe.failed ? "error" : "unknown" };
  const models: string[] = modelsFromSession(probe);
  return probe.state.state === "logged_in" ? { ...probe.state, models } : { state: "logged_in", email: "", models };
}

export async function checkLogin(p: LoginProbeParams): Promise<LoginState> {
  if (p.connector.loginCheck.kind === "models") return checkModels(p);
  const { identityCommand, identityLoggedOutText, identityField } = p.connector;
  if (identityCommand && identityField) {
    const status: LoginState = await checkStatus(p, identityCommand, identityField).catch((): LoginState => ({ state: "unknown", failure: "error" }));
    if (status.state !== "unknown") return status;
  }
  if (!identityCommand || !identityLoggedOutText) return (await probeSession(p)).state;
  const state: LoginState = await probeSession(p).then((probe) => probe.state, () => ({ state: "unknown", failure: "error" }));
  if (state.state !== "unknown") return state;
  return checkLoggedOut(p, identityCommand, identityLoggedOutText).catch(() => ({ state: "unknown", failure: "error" }));
}
