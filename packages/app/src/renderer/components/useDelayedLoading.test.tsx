import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useDelayedLoading } from "./useDelayedLoading";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("shows a skeleton only after the delay and clears it when loading ends", () => {
  vi.useFakeTimers();
  const { result, rerender } = renderHook(({ isLoading }: { isLoading: boolean }) => useDelayedLoading(isLoading, 150), {
    initialProps: { isLoading: true },
  });
  expect(result.current).toBe(false);
  act(() => vi.advanceTimersByTime(149));
  expect(result.current).toBe(false);
  act(() => vi.advanceTimersByTime(1));
  expect(result.current).toBe(true);
  rerender({ isLoading: false });
  expect(result.current).toBe(false);
});

it("never shows a skeleton for a response that arrives before the delay", () => {
  vi.useFakeTimers();
  const { result, rerender } = renderHook(({ isLoading }: { isLoading: boolean }) => useDelayedLoading(isLoading, 150), {
    initialProps: { isLoading: true },
  });
  act(() => vi.advanceTimersByTime(100));
  rerender({ isLoading: false });
  act(() => vi.advanceTimersByTime(500));
  expect(result.current).toBe(false);
});
