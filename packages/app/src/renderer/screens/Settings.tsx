import { Fragment, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { appName, accountEnabled, atlassianAccount, ForgeAccount, forgeServices, harnessLogo, harnesses, linearAccount, maxJobLimit, Settings as SettingsSchema } from "@pecore/schemas";
import type { AiLogo as AiLogoName, ServiceAccount } from "@pecore/schemas";
import type { Account, HarnessInfo, HarnessStatus, LiveMessage, LoginView, RouteResult, Settings as SettingsValue } from "@pecore/schemas";
import { call } from "../api/client";
import { useAction, useAutoSave, useData } from "../api/hooks";
import { useConnected, useLive } from "../api/live";
import { pageWidth } from "../ds/page";
import { Page } from "../components/Page";
import { scrollToSection } from "../components/usePageScroll";
import { useViewState } from "../components/useViewState";
import { AccountRow as AccountRowView, AccountStateBadge, HarnessStatusBadge } from "../ds/account-row";
import { harnessName } from "../ds/agent-fields";
import { AccountLoginOutput, HarnessLogin, useHarnessLogin } from "../components/HarnessLogin";
import type { AccountLoginProgress } from "../ds/harness-login";
import { Button } from "../ds/button";
import { Badge, Card, ErrorText, Section, StatusIcon } from "../ds/feedback";
import { usePersistentErrorToast } from "../ds/overlay";
import { Text } from "../ds/text";
import { CodeBlock, Item, ItemList } from "../ds/data";
import { FieldFrame, TextField } from "../ds/field";
import { Columns, Inline, Stack } from "../ds/layout";
import { EyeIcon, EyeOffIcon, RefreshIcon } from "../ds/icons";
import { Select } from "../ds/select";
import { NumberField, Segmented } from "../ds/values";
import { SidebarItem, SidebarSection } from "../shell/sidebar";
import { builtInThemes, themePrefs } from "../theme/themes";
import type { ThemePrefs } from "../theme/themes";
import { settingUrl } from "./NodeEditor";

type Snapshot<T> = { value: T; sha256: string };
type LoginProgress = Extract<LiveMessage, { type: "login.progress" }>;
type Progress = AccountLoginProgress;
type ExtraAccountRow = { key: string; name: string; logo: AiLogoName; detail?: ReactNode; state: string; actions?: ReactNode; children?: ReactNode };
type RowOverride = { detail?: ReactNode; state?: string; badge?: ReactNode; actions?: ReactNode };

const serviceLogos: Readonly<Record<string, AiLogoName>> = { github: "github", gitlab: "gitlab", bitbucket: "git", codecommit: "aws", git: "git", atlassian: "jira", linear: "linear" };
const noStates: Record<string, string> = {};

const sections: { id: string; title: string }[] = [
  { id: "you", title: "You" },
  { id: "accounts", title: "AI tools" },
  { id: "gitHosting", title: "Git hosting" },
  { id: "trackers", title: "Trackers" },
  { id: "projects", title: "Projects" },
  { id: "limits", title: "Limits" },
  { id: "appearance", title: "Appearance" },
  { id: "prerequisites", title: "Diagnostics" },
];

function useGlobalFile<T>(name: string, get: () => Promise<Snapshot<T>>, put: (body: { value: T; baseSha256: string }) => Promise<{ sha256: string }>, valid?: (value: T) => boolean) {
  const remote = useData(get, [], (message) => (message.type === "definition.changed" && message.path === name + ".json")
    || (message.type === "configuration.changed" && message.kind === name));
  return {
    ...useAutoSave(remote, put, valid),
    loadError: remote.error,
    loading: remote.loading,
  };
}

function details(parts: (string | null | undefined)[]): ReactNode {
  const shown: string[] = parts.filter((part): part is string => !!part);
  return shown.map((part, index) => <Fragment key={index}>
    {index > 0 ? " · " : null}
    <span>{part}</span>
  </Fragment>);
}

function codeCommitRegion(host: string): string | undefined {
  return host.match(/^git-codecommit(?:-fips)?\.([^.]+)\.amazonaws\.com(?:\.cn)?$/)?.[1];
}

function forgeDetail(account: ForgeAccount, note?: string): ReactNode {
  if (account.forge !== "codecommit") return details([account.user, account.host, note]);
  const name: string = account.user || account.awsProfile || "default";
  const profile: string | undefined = account.awsProfile && account.awsProfile !== name ? account.awsProfile : undefined;
  return details([name, profile, codeCommitRegion(account.host), note]);
}

function loginDetail(login: LoginView, name: string, status: HarnessStatus): ReactNode {
  const parts: (string | null | undefined)[] = [];
  if (login.email) parts.push(login.email, login.plan);
  if (login.providers?.length) parts.push(login.providers.join(", "));
  if (status.state === "no_models") {
    parts.push(login.providers !== undefined && login.providers.length === 0
      ? `Open ${name} and set up a model provider, then check again.`
      : `${name} offers no usable models. Add one there, then check again.`);
  } else if (status.state === "not_ready" && status.reason === "logged_out" && login.defaultDir) {
    parts.push(`Log in with ${name} on this computer, then check again.`);
  } else if (status.state === "not_ready" && status.reason === "error") {
    parts.push("The model check failed. Retry.");
  } else if (status.state === "not_ready" && status.reason === "unknown") {
    parts.push("The account could not be verified. Check again.");
  }
  return details(parts);
}

function canLogInTool(state: string, checking: boolean): boolean {
  return !checking && (state === "logged_out" || state === "unknown");
}

function ComingSoonTools() {
  return <ItemList label="Coming soon">
    {harnesses.filter(({ supported }) => !supported).map((harness) => (
      <AccountRow key={harness.id} name={harness.name} detail="Not supported yet." state="coming_soon" logo={harnessLogo(harness.id)} muted actions={null} />
    ))}
  </ItemList>;
}

function AccountRow({ name, detail, state, status, badge, actions, logo, muted, enabled, switchLabel, onEnabledChange, toggleDisabled, children }: {
  name: string; detail?: ReactNode; state?: string; status?: HarnessStatus; badge?: ReactNode; actions: ReactNode; logo?: AiLogoName | null; muted?: boolean;
  enabled?: boolean; switchLabel?: string; onEnabledChange?(enabled: boolean): void; toggleDisabled?: boolean; children?: ReactNode;
}) {
  const stateBadge: ReactNode = status ? <HarnessStatusBadge status={status} /> : <AccountStateBadge state={state ?? null} />;
  return <AccountRowView name={name} detail={detail} badges={<>{stateBadge}{badge}</>} actions={actions} logo={logo} muted={muted}
    enabled={enabled} switchLabel={switchLabel} onEnabledChange={onEnabledChange} toggleDisabled={toggleDisabled}>
    {children}
  </AccountRowView>;
}

function ModelLoginRow({ login, name, detail, checking, locked, enabled, switchLabel, onEnabledChange, toggleDisabled, onStarted, onChecked, onCheck }: {
  login: LoginView; name: string; detail: ReactNode; checking: boolean; locked: boolean; enabled: boolean; switchLabel: string;
  onEnabledChange(enabled: boolean): void; toggleDisabled: boolean; onStarted(): void; onChecked(): void; onCheck(): void;
}) {
  const flow = useHarnessLogin(login.id, onStarted, () => onChecked());
  const status: HarnessStatus = login.status;
  let action: ReactNode = null;
  if (enabled && !checking && status.state === "no_models") {
    action = <Button size="sm" disabled>No models available</Button>;
  } else if (enabled && !checking && status.state === "not_ready" && status.reason === "logged_out") {
    if (!login.defaultDir) {
      action = <Button size="sm" disabled={locked || login.running || flow.busy || flow.active}
        onClick={() => flow.begin(login.connector, name, login.id)}>Log in</Button>;
    }
  } else if (enabled && !checking && status.state === "not_ready") {
    action = <Button size="sm" disabled={locked || login.running} onClick={() => onCheck()}>
      {status.reason === "error" ? "Retry" : "Check again"}
    </Button>;
  }
  return <AccountRow name={name} logo={harnessLogo(login.connector)} detail={detail} state={enabled ? undefined : "disabled"} status={enabled ? status : undefined} muted={!enabled}
    enabled={enabled} switchLabel={switchLabel} onEnabledChange={onEnabledChange} toggleDisabled={toggleDisabled} actions={action}>
    <HarnessLogin flow={flow} state={login.state} running={login.running} disabled={locked} />
  </AccountRow>;
}

function MissingHarnessRow({ harness, detail, state, status, locked, canLogin, onChecked }: { harness: HarnessInfo; detail: string; state: string; status?: HarnessStatus; locked: boolean; canLogin: boolean; onChecked(): void }) {
  const flow = useHarnessLogin(undefined, undefined, () => onChecked());
  return <AccountRow name={harness.name} logo={harnessLogo(harness.id)} detail={detail} state={status ? undefined : state} status={status} actions={
    canLogin && <Button size="sm" disabled={locked || flow.busy || flow.active} onClick={() => flow.begin(harness.id, harness.name)}>Log in</Button>
  }>
    <HarnessLogin flow={flow} state={state} disabled={locked} />
  </AccountRow>;
}

function LoginControls({ id, title, description, actions, children, accounts, states = noStates, kind = "model", hideMissing = false, hideAccount, extra, rowOverrides, refresh, onStateChange, onLoginComplete, pendingTracker, onPendingDismiss, onEnabledChange, toggleDisabled = false }: {
  id: string; title: string; description?: ReactNode; actions?: ReactNode; children?: ReactNode;
  accounts: Account[]; states?: Record<string, string>; kind?: "model" | "tool"; hideMissing?: boolean;
  hideAccount?(account: Account): boolean; extra?: ExtraAccountRow[];
  rowOverrides?: Record<string, RowOverride>; refresh?(): Promise<unknown> | void; onStateChange?(id: string, state: string): void; onLoginComplete?(id: string): void;
  pendingTracker?: { account: ServiceAccount; loginId: string }; onPendingDismiss?(): void;
  onEnabledChange?(account: Account, enabled: boolean): void; toggleDisabled?: boolean;
}) {
  const connected: boolean = useConnected();
  const logins = useData(() => kind === "model" ? call("listLogins") : Promise.resolve([]), [kind],
    (message) => kind === "model" && ((message.type === "login.progress" && message.done) || (message.type === "configuration.changed" && ["settings", "accounts"].includes(message.kind))));
  const setup = useData(() => kind === "model" ? call("getSetup") : Promise.resolve(null), [kind],
    (message) => kind === "model" && ((message.type === "login.progress" && message.done)
      || (message.type === "configuration.changed" && message.kind === "accounts")
      || message.type === "accounts.discovery_changed"));
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [toolRuns, setToolRuns] = useState<Record<string, string>>({});
  const [toolStates, setToolStates] = useState<Record<string, string>>({});
  const [checking, setChecking] = useState<Set<string>>(new Set());
  const [pendingModels, setPendingModels] = useState<Set<string>>(new Set());
  const [pendingTools, setPendingTools] = useState<Set<string>>(new Set());
  const checkedRuns = useRef<Set<string>>(new Set());
  useEffect(() => {
    setPendingTools((old) => old.size ? new Set() : old);
  }, [states]);
  useEffect(() => {
    setPendingModels((old) => old.size ? new Set() : old);
  }, [logins.data, states]);
  const changeEnabled = (account: Account, enabled: boolean): void => {
    if (account.kind === "model") {
      setPendingModels((old) => {
        const next = new Set(old);
        if (enabled) next.add(account.id);
        else next.delete(account.id);
        return next;
      });
    } else {
      setPendingTools((old) => {
        const next = new Set(old);
        if (enabled) next.add(account.id);
        else next.delete(account.id);
        return next;
      });
    }
    onEnabledChange?.(account, enabled);
  };
  useEffect(() => {
    for (const [account, loginId] of Object.entries(toolRuns)) {
      if (!progress[loginId]?.done || checkedRuns.current.has(loginId)) continue;
      checkedRuns.current.add(loginId);
      void call("recheckAccount", { params: { id: account } }).then(({ state }) => {
        setToolStates((old) => ({ ...old, [account]: state }));
        onStateChange?.(account, state);
      }, () => undefined).finally(() => onLoginComplete?.(account));
    }
  }, [progress, toolRuns]);
  useLive((message): void => {
    if (message.type !== "login.progress") return;
    const event: LoginProgress = message;
    setProgress((previous) => {
      const old: Progress | undefined = previous[event.loginId];
      return { ...previous, [event.loginId]: {
        lines: [...(old?.done ? [] : old?.lines ?? []), event.text].slice(-200),
        url: (old?.done ? null : old?.url) ?? event.url,
        done: event.done,
      } };
    });
  }, []);
  const start = useAction(async (account: Account) => {
    const loginId: string = `tool:${account.id}`;
    checkedRuns.current.delete(loginId);
    setProgress((old) => ({ ...old, [loginId]: { lines: [], url: null, done: false } }));
    const result = await call("startAccountLogin", { params: { id: account.id } });
    setToolRuns((old) => ({ ...old, [account.id]: result.loginId }));
    logins.reload();
  });
  const recheck = useAction(async (id: string, isModel: boolean) => {
    setChecking((old) => new Set(old).add(id));
    try {
      if (isModel) {
        await call("recheckLogin", { params: { id } });
        logins.reload();
      } else {
        const { state } = await call("recheckAccount", { params: { id } });
        setToolStates((old) => ({ ...old, [id]: state }));
        onStateChange?.(id, state);
      }
    } finally {
      setChecking((old) => { const next = new Set(old); next.delete(id); return next; });
    }
  });
  const visible = accounts.filter((account) => kind === "model" ? account.kind === "model" : account.kind !== "model");
  const installed: Set<string> | undefined = setup.data
    ? new Set(setup.data.harnesses.filter((harness) => harness.installed).map((harness) => harness.connector))
    : undefined;
  const shown: Account[] = (hideAccount ? visible.filter((account) => !hideAccount(account)) : visible)
    .filter((account) => account.kind !== "model" || !!installed?.has(account.connector));
  const enabledAccounts = visible.filter(accountEnabled);
  const accountOf = (id: string): Account | undefined => visible.find((account) => account.id === id);
  const missingHarnesses: HarnessInfo[] = kind === "model"
    ? harnesses.filter((harness) => harness.supported && !!installed?.has(harness.id)
      && !visible.some((account) => account.kind === "model" && account.connector === harness.id))
    : [];
  const shownMissing: HarnessInfo[] = hideMissing ? [] : missingHarnesses;
  const modelLogins = (logins.data ?? []).filter((login) =>
    shown.some((account) => account.kind === "model" && account.id === login.account));
  const loginRunning = (id: string, running: boolean = false): boolean => progress[id] ? !progress[id].done : running;
  const locked: boolean = !connected || start.busy;
  const targets: [id: string, isModel: boolean][] = kind === "model"
    ? modelLogins.filter((login) => {
      const account = accountOf(login.account);
      return !!account && accountEnabled(account) && !loginRunning(login.id, login.running)
        && !pendingModels.has(login.account);
    }).map((login) => [login.id, true])
    : enabledAccounts.filter(({ id }) => !loginRunning(toolRuns[id] ?? `tool:${id}`) && !pendingTools.has(id)).map(({ id }): [string, boolean] => [id, false]);
  const available: [string, boolean][] = targets.filter(([id]) => !checking.has(id));
  const checkPanel = useAction(async () => {
    await Promise.all([...available.map(([id, isModel]) => recheck.run(id, isModel)), ...(refresh ? [refresh()] : [])]);
  });
  const checkButton: ReactNode = <Button size="sm" icon={<RefreshIcon />} loading={checkPanel.busy}
    disabled={locked || checkPanel.busy || (!available.length && !refresh)} onClick={() => void checkPanel.run()}>Check</Button>;
  const rows: ReactNode = <>
    <ErrorText error={start.error ?? recheck.error ?? logins.error ?? setup.error} />
    {!!(shown.length || extra?.length || shownMissing.length || pendingTracker) && <ItemList>
      {pendingTracker && (() => {
        const pendingProgress: Progress | undefined = progress[pendingTracker.loginId];
        return <AccountRow key={`pending:${pendingTracker.loginId}`} name={pendingTracker.account.tool === "atlassian" ? "Jira" : pendingTracker.account.service} logo={serviceLogos[pendingTracker.account.tool]} detail={pendingProgress?.done ? "Sign-in finished." : "Signing in…"}
          state={pendingProgress?.done ? "logged_out" : "unchecked"}
          actions={pendingProgress?.done ? <Button size="sm" variant="ghost" onClick={onPendingDismiss}>Dismiss</Button> : null}>
          {pendingProgress && <AccountLoginOutput id={pendingTracker.loginId} progress={pendingProgress} running={false} />}
        </AccountRow>;
      })()}
      {shown.map((account) => {
        if (account.kind === "model") {
          const name: string = harnessName(account, accounts);
          const enabled: boolean = accountEnabled(account);
          const items = modelLogins.filter((login) => login.account === account.id);
          if (!items.length && !logins.loading && hideMissing) return null;
          if (!items.length) return <AccountRow key={account.id} name={name} logo={harnessLogo(account.connector)} detail={logins.loading ? "Loading…" : "No login found."} state={enabled ? "unknown" : "disabled"} actions={null}
            enabled={enabled} switchLabel={`Enable ${name}`} onEnabledChange={(next) => changeEnabled(account, next)} toggleDisabled={toggleDisabled} muted={!enabled} />;
          return items.map((login) => {
            const detail: ReactNode = enabled ? loginDetail(login, name, login.status) : login.email ? details([login.email]) : "";
            return <ModelLoginRow key={login.id} login={login} name={name} detail={detail}
              checking={checking.has(login.id) || pendingModels.has(account.id)} locked={locked}
              enabled={enabled} switchLabel={`Enable ${name}`} onEnabledChange={(next) => changeEnabled(account, next)} toggleDisabled={toggleDisabled}
              onStarted={() => logins.reload()} onChecked={() => { logins.reload(); setup.reload(); }}
              onCheck={() => void recheck.run(login.id, true)} />;
          });
        }
        const id: string | undefined = toolRuns[account.id];
        const output: Progress | undefined = id ? progress[id] : undefined;
        const busy: boolean = !!id && !output?.done;
        const override: RowOverride | undefined = rowOverrides?.[account.id];
        const state: string = override?.state ?? toolStates[account.id] ?? states[account.id] ?? "not_checked";
        const enabled: boolean = accountEnabled(account);
        const name: string = account.kind === "forge" ? forgeServices[account.forge].label : account.tool === "atlassian" ? "Jira" : account.service;
        const switchName: string = account.kind === "forge" ? [forgeServices[account.forge].label, account.user].filter(Boolean).join(" · ") : name;
        const isChecking: boolean = checking.has(account.id) || pendingTools.has(account.id);
        return <AccountRow key={account.id} logo={serviceLogos[account.kind === "forge" ? account.forge : account.tool]}
          name={name}
          detail={override?.detail ?? (account.kind === "forge"
            ? forgeDetail(account, account.forge === "bitbucket" && state !== "logged_in"
              ? "Add an app password or API token to your Git credential helper for bitbucket.org, then Check."
              : undefined)
            : account.tool === "atlassian" ? details([account.site]) : details([account.user]))}
          state={enabled ? state : "disabled"} badge={enabled ? override?.badge : undefined} muted={!enabled}
          enabled={enabled} switchLabel={`Enable ${switchName}`} onEnabledChange={(next) => changeEnabled(account, next)} toggleDisabled={toggleDisabled}
          actions={<>
            {enabled && (account.tool === "gh" || account.tool === "glab" || account.tool === "atlassian" || account.tool === "linear") && canLogInTool(state, isChecking) &&
              <Button size="sm" disabled={locked || busy} onClick={() => void start.run(account)}>Log in</Button>}
            {enabled && override?.actions}
          </>}>
          {id && <AccountLoginOutput id={id} progress={output} running={!output?.done && account.tool !== "atlassian" && account.tool !== "linear"} />}
        </AccountRow>;
      })}
      {shownMissing.map((harness) => {
        const state = setup.data?.harnesses.find((item) => item.connector === harness.id);
        if (!state) return null;
        const models: boolean = state.loginCheck === "models";
        const detail: string = models ? `Log in or set up a model provider in ${harness.name}, then check again.`
          : `Log in with ${harness.name}, then check again.`;
        return <MissingHarnessRow key={`harness:${harness.id}`} harness={harness} detail={detail} state="unknown"
          status={{ state: "not_ready", reason: "unchecked" }} locked={locked} canLogin={!state.loggedIn}
          onChecked={() => { logins.reload(); setup.reload(); }} />;
      })}
      {extra?.map((row) => <AccountRow key={row.key} name={row.name} logo={row.logo} detail={row.detail} state={row.state} actions={row.actions}>
        {row.children}
      </AccountRow>)}
    </ItemList>}
    {children}
  </>;
  return <Section id={id} title={title} description={description} plain><Card footer={<>{actions}{checkButton}</>}>{rows}</Card></Section>;
}

function UnavailableButton({ shown, onToggle }: { shown: boolean; onToggle(): void }) {
  return <Button size="sm" icon={shown ? <EyeOffIcon /> : <EyeIcon />} aria-pressed={shown} onClick={onToggle}>
    {shown ? "Hide unavailable" : "Show unavailable"}
  </Button>;
}

export function Settings() {
  const connected: boolean = useConnected();
  const { search } = useLocation();
  const settings = useGlobalFile("settings", () => call("getSettings"), (body) => call("putSettings", { body }), (value) => SettingsSchema.safeParse(value).success);
  const accounts = useGlobalFile("accounts", () => call("getAccounts"), (body) => call("putAccounts", { body }));
  const storedStates = useData(() => call("getAccountStates"), [], (message) => message.type === "accounts.states_changed");
  const jira = useData(() => call("getActiveJira"), []);
  const status = useData(() => call("getStatus"), []);
  const [checks, setChecks] = useViewState<RouteResult<"checkPrerequisites"> | undefined>("settings.checks", undefined);
  const [trackerLogin, setTrackerLogin] = useState<{ account: ServiceAccount; loginId: string }>();
  const [trackerDone, setTrackerDone] = useState<string | null>(null);
  const [accountStates, setAccountStates] = useState<Record<string, string>>({});
  useEffect(() => {
    if (storedStates.data) setAccountStates((old) => ({ ...old, ...storedStates.data }));
  }, [storedStates.data]);
  const states: Record<string, string> = accountStates;
  const [trackerShowUnavailable, setTrackerShowUnavailable] = useViewState("settings.trackersShowUnavailable", false);
  const trackerAccounts: ServiceAccount[] = (accounts.value?.accounts ?? []).filter((account): account is ServiceAccount =>
    account.kind === "service" && (account.tool === "atlassian" || account.tool === "linear"));
  const jiraAccount: ServiceAccount | undefined = trackerAccounts.find(({ tool }) => tool === "atlassian");
  const linearTracker: ServiceAccount | undefined = trackerAccounts.find(({ tool }) => tool === "linear");
  const trackerForges: ForgeAccount[] = (accounts.value?.accounts ?? []).filter((account): account is ForgeAccount =>
    account.kind === "forge" && (account.forge === "github" || account.forge === "gitlab"));
  const jiraState: string | undefined = jiraAccount ? states[jiraAccount.id] : undefined;
  const jiraFallback: boolean = !!jiraAccount && !!jira.data && (jiraState === "logged_out" || jiraState === "unknown");
  const visibleTrackers: Account[] = [...trackerForges, ...trackerAccounts];
  const startTracker = useAction(async (server: "atlassian" | "linear") => {
    const account: ServiceAccount = server === "atlassian" ? atlassianAccount : linearAccount;
    const result = await call("startTrackerLogin", { params: { server } });
    setTrackerDone(null);
    setTrackerLogin({ account, loginId: result.loginId });
  });
  useLive((message): void => {
    if (message.type === "login.progress" && trackerLogin && message.loginId === trackerLogin.loginId && message.done) setTrackerDone(message.loginId);
  }, [trackerLogin]);
  useEffect(() => {
    if (!trackerLogin || trackerDone !== trackerLogin.loginId) return;
    const account = accounts.value?.accounts.find((entry) => entry.kind === "service" && entry.tool === trackerLogin.account.tool);
    if (!account || states[account.id] !== "logged_in") return;
    setTrackerLogin(undefined);
    setTrackerDone(null);
    void call("discoverAccounts").catch(() => undefined);
  }, [accounts.value, states, trackerDone, trackerLogin]);
  const trackerRows: Record<string, RowOverride> = Object.fromEntries([
    ...trackerForges.map((account) => [account.id, { detail: forgeDetail(account, "From Git hosting"), ...(states[account.id] ? { state: states[account.id] } : {}) }]),
    ...trackerAccounts.map((account) => [account.id, {
      detail: account.tool === "atlassian" && jiraFallback && account.id === jiraAccount?.id && jira.data
        ? details([jira.data.account.user, jira.data.site])
        : account.tool === "atlassian" ? details([account.site]) : details([account.user]),
      ...(states[account.id] ? { state: states[account.id] } : {}),
      ...(states[account.id] === "logged_in" ? { badge: <Badge tone="accent">MCP</Badge> } : {}),
      ...(account.tool === "atlassian" && jiraFallback && account.id === jiraAccount?.id
        ? { actions: <Button size="sm" disabled={!connected || startTracker.busy || !!trackerLogin} onClick={() => void startTracker.run("atlassian")}>Connect MCP</Button> }
        : {}),
    }]),
  ]);
  const forgeRows: Record<string, RowOverride> = Object.fromEntries(trackerForges.flatMap((account) => states[account.id] ? [[account.id, { state: states[account.id] }]] : []));
  const jiraCli = jira.data
    ? { key: "jira-cli", name: "Jira", logo: "jira" as const, detail: details([jira.data.account.user, jira.data.site]), state: "logged_in",
      actions: <Button size="sm" disabled={!connected || startTracker.busy || !!trackerLogin} onClick={() => void startTracker.run("atlassian")}>Connect MCP</Button> }
    : undefined;
  const extras: ExtraAccountRow[] = [
    ...(!jiraAccount && jira.data ? (jiraCli ? [jiraCli] : []) : []),
    ...(!jiraAccount && !jira.data && trackerShowUnavailable ? [{
      key: "jira-unavailable", name: "Jira", logo: "jira" as const, detail: "Log in with Jira or connect Atlassian MCP.", state: "logged_out",
      actions: <Button size="sm" disabled={!connected || startTracker.busy || !!trackerLogin} onClick={() => void startTracker.run("atlassian")}>Log in</Button>,
    }] : []),
    ...(!linearTracker && trackerShowUnavailable ? [{
      key: "linear-unavailable", name: "Linear", logo: "linear" as const, detail: "Log in with Linear to search and read issues.", state: "logged_out",
      actions: <Button size="sm" disabled={!connected || startTracker.busy || !!trackerLogin} onClick={() => void startTracker.run("linear")}>Log in</Button>,
    }] : []),
    ...(!trackerForges.some(({ forge }) => forge === "github") && trackerShowUnavailable ? [{
      key: "github-unavailable", name: "GitHub", logo: "github" as const, detail: "Log in to GitHub from a project that uses it.", state: "logged_out",
    }] : []),
    ...(!trackerForges.some(({ forge }) => forge === "gitlab") && trackerShowUnavailable ? [{
      key: "gitlab-unavailable", name: "GitLab", logo: "gitlab" as const, detail: "Log in to GitLab from a project that uses it.", state: "logged_out",
    }] : []),
  ];
  const sectionId = new URLSearchParams(search).get("section");
  const [showUnavailable, setShowUnavailable] = useViewState("settings.showUnavailable", false);
  const [forgeShowUnavailable, setForgeShowUnavailable] = useViewState("settings.forgeShowUnavailable", false);
  const [active, setActive] = useViewState("settings.active", sections.find(({ id }) => id === sectionId)?.id ?? sections[0]!.id);
  const check = useAction(async () => setChecks(await call("checkPrerequisites")));
  const toggleAccount = (account: Account, enabled: boolean): void => {
    accounts.update((value) => ({ accounts: value.accounts.map((entry) => entry.id === account.id ? { ...entry, enabled } : entry) }));
  };
  const value: SettingsValue | undefined = settings.value;
  const problems = value ? SettingsSchema.safeParse(value).error?.issues : undefined;
  const saveError: string = [
    ...(problems ?? []).map((issue) => `${issue.path.join(".")}: ${issue.message}`),
    settings.error,
  ].filter(Boolean).join("\n");
  usePersistentErrorToast("Settings not saved", saveError || null);
  const update = settings.update;
  const prefs: ThemePrefs = themePrefs(value?.ui);
  const forgeAccounts: ForgeAccount[] = (accounts.value?.accounts ?? []).filter((account): account is ForgeAccount => account.kind === "forge");
  const workingForges: ForgeAccount[] = forgeAccounts.filter((account) => states[account.id] === "logged_in");
  const hideForge = (account: Account): boolean => !forgeShowUnavailable && accountEnabled(account) && states[account.id] !== "logged_in";

  const go = (id: string): void => {
    setActive(id);
    scrollToSection(id, "smooth");
  };

  return <Page title="Settings" width={pageWidth} scrollTo={sectionId} scrollReady={!settings.loading && !accounts.loading}>
    <SidebarSection title="Settings" label="Settings sections">
      {sections.map((section) => <SidebarItem key={section.id} active={active === section.id} onClick={() => go(section.id)}>{section.title}</SidebarItem>)}
    </SidebarSection>
    <div>
      <Stack gap="panel">
        {value && <Section id="you" title="You" description="How the Assistant and the Project Managers call you.">
          <TextField label="Your name" value={value.user.name ?? ""} disabled={!connected}            onValueChange={(name) => update({ ...value, user: { name: name.trim() ? name : null } })} />
        </Section>}
        <ErrorText error={accounts.error ?? accounts.loadError ?? storedStates.error} />
            <LoginControls id="accounts" title="AI tools" description="The accounts that run agents and chats." accounts={accounts.value?.accounts ?? []} states={states} hideMissing={!showUnavailable}
              onEnabledChange={toggleAccount} toggleDisabled={!connected || accounts.saving}
              actions={<UnavailableButton shown={showUnavailable} onToggle={() => setShowUnavailable(!showUnavailable)} />}>
              {!showUnavailable && !accounts.value?.accounts.some(({ kind }) => kind === "model") && accounts.value &&
                <Text tone="muted">No AI tools yet. The ones you log in to on this computer show up here on their own.</Text>}
              {showUnavailable && <ComingSoonTools />}
            </LoginControls>
            <LoginControls id="gitHosting" title="Git hosting" description="The accounts used to push branches and open pull requests." accounts={forgeAccounts} states={states} kind="tool"
              hideAccount={hideForge} rowOverrides={forgeRows}
              onEnabledChange={toggleAccount} toggleDisabled={!connected || accounts.saving}
              onStateChange={(id, state) => setAccountStates((old) => ({ ...old, [id]: state }))}
              onLoginComplete={() => void call("discoverAccounts").catch(() => undefined)}
              actions={<UnavailableButton shown={forgeShowUnavailable} onToggle={() => setForgeShowUnavailable(!forgeShowUnavailable)} />}>
              {!forgeAccounts.length && accounts.value &&
                <Text tone="muted">Log in to a Git host on this computer, or start a project and use its Log in; accounts show up here on their own.</Text>}
              {!!forgeAccounts.length && !workingForges.length && !forgeShowUnavailable && !storedStates.loading &&
                <Text tone="muted">No working Git hosting account. Show unavailable lists the accounts found on this computer; a project's page offers the login for its repository's host.</Text>}
            </LoginControls>
            <LoginControls id="trackers" title="Trackers" description="The accounts used to read and update tickets." accounts={visibleTrackers} states={states} kind="tool" pendingTracker={trackerLogin}
              onEnabledChange={toggleAccount} toggleDisabled={!connected || accounts.saving}
              onPendingDismiss={() => { setTrackerLogin(undefined); setTrackerDone(null); startTracker.clear(); }}
              refresh={async () => { await call("discoverAccounts"); await jira.reload(); }}
              onStateChange={(id, state) => setAccountStates((old) => ({ ...old, [id]: state }))}
              onLoginComplete={() => void call("discoverAccounts").catch(() => undefined)}
              rowOverrides={trackerRows} extra={extras}
              actions={<UnavailableButton shown={trackerShowUnavailable} onToggle={() => setTrackerShowUnavailable(!trackerShowUnavailable)} />}>
              <ErrorText error={jira.error ?? startTracker.error} />
              {!visibleTrackers.length && !extras.length && accounts.value && !jira.loading &&
                <Text tone="muted">No tracker accounts yet. Log in to GitHub, GitLab, Jira or Linear on this computer; they show up here on their own. Use Show unavailable to see every provider.</Text>}
            </LoginControls>

        <ErrorText error={settings.loadError} />
        {value && <>

          <Section id="projects" title="Projects" description="Where the code of new projects goes.">
            <TextField label="Projects folder" mono value={value.projectsFolder} disabled={!connected}
              description="A new project's folder starts as this folder plus the project name."
              onValueChange={(projectsFolder) => update({ ...value, projectsFolder })}
              action={<Button disabled={!connected} onClick={() => void window.pecore.pickFolder().then((picked) => picked && update({ ...value, projectsFolder: picked }))}>Choose…</Button>} />
          </Section>

          <Section id="limits" title="Limits" description={`How much ${appName} runs at the same time.`}>
            <Columns>
              <NumberField label="Concurrent jobs" fullWidth value={Math.min(value.limits.jobs, maxJobLimit(navigator.hardwareConcurrency))} min={1} max={maxJobLimit(navigator.hardwareConcurrency)} onValueChange={(jobs) => update({ ...value, limits: { ...value.limits, jobs: jobs ?? 0 } })} />
              <NumberField label="Concurrent agents" fullWidth value={value.limits.agents} min={1} onValueChange={(agents) => update({ ...value, limits: { ...value.limits, agents: agents ?? 0 } })} />
              <NumberField label="Minimum free disk" fullWidth unit="GB" value={value.minFreeDiskGb} min={0} step={0.5} onValueChange={(gb) => update({ ...value, minFreeDiskGb: gb ?? 0 })} />
              <div id="pullRequestCheckSec">
                <NumberField label="Pull request check interval" fullWidth unit="min" value={value.pullRequestCheckSec / 60} min={1} onValueChange={(minutes) => update({ ...value, pullRequestCheckSec: (minutes ?? 0) * 60 })} description={`How often ${appName} checks the state of pull requests opened by jobs.`} />
              </div>
              <NumberField label="Jobs waiting for merge" fullWidth value={value.jobsWaitingForMerge} min={1} onValueChange={(count) => update({ ...value, jobsWaitingForMerge: count ?? 1 })} description="Jobs with an open pull request. The next job waits before opening another." />
              <div id="servicesRuntime">
                <Select label="Services runtime" value={value.servicesRuntime ?? "none"}
                  onValueChange={(runtime) => update({ ...value, servicesRuntime: (runtime && runtime !== "none" ? runtime : null) as SettingsValue["servicesRuntime"] })}
                  options={[{ value: "none", label: "None" }, ...["docker", "podman", "colima", "orbstack"].map((r) => ({ value: r, label: r }))]} />
              </div>
            </Columns>
          </Section>

          <Section id="appearance" title="Appearance" description={`The look of ${appName} in light and dark mode.`}>
            <FieldFrame label="Mode">
              <Segmented label="Mode" value={prefs.mode}
                onValueChange={(mode) => update({ ...value, ui: { ...value.ui, mode, theme: prefs.theme } })}
                options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
            </FieldFrame>
            <Select label="Theme" value={prefs.theme}
              onValueChange={(theme) => theme && update({ ...value, ui: { ...value.ui, theme } })}
              options={builtInThemes} />
          </Section>
        </>}

        <Section id="prerequisites" title="Diagnostics" description={`Checks that the tools ${appName} needs are installed and that your ${appName} data folder is private to you.`}>
            <Inline>
              <Button loading={check.busy} disabled={!connected} onClick={() => void check.run()}>Recheck prerequisites</Button>
              <Button disabled={!connected || status.loading} onClick={status.reload}>Recheck permissions</Button>
            </Inline>
            <ErrorText error={check.error ?? status.error} />
            {(!!checks?.length || status.data) && <ItemList label="Checks">
              {checks?.map((item) => <Item key={item.tool} leading={<StatusIcon ok={item.ok} />}
                title={<>{item.tool}{item.version && " " + item.version}</>} detail={item.ok ? "Ready" : undefined}
                actions={item.setting && connected && <Link to={settingUrl(item.setting)}>Open setting</Link>}>
                {!item.ok && <ErrorText error={item.problem ?? "Check failed."} />}
              </Item>)}
              {status.data?.homeFindings.length === 0 && <Item leading={<StatusIcon ok />} title="Data folder" detail={`Only you can read your ${appName} data folder.`} />}
              {status.data?.homeFindings.map((finding) => <Item key={finding.path} leading={<StatusIcon ok={false} />}
                title={`${finding.path} can be read by other users.`}>
                <CodeBlock>{finding.fix.join(" ")}</CodeBlock>
              </Item>)}
            </ItemList>}
        </Section>
      </Stack>
    </div>
  </Page>;
}
