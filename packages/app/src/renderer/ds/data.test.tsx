import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { IndentedCell, TextTable } from "./data";
import s from "./data.module.css";
import css from "./data.module.css?raw";

afterEach(cleanup);

it("indents tree cells with a rule stronger than the table cell padding", () => {
  render(<TextTable><tbody><tr><IndentedCell depth={2}>Child job</IndentedCell></tr></tbody></TextTable>);
  const cell = screen.getByText("Child job").closest("td")!;
  expect(cell.className).toContain(s.treeCell);
  expect(cell.style.getPropertyValue("--tree-depth")).toBe("2");
  expect(css).toMatch(/\.table\s+\.treeCell\s*\{[^}]*padding-inline-start:/);
});
