import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { QuotaWindows } from "./quota";

afterEach(cleanup);

it("shows both windows with percentage and reset", () => {
  render(<QuotaWindows windows={[
    { kind: "five_hour", usedPercent: 38, resetsAt: null, resetText: "15:40" },
    { kind: "weekly", usedPercent: 61, resetsAt: null, resetText: "2 Dec, 08:00" },
  ]} />);
  expect(screen.getByText("5-hour")).toBeTruthy();
  expect(screen.getByText("Weekly")).toBeTruthy();
  expect(screen.getByText("38% used")).toBeTruthy();
  expect(screen.getByText("61% used")).toBeTruthy();
  expect(screen.getByText("Resets 15:40")).toBeTruthy();
  expect(screen.getByText("Resets 2 Dec, 08:00")).toBeTruthy();
});

it("shows the unavailable label only for the window that is missing", () => {
  render(<QuotaWindows windows={[
    { kind: "five_hour", usedPercent: 38, resetsAt: null, resetText: null },
  ]} />);
  expect(screen.getByText("38% used")).toBeTruthy();
  expect(screen.getByText("Weekly")).toBeTruthy();
  expect(screen.getByText("Unavailable")).toBeTruthy();
});

it("shows one short note when no window is reported", () => {
  render(<QuotaWindows windows={[]} unavailable="Quota unavailable. This harness does not report quota." />);
  expect(screen.getByText("Quota unavailable. This harness does not report quota.")).toBeTruthy();
  expect(screen.queryByText("5-hour")).toBeNull();
  expect(screen.queryByText("Unavailable")).toBeNull();
});
