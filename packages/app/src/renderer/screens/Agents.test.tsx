import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { AgentCatalogEditor, ProjectManagerSettings } from "./Agents";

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
      { id: "reviewer", kind: "agent", name: "Reviewer", color: "#DC2626", model: { account: "pi", model: "opencode-go/kimi-k3", effort: null }, compaction: { auto: 131_072, max: 262_144 } },
    ] }, sha256: "agents-v1" };
    if (route === "getAccounts") return { value: { accounts: [
      { id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" },
      { id: "codex", kind: "model", provider: "openai", connector: "codex", login: "subscription" },
      { id: "pi", kind: "model", provider: "pi", connector: "pi", login: "subscription" },
    ] } };
    if (route === "getSetup") return { workingAccounts: ["claude-code"] };
    if (route === "getAgentContext") return { content: "", sha256: "context-v1" };
    if (route === "accountOptions") return { models: ["opencode-go/kimi-k3"], efforts: [] };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/agents/edit/:id", element: <AgentCatalogEditor /> }], { initialEntries: ["/agents/edit/reviewer"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  const provider: HTMLElement = await screen.findByRole("combobox", { name: "Provider" });
  await waitFor(() => expect(provider.textContent).toContain("Pi · Not logged in"));
  await user.click(provider);
  expect(await screen.findByRole("option", { name: "Claude Code" })).toBeTruthy();
  expect(screen.queryByRole("option", { name: "Codex" })).toBeNull();
  expect(screen.getByRole("option", { name: "Pi · Not logged in" }).getAttribute("aria-disabled")).toBe("true");
});

it("lists models with readable names, latest versions first and no duplicates", async () => {
  api.call.mockReset();
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAgents") return { value: { agents: [
      { id: "reviewer", kind: "agent", name: "Reviewer", color: "#DC2626", model: { account: "claude-code", model: "opus", effort: null }, compaction: { auto: 131_072, max: 262_144 } },
    ] }, sha256: "agents-v1" };
    if (route === "getAccounts") return { value: { accounts: [{ id: "claude-code", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription" }] } };
    if (route === "getSetup") return { workingAccounts: ["claude-code"] };
    if (route === "getAgentContext") return { content: "", sha256: "context-v1" };
    if (route === "accountOptions") return { models: ["default", "claude-haiku-4-5", "opus", "claude-haiku-4-5-20251001", "claude-opus-4-8"], efforts: [] };
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/agents/edit/:id", element: <AgentCatalogEditor /> }], { initialEntries: ["/agents/edit/reviewer"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  const model: HTMLElement = await screen.findByRole("combobox", { name: "Model" });
  await waitFor(() => expect((model as HTMLInputElement).value).toBe("Opus (latest)"));
  await user.click(model);
  await user.keyboard("{ArrowDown}");
  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Default", "Opus (latest)", "Claude Haiku 4.5", "Claude Opus 4.8"]);
});

it("selects a card for the current project's PM and saves its ID", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getChatAgentSettings") return {
      value: { kind: "pm", id: "pm-demo", name: "Chris", color: "#DC2626", cardId: "agent-default" }, sha256: "pm-v1",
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
    body: { value: { kind: "pm", id: "pm-demo", name: "Chris", color: "#DC2626", cardId: "reviewer" }, baseSha256: "pm-v1" },
  }));
});
