import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import type { Artifact } from "@pecore/schemas";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ArtifactLoader } from "./ArtifactView";
import { ViewHistoryProvider } from "./ViewHistoryProvider";

const api = vi.hoisted(() => ({ call: vi.fn(), connected: true }));

vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => api.connected, onLive: () => () => undefined }));

const artifact: Artifact = {
  type: "diff",
  jobId: "job-1",
  run: "job-1/code#0",
  name: "diff",
  sha256: "a".repeat(64),
  filesHash: null,
};

const content: string = "diff --git a/index.ts b/index.ts\n--- a/index.ts\n+++ b/index.ts\n@@ -0,0 +1 @@\n+export const index = 1;\n"
  + "diff --git a/style.css b/style.css\n--- a/style.css\n+++ b/style.css\n@@ -0,0 +1 @@\n+body { margin: 0; }\n";

beforeEach(() => {
  api.call.mockReset();
  api.call.mockResolvedValue({ artifact, content });
});

afterEach(cleanup);

function ArtifactWrapper({ children }: { children: ReactNode }) {
  return <MemoryRouter><ViewHistoryProvider>{children}</ViewHistoryProvider></MemoryRouter>;
}

it("removes the previous artifact and shows a skeleton while the next one loads", async () => {
  const next: Artifact = { ...artifact, name: "styles", sha256: "b".repeat(64) };
  const nextContent: string = "diff --git a/styles.css b/styles.css\n--- a/styles.css\n+++ b/styles.css\n@@ -0,0 +1 @@\n+body { margin: 0; }\n";
  let resolveNext: ((value: unknown) => void) | undefined;
  api.call.mockImplementation((_route: string, input: { params: { name: string } }) => input.params.name === artifact.name
    ? Promise.resolve({ artifact, content })
    : new Promise((resolve) => { resolveNext = resolve; }));
  const view = render(<ArtifactLoader artifact={artifact} />, { wrapper: ArtifactWrapper });
  expect(await screen.findByRole("button", { name: /index.ts/ })).toBeTruthy();
  view.rerender(<ArtifactLoader artifact={next} />);
  expect(screen.queryByRole("button", { name: /index.ts/ })).toBeNull();
  expect(await screen.findByText("Loading artifact…")).toBeTruthy();
  await act(async () => resolveNext?.({ artifact: next, content: nextContent }));
  expect(await screen.findByRole("button", { name: /styles.css/ })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /index.ts/ })).toBeNull();
});

it("hides a previous artifact error and shows a skeleton when another artifact loads", async () => {
  const failing: Artifact = { ...artifact, name: "failing", sha256: "b".repeat(64) };
  const next: Artifact = { ...artifact, name: "styles", sha256: "c".repeat(64) };
  const nextContent: string = "diff --git a/styles.css b/styles.css\n--- a/styles.css\n+++ b/styles.css\n@@ -0,0 +1 @@\n+body { margin: 0; }\n";
  let resolveNext: ((value: unknown) => void) | undefined;
  api.call.mockImplementation((_route: string, input: { params: { name: string } }) => {
    if (input.params.name === artifact.name) return Promise.resolve({ artifact, content });
    if (input.params.name === failing.name) return Promise.reject(new Error("Could not read the artifact"));
    return new Promise((resolve) => { resolveNext = resolve; });
  });
  const view = render(<ArtifactLoader artifact={artifact} />, { wrapper: ArtifactWrapper });
  expect(await screen.findByRole("button", { name: /index.ts/ })).toBeTruthy();
  view.rerender(<ArtifactLoader artifact={failing} />);
  expect(await screen.findByText("Could not read the artifact")).toBeTruthy();
  view.rerender(<ArtifactLoader artifact={next} />);
  expect(screen.queryByText("Could not read the artifact")).toBeNull();
  expect(await screen.findByText("Loading artifact…")).toBeTruthy();
  await act(async () => resolveNext?.({ artifact: next, content: nextContent }));
  expect(await screen.findByRole("button", { name: /styles.css/ })).toBeTruthy();
});

it("keeps the current artifact while a new version loads", async () => {
  const next: Artifact = { ...artifact, sha256: "b".repeat(64) };
  const nextContent: string = "diff --git a/styles.css b/styles.css\n--- a/styles.css\n+++ b/styles.css\n@@ -0,0 +1 @@\n+body { margin: 0; }\n";
  let resolveVersion: ((value: unknown) => void) | undefined;
  let calls: number = 0;
  api.call.mockImplementation(() => {
    calls += 1;
    return calls === 1 ? Promise.resolve({ artifact, content }) : new Promise((resolve) => { resolveVersion = resolve; });
  });
  const view = render(<ArtifactLoader artifact={artifact} />, { wrapper: ArtifactWrapper });
  expect(await screen.findByRole("button", { name: /index.ts/ })).toBeTruthy();
  view.rerender(<ArtifactLoader artifact={next} />);
  expect(screen.getByRole("button", { name: /index.ts/ })).toBeTruthy();
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
  expect(screen.getByRole("button", { name: /index.ts/ })).toBeTruthy();
  expect(screen.queryByText("Loading artifact…")).toBeNull();
  await act(async () => resolveVersion?.({ artifact: next, content: nextContent }));
  expect(await screen.findByRole("button", { name: /styles.css/ })).toBeTruthy();
});

it("shows the empty diff state when an artifact has no changed files", async () => {
  api.call.mockResolvedValue({ artifact: { ...artifact, name: "empty", sha256: "d".repeat(64) }, content: "" });
  render(<ArtifactLoader artifact={{ ...artifact, name: "empty", sha256: "d".repeat(64) }} />, { wrapper: ArtifactWrapper });
  expect(await screen.findByText("Empty diff")).toBeTruthy();
});

it("restores collapsed files from the artifact container after navigating back", async () => {
  const router = createMemoryRouter([
    { path: "/job", element: <ArtifactLoader artifact={artifact} /> },
    { path: "/jobs", element: <p>Jobs</p> },
  ], { initialEntries: ["/job"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();

  const index = await screen.findByRole("button", { name: /index.ts/ });
  await user.click(index);
  expect(index.getAttribute("aria-expanded")).toBe("false");
  expect(screen.getByRole("button", { name: /style.css/ }).getAttribute("aria-expanded")).toBe("true");

  await act(() => router.navigate("/jobs"));
  await act(() => router.navigate(-1));
  expect((await screen.findByRole("button", { name: /index.ts/ })).getAttribute("aria-expanded")).toBe("false");
  expect(screen.getByRole("button", { name: /style.css/ }).getAttribute("aria-expanded")).toBe("true");
});
