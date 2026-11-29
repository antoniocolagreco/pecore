import { useEffect, useRef, useState } from "react";
import type { LoginView } from "@pecore/schemas";
import { call } from "../api/client";
import { useAction } from "../api/hooks";
import { useConnected, useLive } from "../api/live";
import { Button } from "../ds/button";
import { CodeBlock } from "../ds/data";
import { PasswordField } from "../ds/field";
import { LoginPanel } from "../ds/login";
import { Inline } from "../ds/layout";
import { Text } from "../ds/text";
import { ProviderPicker } from "./LoginProviders";
import { ErrorText } from "./ui";
import { useOpenLoginUrl } from "./useOpenLoginUrl";

export type LoginProgress = { lines: string[]; url: string | null; done: boolean; readsCode: boolean; attempt?: number };
export type AccountLoginProgress = { lines: string[]; url: string | null; done: boolean };

export function AccountLoginOutput({ id, progress, running, openUrl = false }: { id: string; progress?: AccountLoginProgress; running: boolean; openUrl?: boolean }) {
  const connected: boolean = useConnected();
  const [code, setCode] = useState("");
  const send = useAction(async () => {
    await call("loginCode", { params: { id }, body: { code: code.trim() } });
    setCode("");
  });
  const url: string | undefined = progress?.url && progress.url.startsWith("https://") ? progress.url : undefined;
  useOpenLoginUrl(id, openUrl && running ? url : undefined);
  return <>
    {url && connected && <a href={url} target="_blank" rel="noreferrer">Open login URL</a>}
    {!!progress?.lines.length && <CodeBlock label="Login progress">{progress.lines.join("\n")}</CodeBlock>}
    {running && <form onSubmit={(event) => { event.preventDefault(); if (connected && !send.busy && code.trim()) void send.run(); }}>
      <Inline>
        <PasswordField label="Login code" disabled={!connected || send.busy} value={code} onValueChange={setCode} />
        <Button type="submit" size="sm" disabled={!connected || send.busy || !code.trim()}>Send code</Button>
      </Inline>
    </form>}
    <ErrorText error={send.error} />
  </>;
}

export type ForgeLoginFlow = {
  loginId: string | null;
  progress: AccountLoginProgress | undefined;
  busy: boolean;
  error: string | null;
  start(host: string): void;
};

export function useForgeLogin(onDone?: (loginId: string) => void): ForgeLoginFlow {
  const [loginId, setLoginId] = useState<string | null>(null);
  const [progress, setProgress] = useState<Record<string, AccountLoginProgress>>({});
  const finished = useRef<string | null>(null);
  useLive((message): void => {
    if (message.type !== "login.progress") return;
    setProgress((previous) => {
      const old: AccountLoginProgress | undefined = previous[message.loginId];
      return { ...previous, [message.loginId]: {
        lines: [...(old?.done ? [] : old?.lines ?? []), message.text].slice(-200),
        url: (old?.done ? null : old?.url) ?? message.url,
        done: message.done,
      } };
    });
  }, []);
  const start = useAction(async (host: string) => {
    finished.current = null;
    const result = await call("startForgeLogin", { body: { host } });
    setLoginId(result.loginId);
  });
  const current: AccountLoginProgress | undefined = loginId ? progress[loginId] : undefined;
  useEffect(() => {
    if (!loginId || !current?.done || finished.current === loginId) return;
    finished.current = loginId;
    onDone?.(loginId);
  }, [current?.done, loginId, onDone]);
  return {
    loginId,
    progress: current,
    busy: start.busy,
    error: start.error,
    start: (host) => void start.run(host),
  };
}
type ProgressEntry = LoginProgress & { tick: number };
type Picker = { name: string; connector: string; loginId?: string; providers: string[] };
type LoginCheck = { loginId: string; view?: LoginView; error?: string };

export type HarnessLoginFlow = {
  loginId: string | null;
  progress: LoginProgress | undefined;
  picker: Picker | null;
  check: LoginCheck | null;
  cancelled: boolean;
  error: string | null;
  busy: boolean;
  sending: boolean;
  active: boolean;
  begin(connector: string, name: string, loginId?: string): void;
  select(provider: string): void;
  cancel(): void;
  send(code: string): Promise<boolean>;
};

