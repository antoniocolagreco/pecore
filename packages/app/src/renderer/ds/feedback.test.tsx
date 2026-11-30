import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ErrorText } from "./feedback";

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
