import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { IndentedCell, TextTable } from "./data";
import s from "./data.module.css";
import "./tokens.css";

afterEach(cleanup);

function inset(text: string): number {
  const cell = screen.getByText(text).closest("td")!;
  return Number.parseFloat(getComputedStyle(cell).paddingInlineStart);
}

function token(name: string): number {
  return Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
}

function TreeTable() {
  return <TextTable>
    <tbody>
      <tr><IndentedCell depth={0}>Parent job</IndentedCell></tr>
      <tr><IndentedCell depth={1}>Child job</IndentedCell></tr>
      <tr><IndentedCell depth={2}>Grandchild job</IndentedCell></tr>
    </tbody>
  </TextTable>;
}

it("applies one indentation step per tree depth", () => {
  render(<TreeTable />);
  const base: number = token("--space-2");
  const step: number = token("--space-4");
  expect(inset("Parent job")).toBeCloseTo(base);
  expect(inset("Child job")).toBeCloseTo(base + step);
  expect(inset("Grandchild job")).toBeCloseTo(base + step * 2);
});

it("reads the applied cascade so an overriding rule changes the indentation", () => {
  render(<TreeTable />);
  const step: number = token("--space-4");
  expect(inset("Grandchild job") - inset("Child job")).toBeCloseTo(step);
  const override = document.createElement("style");
  override.textContent = `.${s.table} td { padding-inline-start: 0 !important; }`;
  document.head.append(override);
  try {
    expect(inset("Child job")).toBe(0);
    expect(inset("Grandchild job")).toBe(0);
  } finally {
    override.remove();
  }
});
