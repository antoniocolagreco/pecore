import { appName, harnessLogo } from "@pecore/schemas";
import type { BuiltInHarness } from "@pecore/schemas";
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
  const setup = useData(() => call("getSetup"), [], (message) => message.type === "login.progress" && message.done);
  const login = useHarnessLogin();
  const running: boolean = login.active;
  if (!setup.data || setup.data.harnesses.some((harness) => harness.installed && harness.loggedIn)) return null;
  return <aside aria-label="Harness setup">
    <Alert tone="accent" title="Connect an AI coding tool to start">
      <span className={ui.stack}>
        <span>{appName} works through Claude Code, Codex, OpenCode or Pi. Install one, or log in to one you already have; {appName} sets up the rest.</span>
        <span className={ui.row}>
          {setup.data.harnesses.map(({ connector, installed }) => installed
            ? <Button key={connector} size="sm" variant="primary" icon={<AiLogo logo={harnessLogo(connector)} />} disabled={!connected || running || login.busy}
              onClick={() => login.begin(connector, install[connector].name)}>Log in to {install[connector].name}</Button>
            : connected
              ? <a key={connector} href={install[connector].url} target="_blank" rel="noreferrer">Install {install[connector].name}</a>
              : <span key={connector}>{install[connector].name}</span>)}
        </span>
        <HarnessLogin flow={login} compact />
      </span>
    </Alert>
  </aside>;
}
