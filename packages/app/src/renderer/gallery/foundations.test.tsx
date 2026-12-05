import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { Surfaces } from "./foundations";

afterEach(() => {
  document.body.innerHTML = "";
});

it("keeps Files Access and Account Access separate without an Allow writes switch", async () => {
  render(<Surfaces />);
  const user = userEvent.setup();
  const access = screen.getAllByRole("group", { name: "Files Access" })[0]!;
  const accounts = screen.getAllByRole("group", { name: "Account Access" })[0]!;
  expect(screen.queryByRole("switch", { name: "Allow writes" })).toBeNull();
  expect(within(access).getByRole("button", { name: "Write" }).getAttribute("aria-pressed")).toBe("false");
  await user.click(within(access).getByRole("button", { name: "Write" }));
  expect(within(access).getByRole("button", { name: "Write" }).getAttribute("aria-pressed")).toBe("true");
  await user.click(within(accounts).getByRole("combobox", { name: "Account Access" }));
  await user.click(await screen.findByRole("option", { name: "Project account" }));
  expect(within(access).getByRole("button", { name: "Write" }).getAttribute("aria-pressed")).toBe("true");
});
