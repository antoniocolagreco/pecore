import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { AgentCatalogEditor, Agents, ProjectManagerSettings } from "./Agents";

const api = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => true, onLive: () => () => undefined }));

afterEach(cleanup);

it("can create an unconfigured card while the provider controls show Unavailable", async () => {
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAgents") return { value: { agents: [] }, sha256: "agents-v1" };
    if (route === "getAccounts") return { value: { accounts: [] } };
    if (route === "getSetup") return { workingAccounts: [] };
    if (route === "putAgents") return { sha256: "agents-v2" };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([
    { path: "/agents/edit", element: <AgentCatalogEditor /> },
    { path: "/agents", element: <span>Agents list</span> },
  ], { initialEntries: ["/agents/edit"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.type(await screen.findByRole("textbox", { name: "Name" }), "Reviewer");
  const provider = screen.getByRole("combobox", { name: "Provider" });
  expect(provider.textContent).toContain("Unavailable");
  for (const label of ["Provider", "Model", "Effort"]) {
    const field = screen.getByRole("combobox", { name: label });
    expect(field.matches(":disabled") || field.getAttribute("aria-disabled") === "true").toBe(true);
  }
  await user.click(screen.getByRole("button", { name: "Create" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("putAgents", {
    body: { value: { agents: [expect.objectContaining({ name: "Reviewer", model: null })] }, baseSha256: "agents-v1" },
  }));
});

it("offers only the providers that are logged in and keeps the saved one visible but not selectable", async () => {
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAgents") return { value: { agents: [
      { id: "reviewer", kind: "agent", name: "Reviewer", color: "red", model: { account: "pi", model: "opencode-go/kimi-k3", effort: null }, compaction: { auto: 131_072, max: 262_144 } },
    ] }, sha256: "agents-v1" };
    if (route === "getAccounts") return { value: { accounts: [
      { id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
      { id: "codex", kind: "model", provider: "openai", connector: "codex", login: "subscription", enabled: false },
      { id: "pi", kind: "model", provider: "pi", connector: "pi", login: "subscription" },
    ] } };
    if (route === "getSetup") return {
      workingAccounts: ["claude-code", "codex"],
      accountStatuses: {
        "claude-code": { state: "ready" },
        codex: { state: "ready" },
        pi: { state: "not_ready", reason: "logged_out" },
      },
    };
    if (route === "getAgentContext") return { content: "", sha256: "context-v1" };
    if (route === "accountOptions") return { models: ["opencode-go/kimi-k3"], efforts: [] };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/agents/edit/:id", element: <AgentCatalogEditor /> }], { initialEntries: ["/agents/edit/reviewer"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  const provider: HTMLElement = await screen.findByRole("combobox", { name: "Provider" });
  await waitFor(() => expect(provider.textContent).toContain("Pi · Not logged in"));
  expect(provider.querySelector('[data-ai-logo="pi"]')).toBeTruthy();
  await user.click(provider);
  expect((await screen.findByRole("option", { name: "Claude Code" })).querySelector('[data-ai-logo="claude"]')).toBeTruthy();
  expect(screen.queryByRole("option", { name: "Codex" })).toBeNull();
  const notLoggedIn = screen.getByRole("option", { name: "Pi · Not logged in" });
  expect(notLoggedIn.getAttribute("aria-disabled")).toBe("true");
  expect(notLoggedIn.querySelector('[data-ai-logo="pi"]')).toBeTruthy();
});

it("shows No models for a saved account with no usable models", async () => {
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAgents") return { value: { agents: [
      { id: "reviewer", kind: "agent", name: "Reviewer", color: "red", model: { account: "pi", model: "opencode-go/kimi-k3", effort: null }, compaction: { auto: 131_072, max: 262_144 } },
    ] }, sha256: "agents-v1" };
    if (route === "getAccounts") return { value: { accounts: [
      { id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
      { id: "pi", kind: "model", provider: "pi", connector: "pi", login: "subscription" },
    ] } };
    if (route === "getSetup") return {
      workingAccounts: ["claude-code"],
      accountStatuses: { "claude-code": { state: "ready" }, pi: { state: "no_models" } },
    };
    if (route === "getAgentContext") return { content: "", sha256: "context-v1" };
    if (route === "accountOptions") return { models: [], efforts: [] };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/agents/edit/:id", element: <AgentCatalogEditor /> }], { initialEntries: ["/agents/edit/reviewer"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const provider: HTMLElement = await screen.findByRole("combobox", { name: "Provider" });
  await waitFor(() => expect(provider.textContent).toContain("Pi · No models"));
});

it("does not ask to connect a provider when the logged-in account offers no models", async () => {
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAgents") return { value: { agents: [
      { id: "reviewer", kind: "agent", name: "Reviewer", color: "red", model: null, compaction: { auto: 131_072, max: 262_144 } },
    ] }, sha256: "agents-v1" };
    if (route === "getAccounts") return { value: { accounts: [
      { id: "pi", kind: "model", provider: "pi", connector: "pi", login: "subscription" },
    ] } };
    if (route === "getSetup") return {
      workingAccounts: [],
      accountStatuses: { pi: { state: "no_models" } },
    };
    if (route === "getAgentContext") return { content: "", sha256: "context-v1" };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/agents/edit/:id", element: <AgentCatalogEditor /> }], { initialEntries: ["/agents/edit/reviewer"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  expect(await screen.findByText(/The AI accounts offer no usable models/)).toBeTruthy();
  expect(screen.queryByText(/Connect an AI provider/)).toBeNull();
});

