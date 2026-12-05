import { useEffect, useRef } from "react";
import type { UsageAccount } from "@pecore/schemas";
import { harnessLogo } from "@pecore/schemas";
import { useNavigate } from "react-router";
import { call } from "../api/client";
import { useAction, useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { Page } from "../components/Page";
import { dateTime } from "../components/ui";
import { AccountRow, AccountStateBadge } from "../ds/account-row";
import { Button } from "../ds/button";
import { Item, ItemList } from "../ds/data";
import { Alert, Badge, Card, EmptyState, ErrorText, Skeleton } from "../ds/feedback";
import { RefreshIcon, UsageIcon } from "../ds/icons";
import { Stack } from "../ds/layout";
import { QuotaWindows } from "../ds/quota";
import { Text } from "../ds/text";

const usageRefreshMs = 5 * 60_000;

function accountState(account: UsageAccount): string {
  if (!account.enabled) return "disabled";
  if (account.connected) return "logged_in";
  return account.state ?? "unchecked";
}

function quotaBadge(account: UsageAccount) {
  if (account.errorKind && account.windows.length > 0) return <Badge tone="warning" dot>Not updated</Badge>;
  if (!account.stale) return null;
  return <Badge tone="warning" dot>Stale</Badge>;
}

function accountDetail(account: UsageAccount): string {
  const parts: string[] = [];
  if (account.email) parts.push(account.email);
  if (account.providers.length) parts.push(account.providers.join(", "));
  if (account.readAt !== null) parts.push(`Read ${dateTime(account.readAt)}`);
  return parts.join(" · ");
}

function unavailableText(account: UsageAccount): string {
  if (!account.enabled) return "Quota unavailable. The account is disabled.";
  if (!account.connected) return "Quota unavailable. The account is not connected.";
  if (!account.supported) return "Quota unavailable. This harness does not report quota.";
  if (account.errorKind === "not_reported") return "Quota unavailable. The provider did not report quota.";
  if (account.errorKind === "read_failed") return "Quota unavailable. The read failed.";
  if (account.readAt === null) return "Quota unavailable. Refresh to read the provider quota.";
  return "Quota unavailable. The provider did not report quota.";
}

function UsageAccountRow({ account, connector, name }: { account: UsageAccount; connector: string; name: string }) {
  const logo = harnessLogo(connector);
  const staleNote: string | null = account.errorKind === "not_reported" && account.windows.length > 0 && account.readAt !== null
    ? `Last snapshot kept from ${dateTime(account.readAt)}.`
    : null;
  const showWindows: boolean = account.windows.length > 0 || account.errorKind !== "read_failed";
  return <AccountRow
    name={name}
    logo={logo}
    badges={<><AccountStateBadge state={accountState(account)} />{quotaBadge(account)}</>}
    detail={accountDetail(account) || undefined}
  >
    <Stack gap="field">
      {showWindows && <QuotaWindows windows={account.windows} unavailable={unavailableText(account)} />}
      {staleNote && <Text size="sm" tone="muted">{staleNote}</Text>}
      {account.errorKind === "read_failed" && <Alert tone="warning" title={account.windows.length > 0 ? "Quota not updated" : "Quota unavailable"}>
        {account.readAt === null
          ? "Quota read failed. Try Refresh."
          : `Quota read failed. Showing the last read at ${dateTime(account.readAt)}.`}
      </Alert>}
    </Stack>
  </AccountRow>;
}

export function Usage() {
  const connected: boolean = useConnected();
  const navigate = useNavigate();
  const usage = useData(() => call("getUsage"), []);
  // A read already running drops a new request, from the button or the timer.
  const updating = useRef(false);
  const refresh = useAction(async () => {
    if (updating.current) return;
    updating.current = true;
    try {
      await call("refreshUsage");
      await usage.reload();
    } finally {
      updating.current = false;
    }
  });
  // One automatic refresh after the cached view, then one every five minutes
  // while the page stays open. The ref keeps StrictMode's double mount from
  // reading the provider twice.
  const started = useRef(false);
  const refreshRef = useRef(refresh.run);
  refreshRef.current = refresh.run;
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void refresh.run();
  }, []);
  useEffect(() => {
    if (!connected) return;
    const timer: ReturnType<typeof setInterval> = setInterval(() => void refreshRef.current(), usageRefreshMs);
    return () => clearInterval(timer);
  }, [connected]);
  const data = usage.data;
  return <Page title="Usage" actions={
    <Button icon={<RefreshIcon />} disabled={!connected} onClick={() => void refresh.run()}>
      Refresh
    </Button>
  }>
    <ErrorText error={usage.error ?? refresh.error} />
    {usage.loading && !data && <Stack gap="field">
      {[0, 1].map((index) => <Card key={index} padded>
        <ItemList>
          {[0, 1].map((row) => <Item key={row} leading={<Skeleton width={32} height={32} />}
            title={<Skeleton width="40%" />} detail={<Skeleton width="65%" />}>
            <Stack gap="item">
              <Skeleton width="100%" height={8} />
              <Skeleton width="80%" />
            </Stack>
          </Item>)}
        </ItemList>
      </Card>)}
    </Stack>}
    {data && data.harnesses.length === 0 && <Card padded>
      <EmptyState icon={<UsageIcon />} title="No harness installed"
        action={<Button onClick={() => void navigate("/settings?section=accounts")}>Open AI tools</Button>}>
        Install a harness and connect an account in Settings, then refresh.
      </EmptyState>
    </Card>}
    {data && data.harnesses.length > 0 && <Stack gap="field">
      {data.harnesses.map((harness) => <Card key={harness.connector} padded>
        <ItemList label={`${harness.title} accounts`}>
          {harness.accounts.length > 0
            ? harness.accounts.map((account) => <UsageAccountRow key={account.id} account={account} connector={harness.connector}
              name={harness.accounts.length === 1 ? harness.title : `${harness.title} · ${account.provider}`} />)
            : <AccountRow name={harness.title} logo={harnessLogo(harness.connector)} detail="Not connected"
              actions={<Button size="sm" onClick={() => void navigate("/settings?section=accounts")}>Open AI tools</Button>} />}
        </ItemList>
      </Card>)}
    </Stack>}
  </Page>;
}
