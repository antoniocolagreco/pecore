import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { ToastProvider, TooltipProvider } from "../ds/overlay";
import { Showcase } from "./Showcase";

it("builds every sidebar link from a rendered Showcase section", async () => {
  render(
    <TooltipProvider>
      <ToastProvider>
        <MemoryRouter>
          <ViewHistoryProvider><Showcase standalone /></ViewHistoryProvider>
        </MemoryRouter>
      </ToastProvider>
    </TooltipProvider>,
  );

  const nav = await screen.findByRole("navigation", { name: "Showcase sections" });
  const links = await within(nav).findAllByRole("button");
  const page = document.querySelector("[data-page]")!;
  const sections = [...page.querySelectorAll("section[id]")].filter((section) => section.closest("[data-page]") === page);
  const titles = sections.map((section) => section.querySelector("h2")?.textContent);

  expect(links.map((link) => link.textContent)).toEqual(titles);
  for (const [index, link] of links.entries()) {
    const id = titles[index]!.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    expect(document.getElementById(id), `The link “${link.textContent}” points to no section`).not.toBeNull();
  }
});
