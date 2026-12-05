import { connectedProvidersResult, matchProviderModels } from "@pecore/agents";
import type { Login, ModelOptions, ProvidersResult, ResolvedConnector, Spawn } from "@pecore/agents";

export function filtersProviders(connector: ResolvedConnector): boolean {
  return connector.loginCheck.kind === "models" && connector.loginCheck.source === "command" && connector.providers !== null;
}

export async function availableOptions(p: {
  connector: ResolvedConnector;
  login: Login;
  spawn: Spawn;
  options: ModelOptions;
}): Promise<ModelOptions | null> {
  if (!p.options.models.length || !filtersProviders(p.connector)) return p.options;
  const providers: ProvidersResult = await connectedProvidersResult({ connector: p.connector, login: p.login, spawn: p.spawn });
  if (providers === null) return null;
  const match = matchProviderModels(p.options.models, providers.providers, providers.ids);
  if (!match.complete) return null;
  const defaultModel: string | null = p.options.defaultModel && match.models.includes(p.options.defaultModel)
    ? p.options.defaultModel
    : match.models[0] ?? null;
  return { ...p.options, models: match.models, defaultModel };
}
