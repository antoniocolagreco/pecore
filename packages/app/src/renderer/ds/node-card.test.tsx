import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { NodeCard, WorkflowNodeKindBadge } from "./node-card";
import s from "./node-card.module.css";

afterEach(cleanup);

it("shows the assigned agent name and colour in an Agent node badge", () => {
  const { container } = render(<WorkflowNodeKindBadge kind="agent" agent={{ name: "Reviewer", color: "sky" }} />);
  expect(screen.getByText("Reviewer")).toBeTruthy();
  const badge: HTMLElement = container.querySelector("[style*='--badge-kind-color']") as HTMLElement;
  expect(badge.style.getPropertyValue("--badge-kind-color")).toBe("var(--hue-sky)");
  expect(badge.title).toBe("Reviewer");
});

it("shows Default Agent when the node has no assigned agent", () => {
  const { container } = render(<WorkflowNodeKindBadge kind="agent" />);
  expect(screen.getByText("Default Agent")).toBeTruthy();
  const badge: HTMLElement = container.querySelector("[style*='--badge-kind-color']") as HTMLElement;
  expect(badge.style.getPropertyValue("--badge-kind-color")).toBe("var(--hue-gray)");
});

it("keeps the kind label and colour for Command and Human nodes", () => {
  const { container } = render(<NodeCard icon={<span />} title="Lint" kind="command" agent={{ name: "Reviewer", color: "sky" }} />);
  expect(screen.getByText("Command")).toBeTruthy();
  expect(container.querySelector("[style*='--badge-kind-color']")).toBeNull();
});

it("marks workflow cards for the accent stripe", () => {
  render(<NodeCard icon={<span />} title="Bug fix to PR" accentStripe />);
  expect(document.querySelector("section")?.className).toContain(s.accentStripe);
});
