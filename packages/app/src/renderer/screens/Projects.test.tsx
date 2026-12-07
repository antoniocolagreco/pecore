import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { Project } from "@pecore/schemas";
import type { JobView, ProjectView } from "@pecore/schemas";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { SidebarSlot } from "../shell/sidebar";
import feedbackCss from "../ds/feedback.module.css";
import textCss from "../ds/text.module.css";
import { Projects, ProjectsSidebar } from "./Projects";

const api = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => true, onLive: () => () => undefined }));

const project: ProjectView = {
  id: "garden",
  project: Project.parse({
    id: "garden",
    name: "Garden",
    repositories: [{ id: "repository", remote: { url: "https://github.com/alice/garden.git", account: "gh-alice" }, baseBranch: "main" }],
    pm: { name: "Aura", color: "amber", agentId: "pm-aura" },
  }),
  forges: {},
  creating: null,
  errors: [],
};

const job = (id: string, state: JobView["state"]): JobView => ({
  id, projectId: "garden", repositoryId: "repository", title: id, workflow: "feature", state, waitingReason: null, failureReason: null,
  parentJobId: null, baseBranch: "main", base: null, target: "main", branch: `factory/${id}`,
  archived: false, mergedAt: null, createdAt: 1, updatedAt: 2,
});

function mockProjects(jobs: JobView[] = []): void {
  api.call.mockImplementation(async (route: string) => {
    if (route === "listProjects") return [project];
    if (route === "listJobs") return jobs;
    throw new Error(`Unexpected route ${route}`);
  });
}

afterEach(() => {
  cleanup();
  api.call.mockReset();
});

it("shows the project name, tinted avatar, branch icon and dot state without a folder icon", async () => {
  mockProjects();
  render(<MemoryRouter><ViewHistoryProvider><Projects /></ViewHistoryProvider></MemoryRouter>);
  const card: HTMLElement = (await screen.findByText("Garden")).closest("a") as HTMLElement;
  expect(card.textContent).toContain("Aura");
  expect(card.textContent).toContain("alice/garden");
  expect(card.textContent).toContain("main");
  expect(card.textContent).toContain("Idle");
  expect(card.querySelector('path[d^="M2 4.75"]')).toBeNull();
  const avatar: HTMLElement = card.querySelector("[style*='--pm']") as HTMLElement;
  expect(avatar.textContent).toBe("A");
  expect(avatar.style.getPropertyValue("--pm")).toBe("var(--hue-amber)");
  const branch: HTMLElement = screen.getByText("main");
  expect(branch.previousElementSibling?.tagName.toLowerCase()).toBe("svg");
  expect(branch.previousElementSibling?.getAttribute("data-icon")).toBe("xs");
  const idle: HTMLElement = screen.getByText("Idle");
  expect(idle.className).toContain(feedbackCss.success);
  expect(idle.firstElementChild?.className).toContain(feedbackCss.dot);
});

it("shows job counts as dot states instead of badges", async () => {
  mockProjects([job("running", "running"), job("failed", "failed")]);
  render(<MemoryRouter><ViewHistoryProvider><Projects /></ViewHistoryProvider></MemoryRouter>);
  const running: HTMLElement = await screen.findByText("1 running");
  const failed: HTMLElement = screen.getByText("1 failed");
  expect(running.className).toContain(feedbackCss.accent);
  expect(failed.className).toContain(feedbackCss.danger);
  expect(running.firstElementChild?.className).toContain(feedbackCss.dot);
  expect(failed.firstElementChild?.className).toContain(feedbackCss.dot);
  expect(screen.queryByText("Idle")).toBeNull();
});

it("shows the compact tinted Project Manager avatar in the sidebar", async () => {
  mockProjects();
  const slot: HTMLElement = document.createElement("div");
  document.body.append(slot);
  render(<MemoryRouter><SidebarSlot.Provider value={slot}><ProjectsSidebar /></SidebarSlot.Provider></MemoryRouter>);
  await waitFor(() => expect(slot.textContent).toContain("Garden"));
  const avatar: HTMLElement = slot.querySelector("[style*='--pm']") as HTMLElement;
  expect(avatar.textContent).toBe("A");
  expect(avatar.style.getPropertyValue("--pm")).toBe("var(--hue-amber)");
  expect(avatar.className).toMatch(/avatarCompact/);
  slot.remove();
});

it("styles the branch in monospace and the state as a dot with the card spacing", async () => {
  mockProjects();
  render(<MemoryRouter><ViewHistoryProvider><Projects /></ViewHistoryProvider></MemoryRouter>);
  const branch: HTMLElement = await screen.findByText("main");
  expect(branch.className).toContain(textCss.mono);
  const idle: HTMLElement = screen.getByText("Idle");
  expect(idle.firstElementChild?.className).toContain(feedbackCss.dot);
  const card: HTMLElement = screen.getByText("Garden").closest("a")!;
  expect(card.className).toContain(feedbackCss.cardItem);
});
