import { accountEnabled } from "@pecore/schemas";
import type { Account, ModelAccount, UsageAccount, UsageHarness, UsageView, UsageWindow } from "@pecore/schemas";

export const usageStaleAfterMs = 15 * 60_000;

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
    return this.view(harnesses);
  }
}
