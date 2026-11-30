import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it } from "vitest";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { Page, PageContent, pageStyles as ui, pageWidth } from "./page";

afterEach(cleanup);

it("centers a page at the shared width and leaves a full-width page unconstrained", () => {
  render(<MemoryRouter><Page title="Settings" width={pageWidth}><p>Fields</p></Page></MemoryRouter>, { wrapper: ViewHistoryProvider });
  const inner = screen.getByRole("heading", { name: "Settings" }).closest<HTMLElement>(`.${ui.pageInner}`)!;
  expect(inner.style.maxWidth).toBe(`${pageWidth}px`);
  cleanup();
  render(<MemoryRouter><Page title="Jobs"><p>Jobs</p></Page></MemoryRouter>, { wrapper: ViewHistoryProvider });
  expect(screen.getByRole("heading", { name: "Jobs" }).closest<HTMLElement>(`.${ui.pageInner}`)!.style.maxWidth).toBe("");
});

it("centers page content with the shared page wrapper", () => {
  render(<PageContent><p>Project settings</p></PageContent>);
  const inner = screen.getByText("Project settings").parentElement!;
  expect(inner.className).toContain(ui.pageInner);
  expect(inner.style.maxWidth).toBe(`${pageWidth}px`);
});
