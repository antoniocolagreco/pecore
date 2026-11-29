import { Button, IconButton } from "../ds/button";
import { Details } from "../ds/data";
import { TextField } from "../ds/field";
import { Alert } from "../ds/feedback";
import { LinkIcon } from "../ds/icons";
import { ui } from "./ui";
import s from "./HarnessLogin.module.css";

export function HarnessLoginPanel({ show, active, checking, success, failure, lines, readsCode, url, name, code, onCodeChange, onSend, onOpen, onCopy, onCancel, connected = true, busy = false, sending = false }: {
  show: boolean;
  active: boolean;
  checking: boolean;
  success: boolean;
  failure: string | null;
  lines: string[];
  readsCode: boolean;
  url?: string;
  name?: string;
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
            <div className={ui.row}>
              <Button size="sm" variant="primary" disabled={!connected || !url} onClick={onOpen}>Open login page</Button>
              <IconButton size="sm" label="Copy login link" icon={<LinkIcon />} disabled={!connected || !url} onClick={onCopy} />
            </div>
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
      </> : checking ? <span role="status" className={ui.muted}>Checking the login…</span> : null}
      {failure && <Alert tone="danger">{failure}</Alert>}
      {!!lines.length && <details className={s.details}>
        <summary>Details</summary>
        <Details>
          <dt>Output</dt>
          <dd><pre className={s.log} aria-label="Login progress">{lines.join("\n")}</pre></dd>
        </Details>
      </details>}
      <div className={s.actions}>
        <Button variant="ghost" disabled={!connected || busy} onClick={onCancel}>Cancel</Button>
      </div>
    </div>}
    {success && <Alert tone="success">{name ? `${name} is logged in.` : "Logged in."}</Alert>}
  </>;
}
