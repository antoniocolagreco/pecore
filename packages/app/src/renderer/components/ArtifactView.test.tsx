import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Artifact } from "@pecore/schemas";
import { createMemoryRouter, RouterProvider } from "react-router";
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
