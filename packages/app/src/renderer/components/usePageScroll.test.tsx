import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { Page } from "./Page";
import { pageStyles as ui } from "../ds/page";
import { ViewHistoryProvider } from "./ViewHistoryProvider";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("jumps to a section by scrolling the page and not the document", () => {
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
  const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
    document.documentElement.scrollTop = this.getBoundingClientRect().top;
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const top: number = this.id === "accounts" ? 640 : 0;
    return { x: 0, y: top, width: 800, height: 600, top, right: 800, bottom: top + 600, left: 0 } as DOMRect;
  });
  const router = createMemoryRouter([
    { path: "/settings", element: <Page title="Settings" scrollTo="accounts">
      <section id="you">You</section>
      <section id="accounts">Accounts</section>
    </Page> },
  ], { initialEntries: ["/settings?section=accounts"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const viewport = () => screen.getByRole("heading", { name: "Settings" }).closest<HTMLElement>(`.${ui.page}`)!;

  expect(document.documentElement.scrollTop).toBe(0);
  expect(document.body.scrollTop).toBe(0);
  expect(viewport().scrollTop).toBe(640);
  expect(scrollIntoView).not.toHaveBeenCalled();
});

it("waits for the old scroll position to become reachable after returning", async () => {
  let ready = true;
  const renders = new Set<() => void>();
  const subscribe = (render: () => void) => {
    renders.add(render);
    return () => { renders.delete(render); };
  };
  function List() {
    const loaded = useSyncExternalStore(subscribe, () => ready);
    return <Page title="List">{loaded ? <div data-loaded="">Items</div> : <p>Loading</p>}</Page>;
  }
  const write = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop")!.set!;
  vi.spyOn(Element.prototype, "scrollTop", "set").mockImplementation(function (this: Element, top: number) {
    write.call(this, this.querySelector("[data-loaded]") ? top : 0);
  });
  let resized: (() => void) | undefined;
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resized = callback; }
    observe(): void { return undefined; }
    disconnect(): void { resized = undefined; }
  });
  const router = createMemoryRouter([
    { path: "/", element: <List /> },
    { path: "/item", element: <Page title="Item">Item details</Page> },
  ]);
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const viewport = () => screen.getByRole("heading", { name: "List" }).closest<HTMLElement>(`.${ui.page}`)!;
  viewport().scrollTop = 320;
  fireEvent.scroll(viewport());

  await act(() => router.navigate("/item"));
  ready = false;
  await act(() => router.navigate(-1));
  expect(viewport().scrollTop).toBe(0);
  expect(resized).toBeDefined();

  await act(() => {
    ready = true;
    renders.forEach((render) => render());
  });
  resized?.();
  expect(viewport().scrollTop).toBe(320);
  expect(resized).toBeUndefined();
});
