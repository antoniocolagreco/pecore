import { Fragment, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { appName, accountEnabled, atlassianAccount, ForgeAccount, forgeServices, harnessLogo, harnesses, linearAccount, Settings as SettingsSchema } from "@pecore/schemas";
import type { AiLogo as AiLogoName, ServiceAccount } from "@pecore/schemas";
import type { Account, HarnessInfo, LiveMessage, LoginView, RouteResult, Settings as SettingsValue } from "@pecore/schemas";
import { call } from "../api/client";
import { useAction, useAutoSave, useData } from "../api/hooks";
import { useConnected, useLive } from "../api/live";
import { ErrorText, Page, pageWidth, ui } from "../components/ui";
import { scrollToSection } from "../components/usePageScroll";
import { useViewState } from "../components/useViewState";
import { AiLogo } from "../components/AiLogo";
import { harnessName } from "../components/AgentFields";
import { AccountLoginOutput, HarnessLogin, useHarnessLogin } from "../components/HarnessLogin";
import type { AccountLoginProgress } from "../components/HarnessLogin";
import { Button, IconButton } from "../ds/button";
import { Switch } from "../ds/choice";
import { Alert, Badge, Card, Section } from "../ds/feedback";
import { FieldLabel, TextField } from "../ds/field";
import { CheckCircleIcon, AlertIcon, EyeIcon, EyeOffIcon, PencilIcon, RefreshIcon } from "../ds/icons";
import { Dialog } from "../ds/overlay";
import { Select } from "../ds/select";
import { NumberField, Segmented } from "../ds/values";
import { SidebarItem, SidebarSection } from "../shell/sidebar";
import { builtInThemes, themePrefs } from "../theme/themes";
import type { ThemePrefs } from "../theme/themes";
import { settingUrl } from "./NodeEditor";
import s from "./Settings.module.css";

type Snapshot<T> = { value: T; sha256: string };
type LoginProgress = Extract<LiveMessage, { type: "login.progress" }>;
type Progress = AccountLoginProgress;
type ExtraAccountRow = { key: string; name: string; logo: AiLogoName; detail?: ReactNode; state: string; checking?: boolean; actions?: ReactNode; children?: ReactNode };
type RowOverride = { detail?: ReactNode; state?: string; badge?: ReactNode; actions?: ReactNode };

const serviceLogos: Readonly<Record<string, AiLogoName>> = { github: "github", gitlab: "gitlab", codecommit: "aws", git: "git", atlassian: "jira", linear: "linear" };
const noStates: Record<string, string> = {};

const sections: { id: string; title: string }[] = [
  { id: "you", title: "You" },
  { id: "accounts", title: "AI tools" },
  { id: "gitHosting", title: "Git hosting" },
  { id: "trackers", title: "Trackers" },
  { id: "projects", title: "Projects" },
  { id: "limits", title: "Limits" },
  { id: "protectedMode", title: "Protected mode" },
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

function Issues({ issues }: { issues: { path: PropertyKey[]; message: string }[] | undefined }) {
  return <>{issues?.map((issue, index) => <ErrorText key={index} error={issue.path.join(".") + ": " + issue.message} />)}</>;
}

const stateText: Record<string, string> = { logged_out: "Logged out", not_installed: "Not installed", no_models: "No models", error: "Error", unknown: "Unknown", coming_soon: "Coming soon" };

type DetailPart = string | { text: string; mono: true };

function details(parts: (DetailPart | null | undefined | false)[]): ReactNode {
  const shown: DetailPart[] = parts.filter((part): part is DetailPart => !!part);
  return shown.map((part, index) => <Fragment key={index}>
    {index > 0 ? " · " : null}
    {typeof part === "string" ? <span>{part}</span> : <span className={s.mono}>{part.text}</span>}
  </Fragment>);
}

function mono(text: string | null | undefined): { text: string; mono: true } | undefined {
  return text ? { text, mono: true } : undefined;
}

function codeCommitRegion(host: string): string | undefined {
  return host.match(/^git-codecommit(?:-fips)?\.([^.]+)\.amazonaws\.com(?:\.cn)?$/)?.[1];
}

function forgeDetail(account: ForgeAccount, note?: string): ReactNode {
  if (account.forge !== "codecommit") return details([mono(account.user), mono(account.host), note]);
  const name: string = account.user || account.awsProfile || "default";
  const profile: string | undefined = account.awsProfile && account.awsProfile !== name ? account.awsProfile : undefined;
  return details([mono(name), mono(profile), mono(codeCommitRegion(account.host)), note]);
}

function loginDetail(login: LoginView, name: string, state: string): ReactNode {
  const parts: (DetailPart | null | undefined)[] = [];
  if (login.email) parts.push(mono(login.email), login.plan);
  else if (login.providers?.length) parts.push(login.providers.join(", "));
  else if (state === "no_models") parts.push(`Open ${name} and set up a model provider, then check again.`);
  else if (state === "logged_out" && login.defaultDir) parts.push(`Log in with ${name} on this computer, then check again.`);
  return details(parts);
}

function stateBadge(state: string): ReactNode {
  if (state === "disabled") return <Badge>Disabled</Badge>;
  if (state === "unchecked" || state === "not_checked") return <Badge>Not checked</Badge>;
  if (state === "logged_in") return <span className={s.statusDot} role="img" aria-label="Logged in" title="Logged in" />;
  const text: string = stateText[state] ?? state;
  if (state === "logged_out" || state === "error" || state === "no_models") return <Badge tone="danger" dot>{text}</Badge>;
  return <Badge>{text}</Badge>;
}

function canLogIn(state: string, checking: boolean): boolean {
  return !checking && (state === "logged_out" || state === "no_models");
}

function initials(name: string): string {
  return name.split(/[\s·-]+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join("");
}

function ComingSoonTools() {
  return <ul className={s.rows} aria-label="Coming soon">
    {harnesses.filter(({ supported }) => !supported).map((harness) => (
      <AccountRow key={harness.id} name={harness.name} detail="Not supported yet." state="coming_soon" checking={false} logo={harnessLogo(harness.id)} muted actions={null} />
    ))}
  </ul>;
}

function AccountRow({ name, detail, state, checking, badge, actions, logo, muted, enabled, switchLabel, onEnabledChange, toggleDisabled, children }: {
  name: string; detail?: ReactNode; state: string; checking: boolean; badge?: ReactNode; actions: ReactNode; logo?: AiLogoName | null; muted?: boolean;
  enabled?: boolean; switchLabel?: string; onEnabledChange?(enabled: boolean): void; toggleDisabled?: boolean; children?: ReactNode;
}) {
  return <li className={[s.row, muted ? s.rowMuted : ""].join(" ")} aria-busy={checking || undefined}>
    <div className={s.rowMain}>
      <span className={s.avatar} aria-hidden>{logo ? <AiLogo logo={logo} size="md" /> : initials(name)}</span>
      <div className={s.rowText}>
        <span className={s.rowTitle}>
          <span className={s.rowName}>{name}</span>
          {badge}{stateBadge(state)}
        </span>
        {detail && <span className={s.rowDetail}>{detail}</span>}
      </div>
      {(actions || (enabled !== undefined && onEnabledChange && switchLabel)) && <div className={s.rowActions}>
        {actions}
        {enabled !== undefined && onEnabledChange && switchLabel &&
          <Switch label={<span className={s.visuallyHidden}>{switchLabel}</span>} checked={enabled} disabled={toggleDisabled} onCheckedChange={onEnabledChange} />}
      </div>}
    </div>
    {children && <div className={s.rowExtra}>{children}</div>}
  </li>;
}

function ModelLoginRow({ login, name, detail, state, checking, locked, enabled, switchLabel, onEnabledChange, toggleDisabled, onStarted, onChecked }: {
  login: LoginView; name: string; detail: ReactNode; state: string; checking: boolean; locked: boolean; enabled: boolean; switchLabel: string;
  onEnabledChange(enabled: boolean): void; toggleDisabled: boolean; onStarted(): void; onChecked(): void;
}) {
  const flow = useHarnessLogin(login.id, onStarted, () => onChecked());
  const canLogin: boolean = enabled && !login.defaultDir && canLogIn(state, checking);
  return <AccountRow name={name} logo={harnessLogo(login.connector)} detail={detail} state={enabled ? state : "disabled"} checking={checking} muted={!enabled}
    enabled={enabled} switchLabel={switchLabel} onEnabledChange={onEnabledChange} toggleDisabled={toggleDisabled} actions={
    canLogin && <Button size="sm" variant="primary" disabled={locked || login.running || flow.busy || flow.active}
      onClick={() => flow.begin(login.connector, name, login.id)}>Log in</Button>
  }>
    <HarnessLogin flow={flow} state={login.state} name={name} running={login.running} disabled={locked} />
  </AccountRow>;
}

function MissingHarnessRow({ harness, detail, state, checking, locked, canLogin, onChecked }: { harness: HarnessInfo; detail: string; state: string; checking: boolean; locked: boolean; canLogin: boolean; onChecked(): void }) {
  const flow = useHarnessLogin(undefined, undefined, () => onChecked());
  return <AccountRow name={harness.name} logo={harnessLogo(harness.id)} detail={detail} state={state} checking={checking} actions={
    canLogin && <Button size="sm" variant="primary" disabled={locked || flow.busy || flow.active} onClick={() => flow.begin(harness.id, harness.name)}>Log in</Button>
  }>
    <HarnessLogin flow={flow} state={state} name={harness.name} disabled={locked} />
  </AccountRow>;
}

function LoginControls({ id, title, description, actions, children, accounts, states = noStates, protectedMode = false, kind = "model", hideMissing = false, hideAccount, onEdit, extra, rowOverrides, refresh, onStateChange, onLoginComplete, pendingTracker, onPendingDismiss, onEnabledChange, toggleDisabled = false }: {
  id: string; title: string; description?: ReactNode; actions?: ReactNode; children?: ReactNode;
  accounts: Account[]; states?: Record<string, string>; protectedMode?: boolean; kind?: "model" | "tool"; hideMissing?: boolean;
  hideAccount?(account: Account): boolean; onEdit?(account: ForgeAccount): void; extra?: ExtraAccountRow[];
  rowOverrides?: Record<string, RowOverride>; refresh?(): Promise<unknown> | void; onStateChange?(id: string, state: string): void; onLoginComplete?(id: string): void;
  pendingTracker?: { account: ServiceAccount; loginId: string }; onPendingDismiss?(): void;
  onEnabledChange?(account: Account, enabled: boolean): void; toggleDisabled?: boolean;
}) {
  const connected: boolean = useConnected();
  const logins = useData(() => kind === "model" ? call("listLogins") : Promise.resolve([]), [kind, protectedMode],
    (message) => kind === "model" && ((message.type === "login.progress" && message.done) || (message.type === "configuration.changed" && ["settings", "accounts"].includes(message.kind))));
  const setup = useData(() => kind === "model" ? call("getSetup") : Promise.resolve(null), [kind, protectedMode],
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
  const shown: Account[] = hideAccount ? visible.filter((account) => !hideAccount(account)) : visible;
  const enabledAccounts = visible.filter(accountEnabled);
  const accountOf = (id: string): Account | undefined => visible.find((account) => account.id === id);
  const missingHarnesses: HarnessInfo[] = kind === "model"
    ? harnesses.filter((harness) => harness.supported && !visible.some((account) => account.kind === "model" && account.connector === harness.id))
    : [];
  const shownMissing: HarnessInfo[] = hideMissing ? [] : missingHarnesses;
  const modelLogins = (logins.data ?? []).filter((login) => (login.osUser === "pecore-agent") === protectedMode
    && visible.some((account) => account.kind === "model" && account.id === login.account));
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
    {!!(shown.length || extra?.length || shownMissing.length || pendingTracker) && <ul className={s.rows}>
      {pendingTracker && (() => {
        const pendingProgress: Progress | undefined = progress[pendingTracker.loginId];
        return <AccountRow key={`pending:${pendingTracker.loginId}`} name={pendingTracker.account.tool === "atlassian" ? "Jira" : pendingTracker.account.service} logo={serviceLogos[pendingTracker.account.tool]} detail={pendingProgress?.done ? "Sign-in finished." : "Signing in…"}
          state={pendingProgress?.done ? "logged_out" : "unchecked"} checking={!pendingProgress?.done}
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
          if (!items.length) return <AccountRow key={account.id} name={name} logo={harnessLogo(account.connector)} detail={logins.loading ? "Loading…" : "No login found."} state={enabled ? "unknown" : "disabled"} checking={logins.loading} actions={null}
            enabled={enabled} switchLabel={`Enable ${name}`} onEnabledChange={(next) => changeEnabled(account, next)} toggleDisabled={toggleDisabled} muted={!enabled} />;
          return items.map((login) => {
            const state: string = login.loginCheck === "models" && login.state === "unknown" ? "no_models" : login.state;
            const detail: ReactNode = enabled ? loginDetail(login, name, state) : login.email ? details([mono(login.email)]) : "";
            return <ModelLoginRow key={login.id} login={login} name={name} detail={detail} state={state}
              checking={checking.has(login.id) || pendingModels.has(account.id)} locked={locked}
              enabled={enabled} switchLabel={`Enable ${name}`} onEnabledChange={(next) => changeEnabled(account, next)} toggleDisabled={toggleDisabled}
              onStarted={() => logins.reload()} onChecked={() => { logins.reload(); setup.reload(); }} />;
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
          detail={override?.detail ?? (account.kind === "forge" ? forgeDetail(account) : account.tool === "atlassian" ? details([mono(account.site)]) : details([mono(account.user)]))}
          state={enabled ? state : "disabled"} checking={isChecking} badge={enabled ? override?.badge : undefined} muted={!enabled}
          enabled={enabled} switchLabel={`Enable ${switchName}`} onEnabledChange={(next) => changeEnabled(account, next)} toggleDisabled={toggleDisabled}
          actions={<>
            {enabled && (account.tool === "gh" || account.tool === "glab" || account.tool === "atlassian" || account.tool === "linear") && canLogIn(state, isChecking) &&
              <Button size="sm" variant="primary" disabled={locked || busy} onClick={() => void start.run(account)}>Log in</Button>}
            {enabled && override?.actions}
            {account.kind === "forge" && onEdit && <IconButton label="Edit" icon={<PencilIcon />} disabled={locked || busy} onClick={() => onEdit(account)} />}
          </>}>
          {id && <AccountLoginOutput id={id} progress={output} running={!output?.done && account.tool !== "atlassian" && account.tool !== "linear"} />}
        </AccountRow>;
      })}
      {shownMissing.map((harness) => {
        const state = setup.data?.harnesses.find((item) => item.connector === harness.id);
        const loading: boolean = setup.loading || !setup.data;
        const installed: boolean = state?.installed ?? false;
        const loggedIn: boolean = state?.loggedIn ?? false;
        const models: boolean = state?.loginCheck === "models";
        const label: string = loading ? "unchecked" : !installed ? "not_installed" : models ? "no_models" : "logged_out";
        const detail: string = loading ? "Loading…" : !installed ? `Install ${harness.name}, then check again.`
          : models ? `Log in or set up a model provider in ${harness.name}, then check again.`
          : `Log in with ${harness.name}, then check again.`;
        return <MissingHarnessRow key={`harness:${harness.id}`} harness={harness} detail={detail} state={label} checking={loading}
          locked={locked} canLogin={!loading && installed && !loggedIn} onChecked={() => { logins.reload(); setup.reload(); }} />;
      })}
      {extra?.map((row) => <AccountRow key={row.key} name={row.name} logo={row.logo} detail={row.detail} state={row.state} checking={row.checking ?? false} actions={row.actions}>
        {row.children}
      </AccountRow>)}
    </ul>}
    {children}
  </>;
  return <Section id={id} title={title} description={description} plain><Card footer={<>{actions}{checkButton}</>}>{rows}</Card></Section>;
}

function ForgeAccountDialog({ account, onClose, onSave }: { account: ForgeAccount; onClose(): void; onSave(account: ForgeAccount): Promise<boolean> }) {
  const [user, setUser] = useState(account.user);
  const [name, setName] = useState<string | null>(account.author.name || null);
  const [email, setEmail] = useState<string | null>(account.author.email || null);
  const defaults = useData(() => call("getForgeAccountDefaults", { query: {} }), []);
  const author: ForgeAccount["author"] = { name: (name ?? defaults.data?.author.name ?? "").trim(), email: (email ?? defaults.data?.author.email ?? "").trim() };
  const valid: boolean = !author.email || /^[^@\s]+@[^@\s]+$/.test(author.email);
  const save = useAction(async () => {
    if (!await onSave(ForgeAccount.parse({ ...account, user: user.trim(), author }))) {
      throw new Error("The account could not be saved. Review the account settings and try again.");
    }
    onClose();
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !save.busy && onClose()}
      title="Edit Git hosting account"
      description={account.forge === "git" ? "Uses your configured Git credentials." : account.forge === "codecommit" ? "Uses the selected AWS CLI profile." : undefined}
      width={480}
      footer={<>
        <Button disabled={save.busy} onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={save.busy} disabled={!valid || save.busy || defaults.loading} onClick={() => void save.run()}>Save</Button>
      </>}
    >
      {(account.tool === "gh" || account.tool === "glab") && <TextField label="Username" disabled={save.busy} value={user} onValueChange={setUser} />}
      <div className={s.pair}>
        <TextField label="Commit author name" disabled={save.busy} value={name ?? defaults.data?.author.name ?? ""} onValueChange={setName} />
        <TextField label="Commit author email" disabled={save.busy} value={email ?? defaults.data?.author.email ?? ""} onValueChange={setEmail} type="email" />
      </div>
      <ErrorText error={save.error ?? defaults.error} />
    </Dialog>
  );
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
  const [disableDialog, setDisableDialog] = useState(false);
  const [forgeDialog, setForgeDialog] = useState<ForgeAccount>();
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
        ? details([mono(jira.data.account.user), mono(jira.data.site)])
        : account.tool === "atlassian" ? details([mono(account.site)]) : details([mono(account.user)]),
      ...(states[account.id] ? { state: states[account.id] } : {}),
      ...(states[account.id] === "logged_in" ? { badge: <Badge tone="accent">MCP</Badge> } : {}),
      ...(account.tool === "atlassian" && jiraFallback && account.id === jiraAccount?.id
        ? { actions: <Button size="sm" variant="primary" disabled={!connected || startTracker.busy || !!trackerLogin} onClick={() => void startTracker.run("atlassian")}>Connect MCP</Button> }
        : {}),
    }]),
  ]);
  const forgeRows: Record<string, RowOverride> = Object.fromEntries(trackerForges.flatMap((account) => states[account.id] ? [[account.id, { state: states[account.id] }]] : []));
  const jiraCli = jira.data
    ? { key: "jira-cli", name: "Jira", logo: "jira" as const, detail: details([mono(jira.data.account.user), mono(jira.data.site)]), state: "logged_in",
      actions: <Button size="sm" variant="primary" disabled={!connected || startTracker.busy || !!trackerLogin} onClick={() => void startTracker.run("atlassian")}>Connect MCP</Button> }
    : undefined;
  const extras: ExtraAccountRow[] = [
    ...(!jiraAccount && jira.data ? (jiraCli ? [jiraCli] : []) : []),
    ...(!jiraAccount && !jira.data && trackerShowUnavailable ? [{
      key: "jira-unavailable", name: "Jira", logo: "jira" as const, detail: "Log in with Jira or connect Atlassian MCP.", state: "logged_out",
      actions: <Button size="sm" variant="primary" disabled={!connected || startTracker.busy || !!trackerLogin} onClick={() => void startTracker.run("atlassian")}>Log in</Button>,
    }] : []),
    ...(!linearTracker && trackerShowUnavailable ? [{
      key: "linear-unavailable", name: "Linear", logo: "linear" as const, detail: "Log in with Linear to search and read issues.", state: "logged_out",
      actions: <Button size="sm" variant="primary" disabled={!connected || startTracker.busy || !!trackerLogin} onClick={() => void startTracker.run("linear")}>Log in</Button>,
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
  const actualProtected: boolean = settings.current?.protectedMode ?? false;
  const check = useAction(async () => setChecks(await call("checkPrerequisites")));
  const failedChecks = checks?.filter(({ ok }) => !ok) ?? [];
  const toggleAccount = (account: Account, enabled: boolean): void => {
    accounts.update((value) => ({ accounts: value.accounts.map((entry) => entry.id === account.id ? { ...entry, enabled } : entry) }));
  };
  const protect = useAction(async (on: boolean, removeUser: boolean = false) => {
    await call("setProtectedMode", { body: { on, removeUser } });
    setDisableDialog(false);
    settings.reload();
    status.reload();
  });
  const value: SettingsValue | undefined = settings.value;
  const problems = value ? SettingsSchema.safeParse(value).error?.issues : undefined;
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
      <div className={s.content}>
        {value && <Section id="you" title="You" description="How the Assistant and the Project Managers call you.">
          <TextField label="Your name" value={value.user.name ?? ""} disabled={!connected}            onValueChange={(name) => update({ ...value, user: { name: name.trim() ? name : null } })} />
        </Section>}
        <ErrorText error={accounts.error ?? accounts.loadError ?? storedStates.error} />
            <LoginControls id="accounts" title="AI tools" description={actualProtected ? "The accounts that run agents and chats, as the pecore-agent user." : "The accounts that run agents and chats."} accounts={accounts.value?.accounts ?? []} states={states} protectedMode={actualProtected} hideMissing={!showUnavailable}
              onEnabledChange={toggleAccount} toggleDisabled={!connected || accounts.saving}
              actions={<UnavailableButton shown={showUnavailable} onToggle={() => setShowUnavailable(!showUnavailable)} />}>
              {!showUnavailable && !accounts.value?.accounts.some(({ kind }) => kind === "model") && accounts.value &&
                <Alert tone="accent">No AI tools yet. The ones you log in to on this computer show up here on their own.</Alert>}
              {showUnavailable && <ComingSoonTools />}
            </LoginControls>
            <LoginControls id="gitHosting" title="Git hosting" description="The accounts used to push branches and open pull requests." accounts={forgeAccounts} states={states} kind="tool"
              hideAccount={hideForge} onEdit={setForgeDialog} rowOverrides={forgeRows}
              onEnabledChange={toggleAccount} toggleDisabled={!connected || accounts.saving}
              onStateChange={(id, state) => setAccountStates((old) => ({ ...old, [id]: state }))}
              onLoginComplete={() => void call("discoverAccounts").catch(() => undefined)}
              actions={<UnavailableButton shown={forgeShowUnavailable} onToggle={() => setForgeShowUnavailable(!forgeShowUnavailable)} />}>
              {!forgeAccounts.length && accounts.value &&
                <Alert tone="accent">Log in to a Git host on this computer, or start a project and use its Log in; accounts show up here on their own.</Alert>}
              {!!forgeAccounts.length && !workingForges.length && !forgeShowUnavailable && !storedStates.loading &&
                <Alert tone="accent">No working Git hosting account. Show unavailable lists the accounts found on this computer; a project's page offers the login for its repository's host.</Alert>}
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
                <Alert tone="accent">No tracker accounts yet. Log in to GitHub, GitLab, Jira or Linear on this computer; they show up here on their own. Use Show unavailable to see every provider.</Alert>}
            </LoginControls>
        {forgeDialog && <ForgeAccountDialog account={forgeDialog} onClose={() => setForgeDialog(undefined)}
          onSave={async (account) => {
            if (!accounts.value) return false;
            const next: Account[] = accounts.value.accounts.map((entry) => entry.id === account.id ? account : entry);
            if (!await accounts.commit({ accounts: next })) return false;
            accounts.reload();
            return true;
          }} />}

        <ErrorText error={settings.loadError} />
        {value && <>

          <Section id="projects" title="Projects" description="Where the code of new projects goes.">
            <TextField label="Projects folder" mono value={value.projectsFolder} disabled={!connected}
              description="A new project's folder starts as this folder plus the project name."
              onValueChange={(projectsFolder) => update({ ...value, projectsFolder })}
              action={<Button disabled={!connected} onClick={() => void window.pecore.pickFolder().then((picked) => picked && update({ ...value, projectsFolder: picked }))}>Choose…</Button>} />
          </Section>

          <Section id="limits" title="Limits" description={`How much ${appName} runs at the same time.`}>
            <div className={s.grid}>
              <NumberField label="Concurrent jobs" fullWidth value={value.limits.jobs} min={1} onValueChange={(jobs) => update({ ...value, limits: { ...value.limits, jobs } })} description="Blank for automatic." />
              <NumberField label="Concurrent agents" fullWidth value={value.limits.agents} min={1} onValueChange={(agents) => update({ ...value, limits: { ...value.limits, agents: agents ?? 0 } })} />
              <NumberField label="Minimum free disk" fullWidth unit="GB" value={value.minFreeDiskGb} min={0} step={0.5} onValueChange={(gb) => update({ ...value, minFreeDiskGb: gb ?? 0 })} />
              <div id="mergeCheckSec">
                <NumberField label="Merge check" fullWidth unit="sec" value={value.mergeCheckSec} min={1} onValueChange={(seconds) => update({ ...value, mergeCheckSec: seconds ?? 0 })} description={`How often ${appName} checks whether a pull request was merged.`} />
              </div>
              <div id="servicesRuntime">
                <Select label="Services runtime" value={value.servicesRuntime ?? "none"}
                  onValueChange={(runtime) => update({ ...value, servicesRuntime: (runtime && runtime !== "none" ? runtime : null) as SettingsValue["servicesRuntime"] })}
                  options={[{ value: "none", label: "None" }, ...["docker", "podman", "colima", "orbstack"].map((r) => ({ value: r, label: r }))]} />
              </div>
            </div>
          </Section>

          <Section id="protectedMode" title="Protected mode" description="Agents run as a separate user, so they cannot read your files or your logins.">
            <Switch label="Protected mode" detail="You log in once per AI account in Accounts, as pecore-agent." checked={actualProtected} disabled={!connected || protect.busy || settings.saving || !settings.current}
              onCheckedChange={(checked) => { if (checked) void protect.run(true); else setDisableDialog(true); }} />
            <ErrorText error={protect.error} />
          </Section>
          <Dialog open={disableDialog} onOpenChange={(o) => { if (!o && !protect.busy) setDisableDialog(false); }} title="Turn off protected mode" description="Also remove the pecore-agent user?" width={420}
            footer={<>
              <Button disabled={!connected || protect.busy} onClick={() => void protect.run(false)}>Keep user</Button>
              <Button variant="dangerSolid" disabled={!connected || protect.busy} onClick={() => void protect.run(false, true)}>Remove user</Button>
            </>}>
            <ErrorText error={protect.error} />
          </Dialog>

          <Section id="appearance" title="Appearance" description={`The look of ${appName} in light and dark mode.`}>
            <div className={ui.stack}>
              <FieldLabel>Mode</FieldLabel>
              <Segmented label="Mode" value={prefs.mode}
                onValueChange={(mode) => update({ ...value, ui: { ...value.ui, mode, theme: prefs.theme } })}
                options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
              <Select label="Theme" value={prefs.theme}
                onValueChange={(theme) => theme && update({ ...value, ui: { ...value.ui, theme } })}
                options={builtInThemes} />
            </div>
          </Section>
        </>}

        <Section id="prerequisites" title="Diagnostics" description={`Checks that the tools ${appName} needs are installed and that your ${appName} data folder is private to you.`}>
          <div className={ui.stack}>
            <div className={s.sectionActions} style={{ justifyContent: "flex-start" }}>
              <Button loading={check.busy} disabled={!connected} onClick={() => void check.run()}>Recheck prerequisites</Button>
              <Button disabled={!connected || status.loading} onClick={status.reload}>Recheck permissions</Button>
            </div>
            <ErrorText error={check.error ?? status.error} />
            {(!!checks?.length || status.data?.homeFindings.length === 0) && <ul className={s.checks}>
              {checks?.map((item) => <li key={item.tool}>
                {item.ok ? <CheckCircleIcon className={s.ok} /> : <AlertIcon className={s.bad} />}
                <span><strong>{item.tool}</strong>{item.version && " " + item.version} · {item.ok ? "Ready" : "Check failed"}</span>
                {item.setting && connected && <Link to={settingUrl(item.setting)}>Open setting</Link>}
              </li>)}
              {status.data?.homeFindings.length === 0 && <li>
                <CheckCircleIcon className={s.ok} />
                <span>Only you can read your {appName} data folder.</span>
              </li>}
            </ul>}
            {failedChecks.map((item) => <Alert key={item.tool} tone="danger" title={item.tool}>
              {item.problem ?? "Check failed"}
            </Alert>)}
            {status.data?.homeFindings.map((finding) => <Alert key={finding.path} tone="warning" title={finding.path + " can be read by other users."}><pre className={s.log}>{finding.fix.join(" ")}</pre></Alert>)}
          </div>
        </Section>
      </div>
    </div>
    {(problems || settings.error) && <div className={s.problems}>
      <Issues issues={problems} />
      <ErrorText error={settings.error} />
    </div>}
  </Page>;
}
