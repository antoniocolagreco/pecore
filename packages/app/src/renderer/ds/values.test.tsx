import { agentColors } from "@pecore/schemas";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ColorPicker } from "./values";

afterEach(cleanup);

it("offers the eighteen hue swatches and no custom colour input", () => {
  render(<ColorPicker label="Colour" value="red" onValueChange={() => undefined} />);
  const swatches: HTMLElement[] = screen.getAllByRole("radio");
  expect(swatches).toHaveLength(18);
  expect(swatches.map((swatch) => swatch.getAttribute("aria-label"))).toEqual(agentColors.map(({ name }) => name));
  expect(swatches.map((swatch) => swatch.style.getPropertyValue("--swatch"))).toEqual(agentColors.map(({ hue }) => `var(--hue-${hue})`));
  expect(swatches[0]?.getAttribute("aria-checked")).toBe("true");
  expect(document.querySelector('input[type="color"]')).toBeNull();
  expect(screen.queryByText(/Custom/)).toBeNull();
});
