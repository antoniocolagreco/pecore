import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Accounts } from "@pecore/schemas";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { NewProjectWizard } from "./NewProjectWizard";

const api = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => true, onLive: () => () => undefined, useLive: () => undefined }));

afterEach(cleanup);

it("offers the login for an existing repository's host", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts-v1" };
    if (route === "getSettings") return { value: { projectsFolder: "/home/alice/Projects" }, sha256: "settings-v1" };
    if (route === "startForgeLogin") return { loginId: "tool:gh-github-com", account: "gh-github-com" };
    throw new Error(`Unexpected route ${route}`);
  });
  render(<MemoryRouter><NewProjectWizard /></MemoryRouter>, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("radio", { name: /Existing repository/ }));
  await user.type(screen.getByRole("textbox", { name: "Repository URL" }), "https://github.com/acme/app.git");
  expect(await screen.findByText("Log in to github.com")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "github.com" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("startForgeLogin", { body: { host: "github.com" } }));
});

it("uses the Git credentials for a private repository host", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts-v1" };
    if (route === "getSettings") return { value: { projectsFolder: "/home/alice/Projects" }, sha256: "settings-v1" };
    if (route === "ensureForgeAccount") return { account: "git-git-example-test" };
    throw new Error(`Unexpected route ${route}`);
  });
  render(<MemoryRouter><NewProjectWizard /></MemoryRouter>, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("radio", { name: /Existing repository/ }));
  await user.type(screen.getByRole("textbox", { name: "Repository URL" }), "https://git.example.test/acme/app.git");
  expect(await screen.findByText("This host uses your Git credentials. No login is needed.")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Use Git credentials" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("ensureForgeAccount", { body: { host: "git.example.test" } }));
});

it("creates a project with two repositories that have distinct IDs and folders", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: { accounts: [] }, sha256: "accounts-v1" };
    if (route === "getSettings") return { value: { projectsFolder: "/home/alice/Projects" }, sha256: "settings-v1" };
    if (route === "listProjects") return [];
    if (route === "createProject") return { id: "garden" };
    return null;
  });
  render(<MemoryRouter><NewProjectWizard /></MemoryRouter>, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.type(await screen.findByRole("textbox", { name: "Name" }), "Garden");
  await user.click(screen.getByRole("button", { name: "Add repository" }));
  const folder = screen.getByRole("textbox", { name: "Folder" });
  expect((folder as HTMLInputElement).value).toBe("/home/alice/Projects/garden/repository-2");
  await user.clear(folder);
  await user.type(folder, "/home/alice/garden-docs");
  await user.clear(screen.getByRole("textbox", { name: "Base branch" }));
  await user.type(screen.getByRole("textbox", { name: "Base branch" }), "develop");
  await user.click(screen.getByRole("button", { name: "Create project" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("createProject", expect.anything()));
  const body = api.call.mock.calls.find(([route]) => route === "createProject")![1] as { body: { project: { id: string; repositories: unknown[] } } };
  expect(body.body.project.id).toBe("garden");
  expect(body.body.project.repositories).toMatchObject([
    { id: "repository", baseBranch: "main", folder: "/home/alice/Projects/garden/repository", remote: null },
    { id: "repository-2", baseBranch: "develop", folder: "/home/alice/garden-docs", remote: null },
  ]);
});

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

it("describes a CodeCommit repository as pull request delivery", async () => {
  const accounts: Accounts = { accounts: [
    { id: "aws-work", kind: "forge", forge: "codecommit", tool: "aws", host: "git-codecommit.eu-south-1.amazonaws.com", user: "ada", awsProfile: "work", author: { name: "Ada", email: "ada@example.test" } },
  ] };
  api.call.mockImplementation(async (route: string) => {
    if (route === "getAccounts") return { value: accounts, sha256: "accounts-v1" };
    if (route === "getSettings") return { value: { projectsFolder: "/home/alice/Projects" }, sha256: "settings-v1" };
    throw new Error(`Unexpected route ${route}`);
  });
  render(<MemoryRouter><NewProjectWizard /></MemoryRouter>, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("radio", { name: /Existing repository/ }));
  await user.type(screen.getByRole("textbox", { name: "Repository URL" }), "https://git-codecommit.eu-south-1.amazonaws.com/v1/repos/app.git");
  expect(await screen.findByText("Jobs push branches and open pull requests there.")).toBeTruthy();
});
