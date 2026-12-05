import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ErrorText, Notice } from "./feedback";

afterEach(cleanup);

it("renders an error message with the message of a JSON-RPC error", () => {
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

it("renders the message of a plain object", () => {
  render(<ErrorText error={{ code: -32602, message: "Invalid params." }} />);
  expect(screen.getByRole("alert").textContent).toBe("Invalid params.");
});

it("renders several inline errors", () => {
  render(<ErrorText error={["The job could not start.", "The workflow has no start node."]} />);
  const alert: HTMLElement = screen.getByRole("alert");
  expect(alert.textContent).toContain("The job could not start.");
  expect(alert.textContent).toContain("The workflow has no start node.");
});

it("renders nothing without an error", () => {
  const { container } = render(<ErrorText error={null} />);
  expect(container.textContent).toBe("");
});

it("renders a notice with its tone, title and action", () => {
  render(<Notice tone="warning" title="Log in to github.com" action={<button type="button">Log in</button>}>
    The project's Git host has no login yet.
  </Notice>);
  const notice: HTMLElement = screen.getByRole("status");
  expect(notice.textContent).toContain("Log in to github.com");
  expect(notice.textContent).toContain("The project's Git host has no login yet.");
  expect(within(notice).getByRole("button", { name: "Log in" })).toBeTruthy();
});
