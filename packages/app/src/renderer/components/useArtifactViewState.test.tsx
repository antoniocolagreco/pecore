import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it } from "vitest";
import { useArtifactViewState } from "./useArtifactViewState";
import { ViewHistoryProvider } from "./ViewHistoryProvider";

afterEach(cleanup);

function View({ label }: { label: string }) {
  const state = useArtifactViewState("artifact:test");
  const toggle = (name: string): void => state.onCollapseChange(name, !state.collapsedFiles.has(name));
  return <div>
    <span>{label}</span>
    <button onClick={() => state.onPageChange("scenarios", 2)}>Page: {state.pages.scenarios ?? 0}</button>
    <button onClick={() => toggle("index.ts")}>File index.ts: {state.collapsedFiles.has("index.ts") ? "collapsed" : "open"}</button>
    <button onClick={() => toggle("style.css")}>File style.css: {state.collapsedFiles.has("style.css") ? "collapsed" : "open"}</button>
    <button onClick={() => state.onLimitChange(state.limit + 30)}>Limit: {state.limit}</button>
  </div>;
}

it("restores pages, collapsed files and limits on Back and Forward", async () => {
  const user = userEvent.setup();
  const router = createMemoryRouter([
    { path: "/", element: <View label="First" /> },
    { path: "/second", element: <View label="Second" /> },
  ]);
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });

  await user.click(screen.getByRole("button", { name: "File index.ts: open" }));
  await user.click(screen.getByRole("button", { name: "File style.css: open" }));
  await user.click(screen.getByRole("button", { name: "File index.ts: collapsed" }));
  expect(screen.getByRole("button", { name: "File index.ts: open" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "File style.css: collapsed" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Page: 0" }));
  await user.click(screen.getByRole("button", { name: "Limit: 30" }));

  await act(() => router.navigate("/second"));
  await act(() => router.navigate(-1));
  expect(screen.getByRole("button", { name: "Page: 2" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "File index.ts: open" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "File style.css: collapsed" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Limit: 60" })).toBeTruthy();
});
