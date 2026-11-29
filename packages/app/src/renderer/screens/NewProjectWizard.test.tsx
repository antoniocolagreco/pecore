import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Accounts } from "@pecore/schemas";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { NewProjectWizard } from "./NewProjectWizard";

const api = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => true, onLive: () => () => undefined }));

afterEach(cleanup);

it("labels the forge account like the other account pickers", async () => {
  const accounts: Accounts = { accounts: [
    { id: "gh-alice", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "alice", author: { name: "Alice", email: "alice@example.test" } },
    { id: "gh-bob", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "bob", author: { name: "Bob", email: "bob@example.test" }, enabled: false },
  ] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getSettings") return { value: { projectsFolder: "/home/alice/Projects" }, sha256: "settings-v1" };
    throw new Error(`Unexpected route ${route}`);
  });
  render(<MemoryRouter><NewProjectWizard /></MemoryRouter>, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("radio", { name: /Existing repository/ }));
  await user.click(screen.getByRole("combobox", { name: "Forge account" }));
  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["GitHub · CLI · alice · github.com"]);
});
