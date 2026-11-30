import { useEffect, useRef, useState } from "react";
import type { LoginView } from "@pecore/schemas";
import { call } from "../api/client";
import { useAction } from "../api/hooks";
import { useConnected, useLive } from "../api/live";
import { ErrorText } from "../ds/feedback";
import { AccountLoginOutput as AccountLoginOutputView, HarnessLogin as HarnessLoginView } from "../ds/harness-login";
import type { AccountLoginProgress, ForgeLoginFlow, HarnessLoginFlow, LoginProgress } from "../ds/harness-login";
import { useOpenLoginUrl } from "./useOpenLoginUrl";

type HarnessLoginProps = Omit<Parameters<typeof HarnessLoginView>[0], "connected" | "onOpenUrl" | "onCopyUrl">;

export function HarnessLogin(props: HarnessLoginProps) {
  const connected: boolean = useConnected();
  const current = props.flow.progress;
  const active: boolean = props.flow.loginId !== null && !props.flow.cancelled && (current ? !current.done : props.running ?? false);
  const url: string | undefined = current?.url && current.url.startsWith("https://") ? current.url : undefined;
  useOpenLoginUrl(props.flow.loginId, active ? url : undefined);
  const openUrl = (target: string): void => { window.open(target, "_blank", "noreferrer"); };
  const copyUrl = (target: string): void => {
    const clipboard: Clipboard | undefined = window.navigator.clipboard;
    if (!clipboard) return;
    void clipboard.writeText(target).catch(() => undefined);
  };
  return <HarnessLoginView {...props} connected={connected} onOpenUrl={openUrl} onCopyUrl={copyUrl} />;
}

export function AccountLoginOutput({ id, progress, running, openUrl = false }: { id: string; progress?: AccountLoginProgress; running: boolean; openUrl?: boolean }) {
  const connected: boolean = useConnected();
  const send = useAction(async (code: string) => {
    await call("loginCode", { params: { id }, body: { code } });
  });
  const url: string | undefined = progress?.url && progress.url.startsWith("https://") ? progress.url : undefined;
  useOpenLoginUrl(id, openUrl && running ? url : undefined);
  return <>
    <AccountLoginOutputView progress={progress} running={running} connected={connected} sending={send.busy} onSend={(code) => send.run(code)} />
    <ErrorText error={send.error} />
  </>;
}

export function useForgeLogin(onDone?: (loginId: string) => void): ForgeLoginFlow {
  const [loginId, setLoginId] = useState<string | null>(null);
  const [progress, setProgress] = useState<Record<string, { lines: string[]; url: string | null; done: boolean }>>({});
  const finished = useRef<string | null>(null);
  useLive((message): void => {
    if (message.type !== "login.progress") return;
    setProgress((previous) => {
      const old = previous[message.loginId];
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
  const current = loginId ? progress[loginId] : undefined;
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