it("shows a card whose account is disabled as unavailable", async () => {
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAgents") return { value: { agents: [
      { id: "reviewer", kind: "agent", name: "Reviewer", color: "red", model: { account: "pi", model: "opencode-go/kimi-k3", effort: null }, compaction: { auto: 131_072, max: 262_144 } },
    ] }, sha256: "agents-v1" };
    if (route === "getAccounts") return { value: { accounts: [
      { id: "pi", kind: "model", provider: "pi", connector: "pi", login: "subscription", enabled: false },
    ] } };
    if (route === "getSetup") return { workingAccounts: [] };
    if (route === "accountOptions") return { models: ["opencode-go/kimi-k3"], efforts: [] };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/agents", element: <Agents /> }], { initialEntries: ["/agents"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  expect(await screen.findByText("Unavailable")).toBeTruthy();
});

it("shows No models on a card whose account has no usable models", async () => {
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAgents") return { value: { agents: [
      { id: "reviewer", kind: "agent", name: "Reviewer", color: "red", model: { account: "pi", model: "opencode-go/kimi-k3", effort: null }, compaction: { auto: 131_072, max: 262_144 } },
    ] }, sha256: "agents-v1" };
    if (route === "getAccounts") return { value: { accounts: [
      { id: "pi", kind: "model", provider: "pi", connector: "pi", login: "subscription" },
    ] } };
    if (route === "getSetup") return { workingAccounts: [], accountStatuses: { pi: { state: "no_models" } } };
    if (route === "accountOptions") return { models: [], efforts: [] };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/agents", element: <Agents /> }], { initialEntries: ["/agents"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  expect(await screen.findByText("No models")).toBeTruthy();
});

it("shows a disabled saved provider as unavailable in the agent editor", async () => {
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAgents") return { value: { agents: [
      { id: "reviewer", kind: "agent", name: "Reviewer", color: "red", model: { account: "pi", model: "opencode-go/kimi-k3", effort: null }, compaction: { auto: 131_072, max: 262_144 } },
    ] }, sha256: "agents-v1" };
    if (route === "getAccounts") return { value: { accounts: [
      { id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
      { id: "pi", kind: "model", provider: "pi", connector: "pi", login: "subscription", enabled: false },
    ] } };
    if (route === "getSetup") return { workingAccounts: ["claude-code"] };
    if (route === "getAgentContext") return { content: "", sha256: "context-v1" };
    if (route === "accountOptions") return { models: ["opencode-go/kimi-k3"], efforts: [] };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/agents/edit/:id", element: <AgentCatalogEditor /> }], { initialEntries: ["/agents/edit/reviewer"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const provider: HTMLElement = await screen.findByRole("combobox", { name: "Provider" });
  await waitFor(() => expect(provider.textContent).toContain("Pi · Unavailable"));
  await userEvent.setup().click(provider);
  expect((await screen.findByRole("option", { name: "Pi · Unavailable" })).getAttribute("aria-disabled")).toBe("true");
});