export function useHarnessLogin(initialLoginId?: string | null, onStarted?: (loginId: string) => void, onFinished?: (login: LoginView) => void): HarnessLoginFlow {
  const [loginId, setLoginId] = useState<string | null>(initialLoginId ?? null);
  const [progress, setProgress] = useState<Record<string, ProgressEntry>>({});
  const [picker, setPicker] = useState<Picker | null>(null);
  const [check, setCheck] = useState<LoginCheck | null>(null);
  const [cancelled, setCancelled] = useState<string | null>(null);
  const checked = useRef<string | null>(null);
  const cancelledId = useRef<string | null>(null);
  const tick = useRef(0);
  const latestAttempt = useRef<Record<string, number>>({});
  const attemptFloor = useRef<Record<string, number>>({});
  useEffect(() => {
    if (initialLoginId) setLoginId(initialLoginId);
  }, [initialLoginId]);
  useLive((message): void => {
    if (message.type !== "login.progress") return;
    const attempt: number | undefined = message.attempt;
    if (attempt !== undefined) {
      const floor: number | undefined = attemptFloor.current[message.loginId];
      if (floor !== undefined && attempt <= floor) return;
      latestAttempt.current[message.loginId] = Math.max(latestAttempt.current[message.loginId] ?? 0, attempt);
      if (floor !== undefined) delete attemptFloor.current[message.loginId];
    }
    const event: number = ++tick.current;
    setProgress((previous) => {
      const old: ProgressEntry | undefined = previous[message.loginId];
      if (attempt !== undefined && old?.attempt !== undefined && attempt < old.attempt) return previous;
      const earlier: string | null = old?.done ? null : old?.url ?? null;
      return { ...previous, [message.loginId]: {
        lines: [...(old?.done ? [] : old?.lines ?? []), message.text].slice(-200),
        url: earlier?.startsWith("https://") ? earlier : message.url ?? earlier,
        done: message.done,
        readsCode: message.readsCode,
        attempt: attempt ?? old?.attempt,
        tick: event,
      } };
    });
  }, []);
  const reset = (): void => {
    checked.current = null;
    cancelledId.current = null;
    setCheck(null);
    setCancelled(null);
  };
  const clearAttempt = (id: string): void => {
    const attempt: number | undefined = latestAttempt.current[id];
    if (attempt !== undefined) attemptFloor.current[id] = attempt;
    const clear: number = ++tick.current;
    setProgress((previous) => ({ ...previous, [id]: { lines: [], url: null, done: false, readsCode: previous[id]?.readsCode ?? false, attempt: previous[id]?.attempt, tick: clear } }));
  };
  const send = useAction(async (id: string, code: string) => {
    await call("loginCode", { params: { id }, body: { code: code.trim() } });
  });
  const stop = useAction(async (id: string) => {
    await call("stopLogin", { params: { id } });
  });
  const start = useAction(async (connector: string, provider?: string, id?: string) => {
    const started: number = tick.current;
    const clearing: string | null = id ?? loginId;
    reset();
    send.clear();
    stop.clear();
    if (clearing) clearAttempt(clearing);
    try {
      const body = { ...(id ? { loginId: id } : {}), ...(provider ? { provider } : {}) };
      const result = await call("startHarnessLogin", { params: { connector }, body });
      const response: number = ++tick.current;
      setLoginId(result.loginId);
      setProgress((previous) => {
        const existing: ProgressEntry | undefined = previous[result.loginId];
        return { ...previous, [result.loginId]: existing && existing.tick > started ? existing : { lines: [], url: null, done: false, readsCode: existing?.readsCode ?? false, attempt: existing?.attempt, tick: response } };
      });
      onStarted?.(result.loginId);
    } catch (error) {
      if (clearing) {
        const failed: number = ++tick.current;
        checked.current = `${clearing}:${failed}`;
        cancelledId.current = clearing;
        setCancelled(clearing);
        setProgress((previous) => previous[clearing] ? { ...previous, [clearing]: { ...previous[clearing]!, done: true, tick: failed } } : previous);
      }
      throw error;
    }
  });
  const begin = useAction(async (connector: string, name: string, id?: string) => {
    const clearing: string | null = id ?? loginId;
    setPicker(null);
    reset();
    setLoginId(null);
    if (clearing) clearAttempt(clearing);
    const providers: string[] = await call("loginProviders", { params: { connector }, query: id ? { loginId: id } : {} });
    if (providers.length) setPicker({ connector, name, loginId: id, providers });
    else await start.run(connector, undefined, id);
  });
  const current: ProgressEntry | undefined = loginId ? progress[loginId] : undefined;
  useEffect(() => {
    if (!onFinished || !loginId || cancelledId.current === loginId) return;
    const entry: ProgressEntry | undefined = progress[loginId];
    if (!entry?.done) return;
    const floor: number | undefined = attemptFloor.current[loginId];
    if (entry.attempt !== undefined && floor !== undefined && entry.attempt <= floor) return;
    const key: string = `${loginId}:${entry.tick}`;
    if (checked.current === key) return;
    checked.current = key;
    call("recheckLogin", { params: { id: loginId } }).then(
      (view) => {
        if (checked.current !== key || cancelledId.current === loginId) return;
        setCheck({ loginId, view });
        onFinished(view);
      },
      () => {
        if (checked.current !== key || cancelledId.current === loginId) return;
        setCheck({ loginId, error: "The login ended, but the account could not be checked. Try again." });
      },
    );
  }, [loginId, progress, onFinished]);
  return {
    loginId,
    progress: current,
    picker,
    check,
    cancelled: cancelled !== null && cancelled === loginId,
    error: begin.error ?? start.error ?? send.error ?? stop.error,
    busy: begin.busy || start.busy,
    sending: send.busy,
    active: loginId !== null && current !== undefined && !current.done && cancelled !== loginId,
    begin: (connector, name, id) => void begin.run(connector, name, id),
    select: (provider) => {
      if (!picker) return;
      const { connector, loginId: id } = picker;
      begin.clear();
      setPicker(null);
      void start.run(connector, provider, id);
    },
    cancel: () => {
      if (picker) {
        setPicker(null);
        return;
      }
      if (!loginId) return;
      const entry: ProgressEntry | undefined = progress[loginId];
      const attempt: number | undefined = latestAttempt.current[loginId];
      if (attempt !== undefined) attemptFloor.current[loginId] = attempt;
      checked.current = null;
      cancelledId.current = loginId;
      setCheck(null);
      setCancelled(loginId);
      if (!entry?.done) void stop.run(loginId);
    },
    send: async (code) => {
      if (!loginId) return false;
      return send.run(loginId, code);
    },
  };
}

