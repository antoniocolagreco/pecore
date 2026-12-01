import { Button, IconButton } from "./button";
import { CodeBlock, Details } from "./data";
import { TextField } from "./field";
import { Alert } from "./feedback";
import { Inline } from "./layout";
import { LinkIcon } from "./icons";
import { Text } from "./text";
import s from "./login.module.css";

export function LoginPanel({ show, active, checking, failure, lines, readsCode, url, code, onCodeChange, onSend, onOpen, onCopy, onCancel, connected = true, busy = false, sending = false }: {
  show: boolean;
  active: boolean;
  checking: boolean;
  failure: string | null;
  lines: string[];
  readsCode: boolean;
  url?: string;
  code: string;
  onCodeChange(code: string): void;
  onSend(): void;
  onOpen(): void;
  onCopy(): void;
  onCancel(): void;
  connected?: boolean;
  busy?: boolean;
  sending?: boolean;
}) {
  return <>
    {show && <div className={s.panel}>
      {active ? <>
        <div className={s.step}>
          <span className={s.stepNumber} aria-hidden>1</span>
          <div className={s.stepBody}>
            <p className={s.stepText}>Sign in in your browser.</p>
            <Inline>
              <Button size="sm" variant={readsCode ? undefined : "primary"} disabled={!connected || !url} onClick={onOpen}>Open login page</Button>
              <IconButton size="sm" label="Copy login link" icon={<LinkIcon />} disabled={!connected || !url} onClick={onCopy} />
            </Inline>
          </div>
        </div>
        {readsCode && <div className={s.step}>
          <span className={s.stepNumber} aria-hidden>2</span>
          <div className={s.stepBody}>
            <p className={s.stepText}>Paste the code.</p>
            <form className={s.codeRow} onSubmit={(event) => { event.preventDefault(); onSend(); }}>
              <TextField ariaLabel="Login code" type="text" disabled={!connected || sending} value={code} onValueChange={onCodeChange} />
              <Button type="submit" variant="primary" disabled={!connected || sending || !code.trim()}>Send</Button>
            </form>
          </div>
        </div>}
      </> : checking ? <span role="status"><Text tone="muted">Checking the login…</Text></span> : null}
      {failure && <Alert tone="danger">{failure}</Alert>}
      {!!lines.length && <details className={s.details}>
        <summary>Details</summary>
        <Details>
          <dt>Output</dt>
          <dd><CodeBlock label="Login progress">{lines.join("\n")}</CodeBlock></dd>
        </Details>
      </details>}
      <div className={s.actions}>
        <Button disabled={!connected || busy} onClick={onCancel}>Cancel</Button>
      </div>
    </div>}
  </>;
}
