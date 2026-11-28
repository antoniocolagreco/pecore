import { useEffect, useRef, useState } from "react";
import { call } from "../api/client";
import { useAction } from "../api/hooks";
import { useConnected, useLive } from "../api/live";
import { Button } from "../ds/button";
import { PasswordField } from "../ds/field";
import { ProviderPicker } from "./LoginProviders";
import { ErrorText, ui } from "./ui";
import { useOpenLoginUrl } from "./useOpenLoginUrl";
import s from "./HarnessLogin.module.css";

export type LoginProgress = { lines: string[]; url: string | null; done: boolean; readsCode: boolean };
type ProgressEntry = LoginProgress & { tick: number };
type Picker = { name: string; connector: string; loginId?: string; providers: string[] };

export type HarnessLoginFlow = {
  loginId: string | null;
  progress: LoginProgress | undefined;
  picker: Picker | null;
  error: string | null;
  busy: boolean;
  sending: boolean;
  active: boolean;
  begin(connector: string, name: string, loginId?: string): void;
  select(provider: string): void;
  cancel(): void;
  send(code: string): Promise<boolean>;
};

export function useHarnessLogin(initialLoginId?: string | null, onStarted?: (loginId: string) => void): HarnessLoginFlow {
  const [loginId, setLoginId] = useState<string | null>(initialLoginId ?? null);
  const [progress, setProgress] = useState<Record<string, ProgressEntry>>({});
  const [picker, setPicker] = useState<Picker | null>(null);
  const tick = useRef(0);
  useEffect(() => {
    if (initialLoginId) setLoginId(initialLoginId);
  }, [initialLoginId]);
  useLive((message): void => {
    if (message.type !== "login.progress") return;
    const event: number = ++tick.current;
    setProgress((previous) => {
      const old: ProgressEntry | undefined = previous[message.loginId];
      const earlier: string | null = old?.done ? null : old?.url ?? null;
      return { ...previous, [message.loginId]: {
        lines: [...(old?.done ? [] : old?.lines ?? []), message.text].slice(-200),
        url: earlier?.startsWith("https://") ? earlier : message.url ?? earlier,
        done: message.done,
        readsCode: message.readsCode,
        tick: event,
      } };
    });
  }, []);
  const start = useAction(async (connector: string, provider?: string, id?: string) => {
    const started: number = tick.current;
    const clearing: string | null = id ?? loginId;
    if (clearing) {
      const clear: number = ++tick.current;
      setProgress((previous) => ({ ...previous, [clearing]: { lines: [], url: null, done: false, readsCode: previous[clearing]?.readsCode ?? false, tick: clear } }));
    }
    try {
      const body = { ...(id ? { loginId: id } : {}), ...(provider ? { provider } : {}) };
      const result = await call("startHarnessLogin", { params: { connector }, body });
      const response: number = ++tick.current;
      setLoginId(result.loginId);
      setProgress((previous) => {
        const existing: ProgressEntry | undefined = previous[result.loginId];
        return { ...previous, [result.loginId]: existing && existing.tick > started ? existing : { lines: [], url: null, done: false, readsCode: existing?.readsCode ?? false, tick: response } };
      });
      onStarted?.(result.loginId);
    } catch (error) {
      if (clearing) {
        const failed: number = ++tick.current;
        setProgress((previous) => previous[clearing] ? { ...previous, [clearing]: { ...previous[clearing]!, done: true, tick: failed } } : previous);
      }
      throw error;
    }
  });
  const begin = useAction(async (connector: string, name: string, id?: string) => {
    setPicker(null);
    const providers: string[] = await call("loginProviders", { params: { connector }, query: id ? { loginId: id } : {} });
    if (providers.length) setPicker({ connector, name, loginId: id, providers });
    else await start.run(connector, undefined, id);
  });
  const send = useAction(async (id: string, code: string) => {
    await call("loginCode", { params: { id }, body: { code: code.trim() } });
  });
  const current: ProgressEntry | undefined = loginId ? progress[loginId] : undefined;
  return {
    loginId,
    progress: current,
    picker,
    error: begin.error ?? start.error ?? send.error,
    busy: begin.busy || start.busy,
    sending: send.busy,
    active: loginId !== null && current !== undefined && !current.done,
    begin: (connector, name, id) => void begin.run(connector, name, id),
    select: (provider) => {
      if (!picker) return;
      const { connector, loginId: id } = picker;
      begin.clear();
      setPicker(null);
      void start.run(connector, provider, id);
    },
    cancel: () => setPicker(null),
    send: async (code) => {
      if (!loginId) return false;
      return send.run(loginId, code);
    },
  };
}

export function HarnessLogin({ flow, state, running = false, compact = false, disabled = false }: {
  flow: HarnessLoginFlow;
  state?: string;
  running?: boolean;
  compact?: boolean;
  disabled?: boolean;
}) {
  const connected: boolean = useConnected();
  const [code, setCode] = useState("");
  const current: LoginProgress | undefined = flow.progress;
  const active: boolean = flow.loginId !== null && (current ? !current.done : running);
  const show: boolean = active || (current !== undefined && !(current.done && state === "logged_in"));
  const url: string | undefined = current?.url && current.url.startsWith("https://") ? current.url : undefined;
  useOpenLoginUrl(flow.loginId, active ? url : undefined);
  const submit = async (): Promise<void> => {
    if (!connected || flow.sending || !code.trim()) return;
    if (await flow.send(code)) setCode("");
  };
  return <>
    {flow.picker && <ProviderPicker name={flow.picker.name} providers={flow.picker.providers}
      disabled={disabled || !connected || flow.busy || active} onPick={flow.select} onCancel={flow.cancel} />}
    {show && <>
      {url && connected && (!compact || active) && <a href={url} target="_blank" rel="noreferrer">Open login URL</a>}
      {compact
        ? <span role="status" className={ui.muted}>{current?.lines.at(-1) ?? (active ? "Starting login…" : "")}</span>
        : !!current?.lines.length && <pre className={s.log} aria-label="Login progress">{current.lines.join("\n")}</pre>}
      {active && current?.readsCode === true && <form className={ui.row} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <PasswordField label="Login code" disabled={!connected || flow.sending} value={code} onValueChange={setCode} />
        <Button type="submit" size="sm" disabled={!connected || flow.sending || !code.trim()}>Send code</Button>
      </form>}
    </>}
    <ErrorText error={flow.error} />
  </>;
}
