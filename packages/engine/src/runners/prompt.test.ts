import { describe, expect, it } from "vitest";
import { buildPrompt, developmentNote } from "./agent";
import type { AgentInput } from "./agent";
import type { AgentNode } from "@pecore/schemas";

const node = { outcomes: ["done"], outputs: [] } as unknown as AgentNode;

describe("agent node prompt", () => {
  it("tells the agent the app is in development only when the app runs from source", () => {
    const dev: string = buildPrompt("Write the code.", node, [], [], [], true);
    expect(dev).toContain(`## Development\n\n${developmentNote}`);
    expect(dev.indexOf("Write the code.")).toBeLessThan(dev.indexOf(developmentNote));
    expect(buildPrompt("Write the code.", node, [], [], [], false)).not.toContain(developmentNote);
    expect(buildPrompt("Write the code.", node, [], [])).not.toContain(developmentNote);
  });

  it("caps a huge input so the harness receives a workable prompt", () => {
    const content: string = "x".repeat(250_000);
    const inputs: AgentInput[] = [{ type: "diff", content, from: null }];
    const prompt: string = buildPrompt("Write the code.", node, inputs, []);
    expect(prompt).toContain("### the job's current changes against its base");
    expect(prompt).toContain("[Truncated after 200000 of 250000 characters. Read the workdir files for the rest.]");
    expect(prompt.length).toBeLessThan(202_000);
  });
});
