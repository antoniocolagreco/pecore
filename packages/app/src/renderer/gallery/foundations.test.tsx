import { render, screen } from "@testing-library/react";
import { commandFilesAccessNote } from "@pecore/schemas";
import { afterEach, expect, it } from "vitest";
import { Surfaces } from "./foundations";

afterEach(() => {
  document.body.innerHTML = "";
});

it("shows the Command Access composition and its protected-mode disabled state", () => {
  render(<Surfaces />);
  expect(screen.getByText("Command Access (FieldGroup, RowList, Segmented, Select, Switch)")).toBeTruthy();
  expect(screen.getByText("Command Access in protected mode (Account Access disabled)")).toBeTruthy();
  expect(screen.getAllByRole("group", { name: "Files Access" })).toHaveLength(2);
  const accounts = screen.getAllByRole<HTMLButtonElement>("combobox", { name: "Account Access" });
  expect(accounts).toHaveLength(2);
  expect(accounts[1]!.disabled || accounts[1]!.getAttribute("aria-disabled") === "true").toBe(true);
  expect(screen.getByText(commandFilesAccessNote)).toBeTruthy();
  const allowWrites = screen.getByRole<HTMLButtonElement>("switch", { name: "Allow writes" });
  expect(allowWrites.disabled || allowWrites.getAttribute("aria-disabled") === "true").toBe(true);
});
