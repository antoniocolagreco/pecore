import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { DefinitionIconField, definitionIconName } from "./DefinitionIcon";

afterEach(cleanup);

it("uses the new Spec Reviewer and Human Code Review icons for jobs saved with the old node names", () => {
  const icons = new Map([["node-spec-reviewer", 'url("spec-reviewer")'], ["node-human-code-review", 'url("human-code-review")']]);
  expect(definitionIconName(icons, "node", "spec-writer")).toBe("node-spec-reviewer");
  expect(definitionIconName(icons, "node", "human-review")).toBe("node-human-code-review");
  expect(definitionIconName(icons, "node", "builder")).toBe("node-default");
});

it.each(["node", "recipe"] as const)("offers the menu icons and lock for a %s", async (type) => {
  const onChange = vi.fn<(value: string) => void>();
  const user = userEvent.setup();
  const { rerender } = render(<DefinitionIconField icons={undefined} type={type} name="example" value="" disabled={false} onChange={onChange} />);
  await user.tab();
  await user.keyboard("{ArrowDown}");
  await screen.findByRole("listbox");
  for (const name of ["app-factory", "app-folder", "app-list", "app-bell", "app-book", "app-spark", "app-gear", "app-box", "app-lock"]) {
    expect(screen.getByRole("option", { name })).toBeTruthy();
  }
  await user.click(screen.getByRole("option", { name: "app-lock" }));
  expect(onChange).toHaveBeenCalledWith("app-lock");
  rerender(<DefinitionIconField icons={undefined} type={type} name="example" value="app-lock" disabled={false} onChange={onChange} />);
  expect(screen.getByRole("combobox", { name: "Icon" }).querySelector("svg rect")).toBeTruthy();
});