it("lists models with readable names, latest versions first and no duplicates", async () => {
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAgents") return { value: { agents: [
      { id: "reviewer", kind: "agent", name: "Reviewer", color: "red", model: { account: "claude-code", model: "opus", effort: null }, compaction: { auto: 131_072, max: 262_144 } },
    ] }, sha256: "agents-v1" };
    if (route === "getAccounts") return { value: { accounts: [{ id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" }] } };
    if (route === "getSetup") return { workingAccounts: ["claude-code"] };
    if (route === "getAgentContext") return { content: "", sha256: "context-v1" };
    if (route === "accountOptions") return {
      models: ["default", "claude-haiku-4-5", "opus", "claude-haiku-4-5-20251001", "claude-opus-4-8"],
      efforts: [],
      names: { default: "Default (recommended)", opus: "Opus 5.5", "claude-opus-4-8": "Opus 4.8" },
    };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/agents/edit/:id", element: <AgentCatalogEditor /> }], { initialEntries: ["/agents/edit/reviewer"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  const model: HTMLElement = await screen.findByRole("combobox", { name: "Model" });
  await waitFor(() => expect((model as HTMLInputElement).value).toBe("Opus 5.5"));
  expect(model.parentElement?.querySelector('[data-ai-logo="claude"]')).toBeTruthy();
  await user.click(model);
  await user.keyboard("{ArrowDown}");
  const options: HTMLElement[] = await screen.findAllByRole("option");
  expect(options.map((option) => option.textContent)).toEqual(["Default", "Opus 5.5", "Claude Haiku 4.5", "Claude Opus 4.8"]);
  for (const option of options) expect(option.querySelector('[data-ai-logo="claude"]')).toBeTruthy();
});

it("falls back to the latest label for a model alias without a harness name", async () => {
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAgents") return { value: { agents: [
      { id: "reviewer", kind: "agent", name: "Reviewer", color: "red", model: { account: "claude-code", model: "sonnet", effort: null }, compaction: { auto: 131_072, max: 262_144 } },
    ] }, sha256: "agents-v1" };
    if (route === "getAccounts") return { value: { accounts: [{ id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" }] } };
    if (route === "getSetup") return { workingAccounts: ["claude-code"] };
    if (route === "getAgentContext") return { content: "", sha256: "context-v1" };
    if (route === "accountOptions") return { models: ["sonnet"], efforts: [] };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/agents/edit/:id", element: <AgentCatalogEditor /> }], { initialEntries: ["/agents/edit/reviewer"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  const model: HTMLElement = await screen.findByRole("combobox", { name: "Model" });
  await waitFor(() => expect((model as HTMLInputElement).value).toBe("Sonnet (latest)"));
  await user.click(model);
  await user.keyboard("{ArrowDown}");
  expect(await screen.findByRole("option", { name: "Sonnet (latest)" })).toBeTruthy();
});

it("shows the harness model name on an agent card and falls back when none is known", async () => {
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAgents") return { value: { agents: [
      { id: "opus", kind: "agent", name: "Opus", color: "red", model: { account: "claude-code", model: "opus", effort: null }, compaction: { auto: 131_072, max: 262_144 } },
      { id: "sonnet", kind: "agent", name: "Sonnet", color: "red", model: { account: "claude-code", model: "sonnet", effort: null }, compaction: { auto: 131_072, max: 262_144 } },
    ] } };
    if (route === "getAccounts") return { value: { accounts: [{ id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" }] } };
    if (route === "accountOptions") return { models: ["opus", "sonnet"], efforts: [], names: { opus: "Opus 5.5" } };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/agents", element: <Agents /> }], { initialEntries: ["/agents"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  await waitFor(() => expect(screen.getByText("Opus 5.5")).toBeTruthy());
  expect(screen.getByText("Sonnet (latest)")).toBeTruthy();
});

it("shows the AI tool logo for a model with no known family", async () => {
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAgents") return { value: { agents: [
      { id: "reviewer", kind: "agent", name: "Reviewer", color: "red", model: { account: "opencode", model: "opencode/big-pickle", effort: null }, compaction: { auto: 131_072, max: 262_144 } },
    ] }, sha256: "agents-v1" };
    if (route === "getAccounts") return { value: { accounts: [{ id: "opencode", kind: "model", provider: "opencode", connector: "opencode", login: "subscription" }] } };
    if (route === "getSetup") return { workingAccounts: ["opencode"] };
    if (route === "getAgentContext") return { content: "", sha256: "context-v1" };
    if (route === "accountOptions") return { models: ["opencode/big-pickle"], efforts: [] };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/agents/edit/:id", element: <AgentCatalogEditor /> }], { initialEntries: ["/agents/edit/reviewer"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  const model: HTMLElement = await screen.findByRole("combobox", { name: "Model" });
  await waitFor(() => expect((model as HTMLInputElement).value).toBe("Big Pickle"));
  expect(model.parentElement?.querySelector('[data-ai-logo="opencode"]')).toBeTruthy();
  await user.click(model);
  await user.keyboard("{ArrowDown}");
  expect((await screen.findByRole("option", { name: "Big Pickle" })).querySelector('[data-ai-logo="opencode"]')).toBeTruthy();
});

it("selects a card for the current project's PM and saves its ID", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getChatAgentSettings") return {
      value: { kind: "pm", id: "pm-demo", name: "Chris", color: "red", cardId: "agent-default" }, sha256: "pm-v1",
    };
    if (route === "getAgents") return { value: { agents: [
      { id: "assistant", name: "Assistant" }, { id: "agent-default", name: "Default Agent" }, { id: "reviewer", name: "Reviewer" },
    ] } };
    if (route === "getAgentContext") return { content: "", sha256: "context-v1" };
    if (route === "putChatAgentSettings") return { sha256: "pm-v2" };
    throw new Error(`Unexpected route ${route}`);
  });
  const user = userEvent.setup();
  render(<ProjectManagerSettings project="demo" />);
  const select: HTMLElement = await screen.findByRole("combobox", { name: "Agent card" });
  await waitFor(() => expect(select.textContent).toContain("Default Agent"));
  await user.click(select);
  expect(screen.queryByRole("option", { name: "Assistant" })).toBeNull();
  await user.click(await screen.findByRole("option", { name: "Reviewer" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("putChatAgentSettings", {
    query: { project: "demo" },
    body: { value: { kind: "pm", id: "pm-demo", name: "Chris", color: "red", cardId: "reviewer" }, baseSha256: "pm-v1" },
  }));
});
