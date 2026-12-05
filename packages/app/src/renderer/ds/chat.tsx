import { Fragment, forwardRef } from "react";
import type { ComponentProps, CSSProperties, ReactNode, Ref } from "react";
import type { ChatConfirmationRow } from "@pecore/schemas";
import { Button, IconButton } from "./button";
import { Details, listItemClass, dataStyles } from "./data";
import { ErrorText, Spinner } from "./feedback";
import type { Tone } from "./feedback";
import { ArrowUpIcon, ArrowUpRightIcon, XIcon } from "./icons";
import { Text } from "./text";
import s from "./chat.module.css";

export function ChatRegion({ label, children }: { label?: string; children: ReactNode }) {
  return <aside className={s.region} aria-label={label}>{children}</aside>;
}

export function ChatPane({ children }: { children: ReactNode }) {
  return <div className={s.pane}>{children}</div>;
}

export function ChatToolbar({ label = "Conversation controls", children }: { label?: string; children: ReactNode }) {
  return <div className={s.toolbar} role="group" aria-label={label}>{children}</div>;
}

export function ChatTitle({ children }: { children: ReactNode }) {
  return <h2 className={s.title}>{children}</h2>;
}

export function ChatHistory({ ref, onScroll, label = "Conversation messages", children }: {
  ref?: Ref<HTMLDivElement>; onScroll?: ComponentProps<"div">["onScroll"]; label?: string; children: ReactNode;
}) {
  return <div ref={ref} className={s.history} role="log" aria-label={label} tabIndex={0} onScroll={onScroll}>{children}</div>;
}

export function ChatThread({ children }: { children: ReactNode }) {
  return <div className={s.thread}>{children}</div>;
}

export function ChatMessage({ side = "start", tint, forwarded, questionId, children }: {
  side?: "start" | "end"; tint?: string | null; forwarded?: boolean; questionId?: string; children: ReactNode;
}) {
  const className: string = [s.message, side === "end" ? s.user : s.assistant, tint ? s.tinted : "", forwarded ? s.forwarded : ""].filter(Boolean).join(" ");
  return <article className={className} style={tint ? { "--bubble-tint": tint } as CSSProperties : undefined} data-chat-question={questionId}>{children}</article>;
}

export function ChatBody({ align = "start", children }: { align?: "start" | "end"; children: ReactNode }) {
  return <div className={align === "end" ? `${s.body} ${s.bodyEnd}` : s.body}>{children}</div>;
}

export function ChatMeta({ children }: { children: ReactNode }) {
  return <div className={s.meta}>{children}</div>;
}

export function ChatSpeaker({ children }: { children: ReactNode }) {
  return <span className={s.speaker}>{children}</span>;
}

export function ChatAuthor({ children }: { children: ReactNode }) {
  return <span className={s.author}>{children}</span>;
}

export function ChatProject({ children }: { children: ReactNode }) {
  return <span className={s.project}>{children}</span>;
}

export function ChatBubble({ streaming, children }: { streaming?: boolean; children: ReactNode }) {
  return <div className={s.bubble} data-streaming={streaming ? "" : undefined}>{children}</div>;
}

export function ChatColorSwatch({ color }: { color: string }) {
  return <span className={s.colorSwatch} style={{ background: color }} aria-hidden />;
}

export function ChatThinking({ label }: { label: string }) {
  return <div className={s.thinking} role="status" aria-label={label}><span /><span /><span /></div>;
}

export function ChatCompaction({ pending, error, children }: { pending?: boolean; error?: ReactNode; children: ReactNode }) {
  return <div className={s.compaction} role="status">
    <span className={s.compactionLabel}>{pending && <Spinner size="xs" />}{children}</span>
    {error && <div className={s.compactionError}>{error}</div>}
  </div>;
}

export function ChatReads({ children }: { children: ReactNode }) {
  return <div className={s.reads}>Read: {children}</div>;
}

export function ChatActionCard({ label, actionId, children }: { label?: string; actionId?: string; children: ReactNode }) {
  return <section className={s.action} aria-label={label} data-chat-action={actionId}>{children}</section>;
}

export function ChatActionHead({ children }: { children: ReactNode }) {
  return <div className={s.actionHead}>{children}</div>;
}

export function ChatTool({ children }: { children: ReactNode }) {
  return <span className={s.tool}>{children}</span>;
}

