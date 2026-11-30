import { useEffect, useRef, useState } from "react";
import type { LoginView } from "@pecore/schemas";
import { useConnected } from "../api/live";
import { Button } from "./button";
import { CodeBlock } from "./data";
import { PasswordField } from "./field";
import { Inline } from "./layout";
import { LoginPanel } from "./login";
import { Text } from "./text";
import { ProviderPicker } from "./provider-picker";
import { ErrorText } from "./feedback";
import { useOpenLoginUrl } from "../components/useOpenLoginUrl";

export type LoginProgress = { lines: string[]; url: string | null; done: boolean; readsCode: boolean; attempt?: number };
export type AccountLoginProgress = { lines: string[]; url: string | null; done: boolean };

export type ForgeLoginFlow = {
  loginId: string | null;
  progress: AccountLoginProgress | undefined;
  busy: boolean;
  error: string | null;
  start(host: string): void;
};

export type HarnessLoginFlow = {
  loginId: string | null;
  progress: LoginProgress | undefined;
  picker: { name: string; connector: string; loginId?: string; providers: string[] } | null;
  check: { loginId: string; view?: LoginView; error?: string } | null;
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

export function AccountLoginOutput({ id, progress, running, openUrl = false, sending = false, onSend }: { id: string; progress?: AccountLoginProgress; running: boolean; openUrl?: boolean; sending?: boolean; onSend?(code: string): Promise<boolean> }) {
  const connected: boolean = useConnected();
  const [code, setCode] = useState("");
  const url: string | undefined = progress?.url && progress.url.startsWith("https://") ? progress.url : undefined;
  useOpenLoginUrl(id, openUrl && running ? url : undefined);
  return <>
    {url && connected && <a href={url} target="_blank" rel="noreferrer">Open login URL</a>}
    {!!progress?.lines.length && <CodeBlock label="Login progress">{progress.lines.join("\n")}</CodeBlock>}
    {running && <form onSubmit={(event) => {
      event.preventDefault();
      if (!connected || sending || !code.trim() || !onSend) return;
      void onSend(code.trim()).then((sent) => { if (sent) setCode(""); });
    }}>
      <Inline>
        <PasswordField label="Login code" disabled={!connected || sending} value={code} onValueChange={setCode} />
        <Button type="submit" size="sm" disabled={!connected || sending || !code.trim()}>Send code</Button>
      </Inline>
    </form>}
  </>;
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
  const check = flow.check && flow.check.loginId === flow.loginId ? flow.check : null;
  const checkRef = useRef<typeof check>(null);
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