function loginFailure(state: string | undefined, loginCheck: LoginView["loginCheck"] | undefined, name?: string): string | null {
  if (state === undefined || state === "logged_in" || state === "unchecked") return null;
  if (state === "logged_out") return "The login did not complete. Try again.";
  if (state === "no_models" || (state === "unknown" && loginCheck === "models")) return `No models yet. Set up a model provider in ${name ?? "the tool"}, then press Check.`;
  return "The login could not be verified. Press Check or log in again.";
}

export function HarnessLogin({ flow, state, name, running = false, compact = false, disabled = false }: {
  flow: HarnessLoginFlow;
  state?: string;
  name?: string;
  running?: boolean;
  compact?: boolean;
  disabled?: boolean;
}) {
  const connected: boolean = useConnected();
  const [code, setCode] = useState("");
  const current: LoginProgress | undefined = flow.progress;
  const cancelled: boolean = flow.cancelled;
  const check: LoginCheck | null = flow.check && flow.check.loginId === flow.loginId ? flow.check : null;
  const checkRef = useRef<LoginCheck | null>(null);
  const checkState = useRef<string | undefined>(undefined);
  const stateChanged = useRef(false);
  if (check && checkRef.current !== check) {
    checkRef.current = check;
    checkState.current = state;
    stateChanged.current = false;
  } else if (check && state !== checkState.current) {
    stateChanged.current = true;
  }
  const outcomeState: string | undefined = check ? (stateChanged.current ? state : check.view?.state ?? state) : state;
  const success: boolean = !cancelled && outcomeState === "logged_in";
  const active: boolean = flow.loginId !== null && !cancelled && (current ? !current.done : running);
  const checking: boolean = !!current?.done && !check && !cancelled;
  const finished: boolean = current?.done === true && outcomeState === "logged_in";
  const show: boolean = !cancelled && !success && (active || (current !== undefined && !finished));
  const url: string | undefined = current?.url && current.url.startsWith("https://") ? current.url : undefined;
  const failure: string | null = check ? (!stateChanged.current && check.error ? check.error : loginFailure(outcomeState, check.view?.loginCheck, name)) : null;
  useOpenLoginUrl(flow.loginId, active ? url : undefined);
  useEffect(() => {
    setCode("");
  }, [flow.loginId, active]);
  const submit = async (): Promise<void> => {
    if (!connected || flow.sending || !code.trim()) return;
    if (await flow.send(code)) setCode("");
  };
  const open = (): void => {
    if (url) window.open(url, "_blank", "noreferrer");
  };
  const copy = (): void => {
    const clipboard: Clipboard | undefined = window.navigator.clipboard;
    if (!url || !clipboard) return;
    void clipboard.writeText(url).catch(() => undefined);
  };
  return <>
    {flow.picker && <ProviderPicker name={flow.picker.name} providers={flow.picker.providers}
      disabled={disabled || !connected || flow.busy || active} onPick={flow.select} onCancel={flow.cancel} />}
    {compact && show && <>
      {url && connected && <a href={url} target="_blank" rel="noreferrer">Open login URL</a>}
      <span role="status"><Text tone="muted">{current?.lines.at(-1) ?? (active ? "Starting login…" : "")}</Text></span>
      {active && current?.readsCode === true && <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <Inline>
          <PasswordField label="Login code" disabled={!connected || flow.sending} value={code} onValueChange={setCode} />
          <Button type="submit" size="sm" disabled={!connected || flow.sending || !code.trim()}>Send code</Button>
        </Inline>
      </form>}
    </>}
    {!compact && <LoginPanel
      show={show}
      active={active}
      checking={checking}
      failure={failure}
      lines={current?.lines ?? []}
      readsCode={current?.readsCode === true}
      url={url}
      code={code}
      onCodeChange={setCode}
      onSend={() => void submit()}
      onOpen={open}
      onCopy={copy}
      onCancel={flow.cancel}
      connected={connected}
      busy={flow.busy}
      sending={flow.sending}
    />}
    <ErrorText error={flow.error} />
  </>;
}