export function ChatActionMeta({ children }: { children: ReactNode }) {
  return <span className={s.actionMeta}>{children}</span>;
}

export function ChatLinkList({ children }: { children: ReactNode }) {
  return <ul className={s.links}>{children}</ul>;
}

export function ChatLink({ children }: { children: ReactNode }) {
  return <li>{children}</li>;
}

export function ChatAnswers({ children }: { children: ReactNode }) {
  return <ul className={s.formAnswers}>{children}</ul>;
}

export function ChatDelegation({ children }: { children: ReactNode }) {
  return <div className={s.delegation}>{children}</div>;
}

export function ChatAttachmentList({ label, children }: { label: string; children: ReactNode }) {
  return <ul className={s.chips} aria-label={label}>{children}</ul>;
}

export function ChatAttachmentTile({ title, removeLabel, onRemove, disabled, children }: {
  title?: string; removeLabel?: string; onRemove?(): void; disabled?: boolean; children: ReactNode;
}) {
  return <li className={s.thumb} title={title}>
    {children}
    {removeLabel && onRemove && <IconButton size="sm" className={s.thumbRemove} label={removeLabel} icon={<XIcon />} disabled={disabled} onClick={onRemove} />}
  </li>;
}

export function ChatAttachmentImage({ src, alt }: { src: string; alt: string }) {
  return <img className={s.thumbImage} src={src} alt={alt} />;
}

export function ChatAttachmentName({ children }: { children: ReactNode }) {
  return <span className={s.thumbName}>{children}</span>;
}

export function ChatFileChip({ title, children }: { title: string; children: ReactNode }) {
  return <li className={s.chip} title={title}>{children}</li>;
}

export function ChatContextBar({ children }: { children: ReactNode }) {
  return <ul className={`${s.chips} ${s.contextBar}`} aria-label="Context">{children}</ul>;
}

export function ChatContextChip({ title, scope, label, removeLabel, onRemove, disabled }: {
  title: string; scope: string; label: string; removeLabel: string; onRemove(): void; disabled?: boolean;
}) {
  return <li className={s.chip} title={title}>
    <span className={s.contextScope}>{scope}:</span>{" "}<span>{label}</span>
    <IconButton size="sm" className={s.chipRemove} label={removeLabel} icon={<XIcon size="xs" />} disabled={disabled} onClick={onRemove} />
  </li>;
}

export function ChatTriggerMenu({ id, label, onMouseDown, children, status }: {
  id?: string; label: string; onMouseDown?: ComponentProps<"div">["onMouseDown"]; children: ReactNode; status?: ReactNode;
}) {
  return <div onMouseDown={onMouseDown}>
    <div className={s.triggerMenu}>
      <ul id={id} className={dataStyles.list} role="listbox" aria-label={label}>{children}</ul>
      {status}
    </div>
  </div>;
}

export const ChatMenuItem = forwardRef<HTMLLIElement, {
  id: string; selected: boolean; disabled?: boolean; detail: string; label: string; onSelect(): void;
}>(function ChatMenuItem({ id, selected, disabled, detail, label, onSelect }, ref) {
  return <li ref={ref} id={id} role="option" aria-selected={selected} aria-disabled={disabled || undefined}
    className={listItemClass(selected)} onClick={() => { if (!disabled) onSelect(); }}>
    <span className={dataStyles.listLabel}>{label}</span>
    <span className={s.triggerDetail}>{detail}</span>
  </li>;
});

export function ChatMenuStatus({ children, role }: { children: ReactNode; role?: "status" }) {
  return <div className={s.triggerStatus} role={role}>{children}</div>;
}

export function ChatWelcome({ avatar, title = "Welcome", text, suggestions }: {
  avatar?: ReactNode; title?: string; text: ReactNode; suggestions: ReactNode;
}) {
  return <div className={s.welcome}>
    <div className={s.welcomeContent}>
      {avatar}
      <h3 className={s.welcomeTitle}>{title}</h3>
      <p className={s.welcomeText}>{text}</p>
      {suggestions}
    </div>
  </div>;
}

export function ChatSuggestions({ children }: { children: ReactNode }) {
  return <ul className={s.suggestions}>{children}</ul>;
}

