import { accountEnabled } from "@pecore/schemas";
import type { Account, ModelAccount, UsageAccount, UsageHarness, UsageView, UsageWindow } from "@pecore/schemas";

export const usageStaleAfterMs = 15 * 60_000;
export const usageRefreshIntervalMs = 5 * 60_000;
export const usageStopTimeoutMs = 5_000;

export type UsageHarnessSource = {
  builtIn: readonly string[];
  installed: ReadonlyMap<string, { installed: boolean }>;
  accounts: readonly Account[];
  logins: ReadonlyMap<string, { state: UsageAccount["state"]; providers?: string[] }>;
  connector: (name: string) => { title: string; quotaCommand: string | null } | undefined;
};

export function usageHarnessesFrom(source: UsageHarnessSource): UsageHarness[] {
  return source.builtIn.flatMap((connector) => {
    const harness = source.installed.get(connector);
    if (!harness?.installed) return [];
    const definition = source.connector(connector);
    const accounts: UsageAccount[] = source.accounts
      .filter((account): account is ModelAccount => account.kind === "model" && account.connector === connector)
      .map((account) => {
        const login = source.logins.get(account.id);
        const enabled: boolean = accountEnabled(account);
        return {
          id: account.id,
          provider: account.provider,
          email: account.email,
          enabled,
          connected: enabled && login?.state === "logged_in",
          state: login?.state ?? null,
          providers: login?.providers ?? [],
          supported: definition?.quotaCommand !== null && definition?.quotaCommand !== undefined,
          readAt: null,
          stale: false,
          windows: [],
          errorKind: null,
        };
      });
    return [{ connector, title: definition?.title ?? connector, installed: true, accounts }];
  });
}

type CachedUsage = { windows: UsageWindow[]; readAt: number | null; errorKind: "read_failed" | "not_reported" | null };

export class UsageService {
  private readonly cache = new Map<string, CachedUsage>();
  private readonly reads = new Map<string, Promise<void>>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped: boolean = true;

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
            return { ...account, readAt: null, stale: false, windows: [], errorKind: null };
          }
          const cached = this.cache.get(account.id);
          if (!cached) return { ...account, readAt: null, stale: false, windows: [], errorKind: null };
          return {
            ...account,
            readAt: cached.readAt,
            stale: cached.readAt !== null && (cached.errorKind !== null || now - cached.readAt > usageStaleAfterMs),
            windows: cached.windows,
            errorKind: cached.errorKind,
          };
        }),
      })),
    };
  }

  // Each harness has its own read and its own place in the cache, so a slow or
  // failing harness never holds another one back.
  refreshHarness(harness: UsageHarness, changed?: (connector: string) => void): Promise<void> | null {
    const connector = harness.connector;
    if (this.reads.has(connector)) return null;
    const run: Promise<void> = this.readHarness(harness)
      .catch((error: unknown) => console.error(`usage ${connector}:`, error))
      .then(() => {
        try {
          changed?.(connector);
        } catch (error) {
          console.error(`usage ${connector}:`, error);
        }
      })
      .finally(() => {
        if (this.reads.get(connector) === run) this.reads.delete(connector);
      });
    this.reads.set(connector, run);
    return run;
  }

  // The first read starts with the engine, then each interval starts one read
  // per harness without waiting for the previous reads to finish.
  start(load: () => Promise<UsageHarness[]>, changed: (connector: string) => void, intervalMs: number = usageRefreshIntervalMs): void {
    this.stopped = false;
    const tick = (): void => {
      if (this.stopped) return;
      void load()
        .then((harnesses) => {
          if (this.stopped) return;
          for (const harness of harnesses) this.refreshHarness(harness, changed);
        })
        .catch((error: unknown) => console.error("usage harnesses:", error))
        .finally(() => {
          if (!this.stopped) this.timer = setTimeout(tick, intervalMs);
        });
    };
    tick();
  }

  async stop(timeoutMs: number = usageStopTimeoutMs): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const reads = [...this.reads.values()];
    if (reads.length === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A quota read owns the probe process until it closes it, so shutdown waits
    // for the reads still running, but never past its own budget.
    await Promise.race([
      Promise.allSettled(reads),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
    if (timer) clearTimeout(timer);
  }

  private async readHarness(harness: UsageHarness): Promise<void> {
    await Promise.all(harness.accounts.map(async (account) => {
      if (!account.supported || !account.enabled || !account.connected) return;
      const previous = this.cache.get(account.id);
      try {
        const windows: UsageWindow[] = await this.read(account);
        if (windows.length === 0) {
          // The adapters can return the same empty output for an error and for a provider with no quota.
          this.cache.set(account.id, {
            windows: previous?.windows ?? [],
            readAt: previous?.readAt ?? null,
            errorKind: "not_reported",
          });
          return;
        }
        this.cache.set(account.id, { windows, readAt: this.now(), errorKind: null });
      } catch {
        this.cache.set(account.id, {
          windows: previous?.windows ?? [],
          readAt: previous?.readAt ?? null,
          errorKind: "read_failed",
        });
      }
    }));
  }
}
