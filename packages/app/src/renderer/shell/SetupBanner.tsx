import { accountEnabled, appName, harnessLogo } from "@pecore/schemas";
import type { BuiltInHarness } from "@pecore/schemas";
import { Link } from "react-router";
import { call } from "../api/client";
import { useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { AiLogo } from "../components/AiLogo";
import { HarnessLogin, useHarnessLogin } from "../components/HarnessLogin";
import { ui } from "../components/ui";
import { Button } from "../ds/button";
import { Alert } from "../ds/feedback";

export const install: Record<BuiltInHarness, { name: string; url: string }> = {
  "claude-code": { name: "Claude Code", url: "https://code.claude.com/docs/en/setup" },
  codex: { name: "Codex", url: "https://developers.openai.com/codex/cli/" },
  opencode: { name: "OpenCode", url: "https://opencode.ai/docs/" },
  pi: { name: "Pi", url: "https://pi.dev" },
};

export function SetupBanner() {
  const connected: boolean = useConnected();
  const setup = useData(() => call("getSetup"), [], (message) => (message.type === "login.progress" && message.done)
    || (message.type === "configuration.changed" && message.kind === "accounts"));
  const accounts = useData(() => call("getAccounts"), [], (message) => message.type === "configuration.changed" && message.kind === "accounts");
  const login = useHarnessLogin();
  const running: boolean = login.active;
  if (!setup.data || !accounts.data || setup.data.workingAccounts.length > 0) return null;
  const modelAccounts = accounts.data.value.accounts.filter((account) => account.kind === "model");
  const disabled: Set<string> = new Set(modelAccounts.filter((account) => !accountEnabled(account)).map(({ connector }) => connector));
  const enabled: Set<string> = new Set(modelAccounts.filter(accountEnabled).map(({ connector }) => connector));
  return <aside aria-label="Harness setup" className={ui.stack}>
    <Alert tone="accent" title="Connect an AI coding tool to start">
      <div className={ui.stack}>
        <span>{appName} works through Claude Code, Codex, OpenCode or Pi. Install one, or log in to one you already have; {appName} sets up the rest.</span>
        <div className={ui.row}>
          {setup.data.harnesses.map(({ connector, installed }) => disabled.has(connector) && !enabled.has(connector)
            ? <Link key={connector} to="/settings?section=accounts">Enable {install[connector].name} in Accounts</Link>
            : installed
              ? <Button key={connector} size="sm" variant="primary" icon={<AiLogo logo={harnessLogo(connector)} />} disabled={!connected || running || login.busy}
                onClick={() => login.begin(connector, install[connector].name)}>Log in to {install[connector].name}</Button>
              : connected
                ? <a key={connector} href={install[connector].url} target="_blank" rel="noreferrer">Install {install[connector].name}</a>
                : <span key={connector}>{install[connector].name}</span>)}
        </div>
      </div>
    </Alert>
    <HarnessLogin flow={login} compact />
  </aside>;
}