export function ChatSuggestion({ icon, disabled, onClick, children }: {
  icon: ReactNode; disabled?: boolean; onClick(): void; children: ReactNode;
}) {
  return <li>
    <button type="button" className={s.suggestion} disabled={disabled} onClick={onClick}>
      <span className={s.suggestionIcon}>{icon}</span>
      <span className={s.suggestionText}>{children}</span>
      <ArrowUpRightIcon />
    </button>
  </li>;
}

export function ChatComposerArea({ children }: { children: ReactNode }) {
  return <div className={s.composerWrap}>{children}</div>;
}

export function ChatComposerForm({ onSubmit, children }: { onSubmit: ComponentProps<"form">["onSubmit"]; children: ReactNode }) {
  return <form className={s.composer} onSubmit={onSubmit}>{children}</form>;
}

export const ChatComposerInput = forwardRef<HTMLTextAreaElement, ComponentProps<"textarea">>(function ChatComposerInput({ className, ...props }, ref) {
  return <textarea ref={ref} className={[s.input, className].filter(Boolean).join(" ")} {...props} />;
});

export function ChatComposerBar({ children }: { children: ReactNode }) {
  return <div className={s.composerBar}>{children}</div>;
}

export const ChatFileInput = forwardRef<HTMLInputElement, ComponentProps<"input">>(function ChatFileInput({ className, ...props }, ref) {
  return <input ref={ref} type="file" className={[s.hiddenInput, className].filter(Boolean).join(" ")} {...props} />;
});

export function ChatSendButton({ busy, disabled }: { busy: boolean; disabled: boolean }) {
  return <Button type="submit" variant="primary" className={s.composerAction} aria-label="Send" disabled={disabled} icon={busy ? undefined : <ArrowUpIcon />} loading={busy} />;
}

export function ChatFootnote({ children }: { children: ReactNode }) {
  return <div className={s.footnote}>{children}</div>;
}

function statusTone(status: string): Tone {
  if (status.includes("failed")) return "danger";
  if (status.includes("interrupted")) return "warning";
  if (status.endsWith("…")) return "accent";
  if (status === "Awaiting confirmation" || status === "Rejected") return "neutral";
  return "success";
}

export function ChatConfirmation({ title, rows, status, pending, disabled, busy, error, destructive, confirmLabel = "Confirm", confirmDisabled, onDecision, children }: {
  title: string;
  rows: ChatConfirmationRow[];
  status: string;
  pending: boolean;
  disabled: boolean;
  busy: boolean;
  error: string | null;
  destructive?: boolean;
  confirmLabel?: string;
  confirmDisabled?: boolean;
  onDecision(decision: "approve" | "cancel"): void;
  children?: ReactNode;
}) {
  return (
    <section className={s.confirmation} aria-label={title}>
      <strong>{title}</strong>
      <Details label={`${title} details`}>
        {rows.map(({ label, value }) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}
      </Details>
      {status && <Text role="status" tone={statusTone(status)}>{status}</Text>}
      {error && <ErrorText error={error} />}
      {children}
      {pending && <div className={s.confirmationActions}>
        {destructive ? <>
          <Button variant="danger" disabled={disabled || busy || confirmDisabled} onClick={() => onDecision("approve")}>{confirmLabel}</Button>
          <Button variant="secondary" disabled={disabled || busy} onClick={() => onDecision("cancel")}>Reject</Button>
        </> : <>
          <Button variant="secondary" disabled={disabled || busy} onClick={() => onDecision("cancel")}>Reject</Button>
          <Button variant="primary" disabled={disabled || busy || confirmDisabled} onClick={() => onDecision("approve")}>{confirmLabel}</Button>
        </>}
      </div>}
    </section>
  );
}

export function ChatFormCard({ label, actionId, onSubmit, children }: { label: string; actionId?: string; onSubmit: ComponentProps<"form">["onSubmit"]; children: ReactNode }) {
  return <form className={`${s.action} ${s.form}`} aria-label={label} data-chat-action={actionId} onSubmit={onSubmit}>{children}</form>;
}

export function ChatMore({ children }: { children: ReactNode }) {
  return <div className={s.more}>{children}</div>;
}

export function ChatQuestion({ label, prompt = true, children }: { label: ReactNode; prompt?: boolean; children: ReactNode }) {
  return <div className={s.formQuestion} role="group" aria-label={typeof label === "string" ? label : undefined}>
    {prompt && <span className={s.formPrompt}>{label}</span>}
    {children}
  </div>;
}
