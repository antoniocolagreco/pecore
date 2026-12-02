import type { UsageAccount, UsageHarness, UsageView, UsageWindow } from "@pecore/schemas";

export const usageStaleAfterMs = 15 * 60_000;

type CachedUsage = { windows: UsageWindow[]; readAt: number | null; error: string | null; errorKind: "read_failed" | "not_reported" | null };

export class UsageService {
  private readonly cache = new Map<string, CachedUsage>();
  private refreshing: Promise<UsageView> | null = null;

  constructor(
    private readonly read: (account: UsageAccount) => Promise<UsageWindow[]>,
    private readonly now: () => number = Date.now,
  ) {}

  view(harnesses: UsageHarness[]): UsageView {
    const now = this.now();
    return {
      harnesses: harnesses.map((harness) => ({
        ...harness,
        accounts: harness.accounts.map((account) => {
          if (!account.supported || !account.enabled || !account.connected) {
            return { ...account, readAt: null, stale: false, windows: [], error: null, errorKind: null };
          }
          const cached = this.cache.get(account.id);
          if (!cached) return { ...account, readAt: null, stale: false, windows: [], error: null, errorKind: null };
          return {
            ...account,
            readAt: cached.readAt,
            stale: cached.readAt !== null && (cached.error !== null || now - cached.readAt > usageStaleAfterMs),
            windows: cached.windows,
            error: cached.error,
            errorKind: cached.errorKind,
          };
        }),
      })),
    };
  }

  refresh(harnesses: UsageHarness[]): Promise<UsageView> {
    if (this.refreshing) return this.refreshing;
    const run: Promise<UsageView> = this.runRefresh(harnesses);
    this.refreshing = run;
    const clear = (): void => {
      if (this.refreshing === run) this.refreshing = null;
    };
    void run.then(clear, clear);
    return run;
  }

  private async runRefresh(harnesses: UsageHarness[]): Promise<UsageView> {
    const accounts: UsageAccount[] = harnesses.flatMap(({ accounts }) => accounts);
    await Promise.all(accounts.map(async (account) => {
      if (!account.supported || !account.enabled || !account.connected) return;
      const previous = this.cache.get(account.id);
      try {
        const windows: UsageWindow[] = await this.read(account);
        if (windows.length === 0) {
          // The adapters can return the same empty output for an error and for a provider with no quota.
          this.cache.set(account.id, {
            windows: previous?.windows ?? [],
            readAt: previous?.readAt ?? null,
            error: "Quota not reported.",
            errorKind: "not_reported",
          });
          return;
        }
        this.cache.set(account.id, { windows, readAt: this.now(), error: null, errorKind: null });
      } catch {
        this.cache.set(account.id, {
          windows: previous?.windows ?? [],
          readAt: previous?.readAt ?? null,
          error: "Quota read failed.",
          errorKind: "read_failed",
        });
      }
    }));
    return this.view(harnesses);
  }
}
