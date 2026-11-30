import { commandFilesAccessNote, Node } from "@pecore/schemas";
import type { ForgeAccount } from "@pecore/schemas";
import { expect, it, vi } from "vitest";
import { apiProject } from "../../test/api-project";
import { callNodeTool } from "./node-tools";

it("rejects a chat node whose periodic check is still pending", async () => {
  const { engine, close } = await apiProject();
  try {
    const account: ForgeAccount = {
      id: "git-account", kind: "forge", forge: "git", host: "git.example.com", tool: "git", user: "",
      author: { name: "Test", email: "test@example.com" },
    };
    engine.project("demo").ctx.forgeAccount = (id: string) => id === account.id ? account : undefined;
    engine.catalog.saveNode(Node.parse({
      name: "wait-for-tests", description: "Wait for the tests to finish", kind: "command", account: account.id,
      readOnly: true, script: "exit 75", filesAccess: "none", timeoutSec: 30,
      wait: { intervalSec: 30, timeoutSec: 300 },
      outcomes: ["success", "failure"], failOutcomes: ["failure"],
      outcomeRules: [{ exitCode: 75, outcome: "pending" }, { exitCode: "other", outcome: "failure" }],
    }));
    await expect(callNodeTool(engine, "demo", "wait-for-tests", {}))
      .rejects.toThrow("wait-for-tests is still pending. Run it again when the check finishes, or use it in a job.");
  } finally {
    await close();
  }
}, 15000);

it("refuses an account node that reads files in protected mode", async () => {
  const { engine, close } = await apiProject();
  try {
    const account: ForgeAccount = {
      id: "git-account", kind: "forge", forge: "git", host: "git.example.com", tool: "git", user: "",
      author: { name: "Test", email: "test@example.com" },
    };
    const { ctx } = engine.project("demo");
    ctx.forgeAccount = (id: string) => id === account.id ? account : undefined;
    engine.catalog.saveNode(Node.parse({
      name: "read-files", description: "Read the job files with an account", kind: "command", account: account.id,
      filesAccess: "read", script: "true", timeoutSec: 30,
      outcomes: ["success"], outcomeRules: [{ exitCode: 0, outcome: "success" }],
    }));
    const entry = engine.catalog.chatNode("read-files")!;
    expect(engine.catalog.approveChatNode("read-files", entry.hash)).toBe(true);
    const global = engine.global();
    vi.spyOn(engine, "global").mockReturnValue({ ...global, settings: { ...global.settings, protectedMode: true } });
    await expect(callNodeTool(engine, "demo", "read-files", {})).rejects.toThrow(commandFilesAccessNote);
  } finally {
    await close();
  }
});
