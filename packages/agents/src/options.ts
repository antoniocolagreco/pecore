import { modelVariant } from "./connectors";
import { listLoginModels, modelsFromSession, probeSession } from "./login";
import type { Login, ResolvedConnector, Spawn } from "./types";

export type ModelOptions = { models: string[]; efforts: string[]; defaultModel: string | null; names?: Record<string, string> };
export type ProviderMatch = { models: string[]; complete: boolean };

function providerName(provider: string): string {
  return provider.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function modelProvider(model: string): string {
  return (model.split("/")[0] ?? "").toLowerCase();
}

export function matchProviderModels(models: string[], providers: string[], ids?: string[]): ProviderMatch {
  if (ids !== undefined) {
    const stable: Set<string> = new Set(ids.map((id) => id.trim().toLowerCase()).filter(Boolean));
    return { models: models.filter((model) => stable.has(modelProvider(model))), complete: true };
  }
  const names: string[] = [...new Set(providers.map(providerName).filter(Boolean))];
  if (!names.length) return { models: [], complete: true };
  const listed: Set<string> = new Set(names);
  const matched: string[] = models.filter((model) => listed.has(modelProvider(model)));
  return { models: matched, complete: matched.length > 0 || models.length === 0 };
}

export function offeredModels(models: string[], providers: string[], ids?: string[]): string[] {
  return matchProviderModels(models, providers, ids).models;
}

export async function listOptions(p: { connector: ResolvedConnector; login: Login; spawn: Spawn; model?: string; models?: string[]; allowUnknownIdentity?: boolean; normalizeModelVariants?: boolean }): Promise<ModelOptions | null> {
  const check = p.connector.loginCheck;
  const command: boolean = check.kind === "models" && check.source === "command";
  let probe: Awaited<ReturnType<typeof probeSession>> | null;
  try {
    probe = await probeSession(p);
  } catch {
    if (!command) return null;
    probe = null;
  }
  if (probe && !command && probe.state.state !== "logged_in" && !(p.allowUnknownIdentity && probe.state.state === "unknown")) return null;
  const state = probe?.state;
  const options = probe?.options ?? [];
  const sessionModels = probe?.models ?? [];
  const defaultModel = probe?.defaultModel ?? null;
  const modelAvailable: boolean = probe?.modelAvailable ?? false;
  const values = (category: string): string[] => options.filter((o) => o.category === category).flatMap((o) => (o.options ?? []).map((v) => v.value));
  const names: Record<string, string> = {};
  for (const option of options.filter((o) => o.category === "model")) {
    for (const value of option.options ?? []) {
      if (typeof value.name === "string" && value.name && value.name !== value.value) names[value.value] = value.name;
    }
  }
  const named: { names?: Record<string, string> } = Object.keys(names).length ? { names } : {};
  let models: string[];
  if (command) {
    if (p.models !== undefined) {
      models = p.models;
    } else {
      const listed: string[] | null = await listLoginModels(p).catch(() => null);
      if (listed === null) return null;
      models = listed;
    }
  } else if (check.kind === "models") {
    if (!probe?.complete || !probe.modelsKnown) return null;
    models = modelsFromSession(probe);
  } else {
    models = values("model");
  }
  if (check.kind === "models" && check.source === "session" && !state) return null;
  const efforts: string[] = values("thought_level");
  const defaultId: string | null = defaultModel && (!models.length || models.includes(defaultModel)) ? defaultModel : models[0] ?? sessionModels[0] ?? null;
  const offered: string[] = command || check.kind === "models" ? models : models.length || p.connector.reader !== "codex" ? models : sessionModels;
  if (p.connector.reader !== "codex" || !p.normalizeModelVariants) {
    return p.model !== undefined && !modelAvailable ? null : { models: offered, efforts, defaultModel: defaultId, ...named };
  }
  const defaultModelId: string | null = defaultId === null ? null : (modelVariant(defaultId)?.model ?? defaultId);
  if (!efforts.length) {
    for (const id of sessionModels) {
      const option: ReturnType<typeof modelVariant> = modelVariant(id);
      if (option && option.model === (p.model ?? defaultModelId)) efforts.push(option.effort);
    }
  }
  if (p.model !== undefined && !modelAvailable && !efforts.length) return null;
  return { models: [...new Set(offered.map((id) => modelVariant(id)?.model ?? id))], efforts, defaultModel: defaultModelId, ...named };
}
