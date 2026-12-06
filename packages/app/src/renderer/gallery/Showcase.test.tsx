import { cleanup, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it } from "vitest";
import { Sidebar, SidebarExtra } from "../ds/nav";
import { ToastProvider, TooltipProvider } from "../ds/overlay";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { SidebarSlot } from "../shell/sidebar";
import { Showcase } from "./Showcase";

afterEach(cleanup);

function renderShowcase(ui: ReactNode) {
  return render(
    <TooltipProvider>
      <ToastProvider>
        <MemoryRouter>
          <ViewHistoryProvider>{ui}</ViewHistoryProvider>
        </MemoryRouter>
      </ToastProvider>
    </TooltipProvider>,
  );
}

async function expectSectionLinks(nav: HTMLElement): Promise<void> {
  const links = await within(nav).findAllByRole("button");
  const page = document.querySelector("[data-page]")!;
  const sections = [...page.querySelectorAll("section[id]")].filter((section) => section.closest("[data-page]") === page);

  expect(links.map((link) => link.textContent)).toEqual(sections.map((section) => section.querySelector("h2")?.textContent));
  for (const link of links) {
    const id = link.getAttribute("aria-controls");
    expect(id, `The link “${link.textContent}” exposes no target`).not.toBeNull();
    const section = sections.find((candidate) => candidate.id === id);
    expect(section, `The link “${link.textContent}” points to no section`).toBeDefined();
    expect(section?.querySelector("h2")?.textContent).toBe(link.textContent);
  }
}

function AppShowcase(): ReactElement {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
    <>
      <Sidebar label="Main"><SidebarExtra ref={setSlot} /></Sidebar>
      <SidebarSlot.Provider value={slot}><Showcase /></SidebarSlot.Provider>
    </>
  );
}

it("builds every sidebar link from a rendered Showcase section", async () => {
  renderShowcase(<Showcase standalone />);
  await expectSectionLinks(await screen.findByRole("navigation", { name: "Showcase sections" }));
});

it("builds the same sidebar links inside the app shell", async () => {
  renderShowcase(<AppShowcase />);
  await expectSectionLinks(await screen.findByRole("navigation", { name: "Showcase" }));
});
