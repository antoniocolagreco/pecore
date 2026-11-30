import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
  expect(allowWrites.getAttribute("aria-checked")).toBe("false");
});

it("returns Allow writes to its previous state after Write goes back to Read", async () => {
  render(<Surfaces />);
  const user = userEvent.setup();
  const access = screen.getAllByRole("group", { name: "Files Access" })[0]!;
  const account = screen.getAllByRole("combobox", { name: "Account Access" })[0]!;
  await user.click(account);
  await user.click(await screen.findByRole("option", { name: "Project account" }));
  const allowWrites = (): HTMLButtonElement => screen.getAllByRole<HTMLButtonElement>("switch", { name: "Allow writes" })[0]!;
  expect(allowWrites().getAttribute("aria-checked")).toBe("false");
  await user.click(within(access).getByRole("button", { name: "Write" }));
  expect(allowWrites().getAttribute("aria-checked")).toBe("true");
  await user.click(within(access).getByRole("button", { name: "Read" }));
  expect(allowWrites().getAttribute("aria-checked")).toBe("false");
});
