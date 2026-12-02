import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { Surfaces } from "./foundations";

afterEach(() => {
  document.body.innerHTML = "";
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
