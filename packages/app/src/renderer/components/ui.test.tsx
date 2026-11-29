import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it } from "vitest";
import { ErrorText, Page, PageContent, pageWidth, ui } from "./ui";
import { ViewHistoryProvider } from "./ViewHistoryProvider";

afterEach(cleanup);

it("renders an error Alert with the message of a JSON-RPC error", () => {
  const message: string = "Invalid params: model not found: opencode-go/deepseek-v4.1-flash";
  render(<ErrorText error={JSON.stringify({ code: -32602, message, data: { providerId: "opencode-go", modelId: "deepseek-v4.1-flash" } })} />);
  const alert: HTMLElement = screen.getByRole("alert");
  expect(alert.textContent).toBe(message);
  expect(alert.textContent).not.toContain("{");
});

it("renders the nested message of a JSON-RPC error", () => {
  render(<ErrorText error={JSON.stringify({ code: -32603, message: "Internal error", data: { message: "You've hit your usage limit." } })} />);
  expect(screen.getByRole("alert").textContent).toBe("You've hit your usage limit.");
});

it("renders an Error object's message and leaves plain text alone", () => {
  render(<ErrorText error={new Error("Engine disconnected")} />);
  expect(screen.getByRole("alert").textContent).toBe("Engine disconnected");
  cleanup();
  render(<ErrorText error="Merge not detected." />);
  expect(screen.getByRole("alert").textContent).toBe("Merge not detected.");
});

it("renders nothing without an error", () => {
  const { container } = render(<ErrorText error={null} />);
  expect(container.textContent).toBe("");
});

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
