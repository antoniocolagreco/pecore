import { useEffect, useState } from "react";
import type { UsageAccount, UsageHarness } from "@pecore/schemas";
import { harnessLogo } from "@pecore/schemas";
import { useNavigate } from "react-router";
import { call } from "../api/client";
import { useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { Page } from "../components/Page";
import { dateTime } from "../components/ui";
import { AiLogo } from "../ds/ai-logo";
import { Button } from "../ds/button";
import { Avatar, Item, ItemList } from "../ds/data";
import { Alert, Badge, Card, EmptyState, ErrorText, Skeleton } from "../ds/feedback";
import { ClockIcon, RefreshIcon } from "../ds/icons";
import { Stack } from "../ds/layout";
import { QuotaWindows } from "../ds/quota";

function initials(name: string): string {
  return name.split(/[\s·-]+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join("");
}

function connectionBadge(account: UsageAccount) {
  if (!account.enabled) return <Badge>Disabled</Badge>;
  if (account.connected) return <Badge tone="success" dot>Connected</Badge>;
  if (account.state === "logged_out") return <Badge tone="danger" dot>Logged out</Badge>;
  if (account.state === "unchecked" || account.state === null) return <Badge>Not checked</Badge>;
  return <Badge>Not connected</Badge>;
}

function quotaBadge(account: UsageAccount) {
  if (account.error && account.windows.length > 0) return <Badge tone="warning" dot>Not updated</Badge>;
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
  if (account.error) return "Quota unavailable. The last read did not provide quota.";
  if (account.readAt === null) return "Quota unavailable. Refresh to read the provider quota.";
  return "Quota unavailable. The provider did not report quota.";
}

function UsageAccountRow({ account, connector }: { account: UsageAccount; connector: string }) {
  const logo = harnessLogo(connector);
  return <Item
    leading={<Avatar>{logo ? <AiLogo logo={logo} size="md" /> : initials(account.provider)}</Avatar>}
    title={account.provider}
    badges={<>{connectionBadge(account)}{quotaBadge(account)}</>}
    detail={accountDetail(account) || undefined}
  >
    <Stack gap="field">
      <QuotaWindows windows={account.windows} unavailable={unavailableText(account)} />
      {account.error && <Alert tone="warning" title={account.windows.length > 0 ? "Quota not updated" : "Quota unavailable"}>
        {account.readAt === null ? `${account.error} Try Refresh.` : `${account.error} Showing the last read at ${dateTime(account.readAt)}.`}
      </Alert>}
    </Stack>
  </Item>;
}

function HarnessCard({ harness }: { harness: UsageHarness }) {
  const navigate = useNavigate();
  return <Card title={harness.title} badge={<Badge tone="success" dot>Installed</Badge>}
    description={harness.accounts.length ? `${harness.accounts.length} ${harness.accounts.length === 1 ? "account" : "accounts"}` : undefined}>
    {harness.accounts.length > 0
      ? <ItemList label={`${harness.title} accounts`}>
        {harness.accounts.map((account) => <UsageAccountRow key={account.id} account={account} connector={harness.connector} />)}
      </ItemList>
      : <EmptyState size="compact" icon={<ClockIcon />} title="Not connected"
        action={<Button size="sm" onClick={() => void navigate("/settings?section=accounts")}>Open AI tools</Button>}>
        Install or connect this harness in Settings to read its provider quota.
      </EmptyState>}
  </Card>;
}

export function Usage() {
  const connected: boolean = useConnected();
  const navigate = useNavigate();
  const [refreshCount, setRefreshCount] = useState(0);
  const usage = useData(() => refreshCount === 0 ? call("getUsage") : call("refreshUsage"), [refreshCount]);
  useEffect(() => {
    if (refreshCount === 0 && !usage.loading) setRefreshCount(1);
  }, [refreshCount, usage.loading]);
  const data = usage.data;
  return <Page title="Usage" actions={
    <Button variant="primary" icon={<RefreshIcon />} loading={usage.loading} disabled={!connected} onClick={() => setRefreshCount((value) => value + 1)}>
      Refresh
    </Button>
  }>
    <ErrorText error={usage.error} />
    {usage.loading && !data && <Card padded>
      <Stack>
        <Skeleton width="35%" height={20} />
        <Skeleton width="100%" height={8} />
        <Skeleton width="72%" height={8} />
        <Skeleton width="48%" height={8} />
      </Stack>
    </Card>}
    {data && data.harnesses.length === 0 && <Card padded>
      <EmptyState icon={<ClockIcon />} title="No harness installed"
        action={<Button onClick={() => void navigate("/settings?section=accounts")}>Open AI tools</Button>}>
        Install a harness and connect an account in Settings, then refresh.
      </EmptyState>
    </Card>}
    {data && data.harnesses.length > 0 && <Stack gap="panel">
      {data.harnesses.map((harness) => <HarnessCard key={harness.connector} harness={harness} />)}
    </Stack>}
  </Page>;
}
