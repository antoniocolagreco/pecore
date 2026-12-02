import { modelVariant } from "./connectors";
import { listLoginModels, modelsFromSession, probeSession } from "./login";
import type { Login, ResolvedConnector, Spawn } from "./types";

type Options = { models: string[]; efforts: string[]; defaultModel: string | null; names?: Record<string, string> };

function providerName(provider: string): string {
  return provider.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function offeredModels(models: string[], providers: string[]): string[] {
  const names: string[] = providers.map(providerName).filter(Boolean);
  if (!names.length) return [];
  return models.filter((model) => {
    const prefix: string = (model.split("/")[0] ?? "").toLowerCase();
    return names.includes(prefix);
  });
}

export async function listOptions(p: { connector: ResolvedConnector; login: Login; spawn: Spawn; probeSpawn?: Spawn; model?: string; models?: string[]; allowUnknownIdentity?: boolean; normalizeModelVariants?: boolean }): Promise<Options | null> {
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
  const models: string[] = command
    ? p.models ?? await listLoginModels(p).then((listed) => listed ?? []).catch(() => [])
    : check.kind === "models" ? probe ? modelsFromSession(probe) : [] : values("model");
  if (command && models.length === 0) return null;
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
