import { useEffect, useState } from "react";

export const skeletonDelayMs: number = 150;

// True only after loading lasts longer than the delay, so a fast or cached
// response never flashes a skeleton.
export function useDelayedLoading(isLoading: boolean, delayMs: number = skeletonDelayMs): boolean {
  const [isDelayed, setIsDelayed] = useState<boolean>(false);
  useEffect(() => {
    if (!isLoading) {
      setIsDelayed(false);
      return;
    }
    const timer: ReturnType<typeof setTimeout> = setTimeout(() => setIsDelayed(true), delayMs);
    return () => clearTimeout(timer);
  }, [isLoading, delayMs]);
  return isDelayed;
}
