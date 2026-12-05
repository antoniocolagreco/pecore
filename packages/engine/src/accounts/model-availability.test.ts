import { describe, expect, it } from "vitest";
import { processSpawn, resolved } from "../../../agents/test/helpers";
import type { ModelOptions } from "@pecore/agents";
import { availableOptions } from "./model-availability";

const login = { account: "opencode", configDir: "/tmp/pecore-model-availability", defaultDir: true, home: "/tmp" };
const options: ModelOptions = {
  models: ["opencode/one", "openrouter/two"],
  efforts: ["low"],
  defaultModel: "opencode/one",
};

function connector(providers: string, code: number = 0) {
  const command: string[] = code === 0
    ? ["/bin/sh", "-c", `printf '%s' '${providers}'`]
    : ["/bin/sh", "-c", `exit ${code}`];
  return resolved({
    name: "opencode",
    loginCheck: { kind: "models", source: "command", command: ["/bin/sh", "-c", "printf 'opencode/one\\nopenrouter/two\\n'"], pattern: "^\\S+$" },
    providers: { command, path: null, defaultPath: null, pattern: null },
  });
}

describe("availableOptions", () => {
  it("clamps the default model to the provider-filtered list", async () => {
    const providers = JSON.stringify([{ id: "openrouter", name: "OpenRouter API", connections: [{ type: "key" }] }]);
    expect(await availableOptions({ connector: connector(providers), login, spawn: processSpawn(), options })).toEqual({
      models: ["openrouter/two"],
      efforts: ["low"],
      defaultModel: "openrouter/two",
    });
  });

  it("keeps a verified empty provider list as a verified empty model list", async () => {
    expect(await availableOptions({ connector: connector("[]"), login, spawn: processSpawn(), options })).toEqual({
      models: [],
      efforts: ["low"],
      defaultModel: null,
    });
  });

  it("leaves a connector without provider filtering unchanged", async () => {
    const connector = resolved({ name: "pi", loginCheck: { kind: "models", source: "session", command: null, pattern: null } });
    expect(await availableOptions({ connector, login, spawn: processSpawn(), options })).toBe(options);
  });

  it("returns null when the provider read fails or is unreadable", async () => {
    expect(await availableOptions({ connector: connector("", 1), login, spawn: processSpawn(), options })).toBeNull();
    expect(await availableOptions({ connector: connector("[not json"), login, spawn: processSpawn(), options })).toBeNull();
  });
});
