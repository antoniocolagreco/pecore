import { accountEnabled, appName, harnessLogo } from "@pecore/schemas";
import type { BuiltInHarness } from "@pecore/schemas";
import { Link } from "react-router";
import { call } from "../api/client";
import { useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { AiLogo } from "../ds/ai-logo";
import { HarnessLogin, useHarnessLogin } from "../components/HarnessLogin";
import { Button } from "../ds/button";
import { Alert } from "../ds/feedback";
import { Inline, Stack } from "../ds/layout";

export const install: Record<BuiltInHarness, { name: string; url: string }> = {
  "claude-code": { name: "Claude Code", url: "https://code.claude.com/docs/en/setup" },
  codex: { name: "Codex", url: "https://developers.openai.com/codex/cli/" },
  opencode: { name: "OpenCode", url: "https://opencode.ai/docs/" },
  pi: { name: "Pi", url: "https://pi.dev" },
};

export type SetupPreview = {
  harnesses: { connector: BuiltInHarness; installed: boolean }[];
  disabled: BuiltInHarness[];
  enabled: BuiltInHarness[];
};

export function SetupBanner({ preview }: { preview?: SetupPreview }) {
  const connected: boolean = useConnected();
  const setup = useData(() => preview ? Promise.resolve(null) : call("getSetup"), [preview], (message) => (message.type === "login.progress" && message.done)
    || (message.type === "configuration.changed" && message.kind === "accounts"));
  const accounts = useData(() => preview ? Promise.resolve(null) : call("getAccounts"), [preview], (message) => message.type === "configuration.changed" && message.kind === "accounts");
  const login = useHarnessLogin();
  const running: boolean = login.active;
  if (!preview && (!setup.data || !accounts.data || setup.data.workingAccounts.length > 0)) return null;
  const modelAccounts = accounts.data?.value.accounts.filter((account) => account.kind === "model") ?? [];
  const disabled: Set<string> = new Set(preview ? preview.disabled : modelAccounts.filter((account) => !accountEnabled(account)).map(({ connector }) => connector));
  const enabled: Set<string> = new Set(preview ? preview.enabled : modelAccounts.filter(accountEnabled).map(({ connector }) => connector));
  const harnesses = preview ? preview.harnesses : setup.data?.harnesses ?? [];
  const loginHarnesses = harnesses.filter(({ connector, installed }) => installed && !(disabled.has(connector) && !enabled.has(connector)));
  const live: boolean = preview ? true : connected;
  return <aside aria-label="Harness setup">
    <Stack>
      <Alert tone="accent" title="Connect an AI coding tool to start">
        <Stack>
          <span>{appName} works through Claude Code, Codex, OpenCode or Pi. Install one, or log in to one you already have; {appName} sets up the rest.</span>
          <Inline>
            {harnesses.map(({ connector, installed }) => disabled.has(connector) && !enabled.has(connector)
              ? <Link key={connector} to="/settings?section=accounts">Enable {install[connector].name} in Accounts</Link>
              : installed
                ? <Button key={connector} size="sm" variant={loginHarnesses.length === 1 ? "primary" : undefined} icon={<AiLogo logo={harnessLogo(connector)} />} disabled={!live || running || login.busy}
                  onClick={() => { if (!preview) login.begin(connector, install[connector].name); }}>Log in to {install[connector].name}</Button>
                : live
                  ? <a key={connector} href={install[connector].url} target="_blank" rel="noreferrer">Install {install[connector].name}</a>
                  : <span key={connector}>{install[connector].name}</span>)}
          </Inline>
        </Stack>
      </Alert>
      <HarnessLogin flow={login} compact />
    </Stack>
  </aside>;
}
