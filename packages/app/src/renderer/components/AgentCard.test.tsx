import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { AgentCard } from "./AgentCard";

afterEach(cleanup);

it("shows the model logo in the picture, then harness, provider, readable model, effort and the context sizes", () => {
  render(<AgentCard
    agent={{ id: "reviewer", kind: "agent", name: "Reviewer", color: "#DC2626", model: { account: "pi", model: "opencode-go/deepseek-v4.1-flash", effort: "high" }, compaction: { auto: 131_072, max: 262_144 } }}
    account={{ id: "pi", kind: "model", provider: "pi", connector: "pi", login: "subscription", email: null, maxParallel: 2 }} />);
  expect(document.querySelectorAll('[data-ai-logo="deepseek"]')).toHaveLength(1);
  expect(document.querySelectorAll('[data-ai-logo="pi"]')).toHaveLength(1);
  expect(document.querySelectorAll('[data-ai-logo="opencode"]')).toHaveLength(1);
  const values: string[] = [...document.querySelectorAll("dt")].map((term) => `${term.textContent}: ${term.nextElementSibling?.textContent}`);
  expect(values).toEqual(["Harness: Pi", "Provider: OpenCode Go", "Model: DeepSeek v4.1 Flash", "Effort: High", "Idle compaction: 128K tokens", "Maximum context: 256K tokens"]);
});

it("shows the harness name for a model alias and falls back when none is known", () => {
  const account = { id: "claude-code", kind: "model" as const, provider: "anthropic", connector: "claude-code", login: "subscription" as const, email: null, maxParallel: 2 };
  render(<AgentCard agent={{ id: "a", kind: "agent", name: "A", color: "#DC2626", model: { account: "claude-code", model: "opus", effort: null }, compaction: { auto: 131_072, max: 262_144 } }} account={account} names={{ opus: "Opus 5.5" }} />);
  expect(screen.getByText("Opus 5.5")).toBeTruthy();
  cleanup();
  render(<AgentCard agent={{ id: "b", kind: "agent", name: "B", color: "#DC2626", model: { account: "claude-code", model: "sonnet", effort: null }, compaction: { auto: 131_072, max: 262_144 } }} account={account} />);
  expect(screen.getByText("Sonnet (latest)")).toBeTruthy();
});

it("uses the account's provider when the model has no provider path, shows the default effort, and says when no model is set", () => {
  const account = { id: "codex", kind: "model" as const, provider: "openai", connector: "codex", login: "subscription" as const, email: null, maxParallel: 2 };
  render(<AgentCard agent={{ id: "a", kind: "agent", name: "A", color: "#DC2626", model: { account: "codex", model: "gpt-6.2-sol", effort: null }, compaction: { auto: 131_072, max: 262_144 } }} account={account} />);
  expect(screen.getByText("GPT 6.2 Sol")).toBeTruthy();
  expect(screen.getByText("OpenAI")).toBeTruthy();
  expect(screen.getByText("Default")).toBeTruthy();
  expect(document.querySelectorAll('[data-ai-logo="openai"]')).toHaveLength(2);
  expect(document.querySelectorAll('[data-ai-logo="codex"]')).toHaveLength(1);
  cleanup();
  render(<AgentCard agent={{ id: "b", kind: "agent", name: "B", color: "#DC2626", model: null, compaction: { auto: 131_072, max: 262_144 } }} />);
  expect(screen.getAllByText("Not set")).toHaveLength(4);
});
