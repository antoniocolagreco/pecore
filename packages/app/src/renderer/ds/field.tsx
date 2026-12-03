import { Field } from "@base-ui/react/field";
import { createContext, forwardRef, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import type { ComponentProps, FocusEvent as ReactFocusEvent, KeyboardEvent, ReactNode } from "react";
import s from "./field.module.css";
import { AlertIcon, EyeIcon, EyeOffIcon, SearchIcon, XIcon } from "./icons";

export type FieldProps = {
  label?: ReactNode;
  labelAction?: ReactNode;
  description?: ReactNode;
  error?: ReactNode | true;
  disabled?: boolean;
  className?: string;
};

type TextProps = FieldProps & {
  ariaLabel?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  name?: string;
  required?: boolean;
  autoFocus?: boolean;
  readOnly?: boolean;
  size?: "sm" | "md";
  mono?: boolean;
};

function cx(...names: (string | false | undefined)[]): string {
  return names.filter(Boolean).join(" ");
}

const FieldEditContext = createContext<{ markEdited(): void } | null>(null);

const markNothing = (): void => undefined;

export function useMarkFieldEdited(): () => void {
  const context = useContext(FieldEditContext);
  return context?.markEdited ?? markNothing;
}

function useFieldError(error: ReactNode | true | undefined) {
  const [edited, setEdited] = useState(false);
  const [left, setLeft] = useState(false);
  const [focused, setFocused] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const markEdited = useCallback(() => setEdited(true), []);
  useEffect(() => {
    const form = root.current?.closest("form");
    if (!form) return;
    const onSubmit = (): void => setSubmitted(true);
    form.addEventListener("submit", onSubmit);
    return () => form.removeEventListener("submit", onSubmit);
  }, []);
  const onBlur = (event: ReactFocusEvent<HTMLDivElement>): void => {
    const next: Node | null = event.relatedTarget instanceof globalThis.Node ? event.relatedTarget : null;
    if (event.currentTarget.contains(next)) return;
    setFocused(false);
    setLeft(true);
  };
  return {
    showError: Boolean(error) && (submitted || (edited && left && !focused)),
    markEdited,
    root,
    handlers: {
      onInputCapture: markEdited,
      onChangeCapture: markEdited,
      onFocusCapture: () => setFocused(true),
      onBlurCapture: onBlur,
    },
  };
}

export const FieldRowContext = createContext(false);

export function FieldLabel({ id, children, disabled, action }: { id?: string; children: ReactNode; disabled?: boolean; action?: ReactNode }) {
  const label: ReactNode = <span id={id} className={s.label} data-disabled={disabled ? "" : undefined}>{children}</span>;
  return action ? <div className={s.labelRow}>{label}{action}</div> : label;
}

export function FieldGroup({ label, action, error, children }: { label: ReactNode; action?: ReactNode; error?: ReactNode; children: ReactNode }) {
  const id: string = useId();
  return <div className={s.field} role="group" aria-labelledby={id}>
    <FieldLabel id={id} action={action}>{label}</FieldLabel>
    {children}
    {error && <div className={s.error} role="alert"><AlertIcon /><span>{error}</span></div>}
  </div>;
}

function useText(props: { value?: string; defaultValue?: string; onValueChange?: (value: string) => void }): [string, (value: string) => void] {
  const [own, setOwn] = useState(props.defaultValue ?? "");
  const value = props.value ?? own;
  return [value, (next) => {
    if (props.value === undefined) setOwn(next);
    props.onValueChange?.(next);
  }];
}

export function FieldFrame({ label, labelAction, description, error, disabled, className, footer, children }: FieldProps & { footer?: ReactNode; children: ReactNode }) {
  const message: ReactNode = error === true ? null : error;
  const shown = useRef<ReactNode>(message);
  const inRow: boolean = useContext(FieldRowContext);
  const state = useFieldError(error);
  if (message) shown.current = message;
  const title: ReactNode = label && <Field.Label className={s.label}>{label}</Field.Label>;
  return (
    <Field.Root ref={state.root} {...state.handlers} className={cx(s.field, inRow && s.subgrid, className)} disabled={disabled} invalid={state.showError}>
      <FieldEditContext.Provider value={{ markEdited: state.markEdited }}>
        {labelAction ? <div className={s.labelRow}>{title}{labelAction}</div> : title}
        {children}
        <Field.Error className={s.error} match={state.showError && Boolean(message)}>
          <AlertIcon />
          <span>{shown.current}</span>
        </Field.Error>
        {(description || footer) && (
          <div className={s.footer}>
            {description && <Field.Description className={s.description}>{description}</Field.Description>}
            {footer}
          </div>
        )}
      </FieldEditContext.Provider>
    </Field.Root>
  );
}

export function TextField({ label, labelAction, description, error, disabled, className, leading, prefix, suffix, action, size = "md", mono, ...input }: TextProps & { leading?: ReactNode; prefix?: string; suffix?: string; action?: ReactNode; type?: "text" | "email" | "url" }) {
  const [value, setValue] = useText(input);
  const control = (
      <div className={cx(s.shell, size === "sm" && s.sm)}>
        {prefix && <span className={s.affix}>{prefix}</span>}
        {leading && <span className={s.leading}>{leading}</span>}
        <Field.Control
          aria-label={input.ariaLabel}
          className={cx(s.input, mono && s.mono)}
          type={input.type ?? "text"}
          value={value}
          onValueChange={(next) => setValue(String(next))}
          placeholder={input.placeholder}
          name={input.name}
          required={input.required}
          autoFocus={input.autoFocus}
          readOnly={input.readOnly}
          spellCheck={false}
        />
        {suffix && <span className={s.affix}>{suffix}</span>}
      </div>
  );
  return (
    <FieldFrame label={label} labelAction={labelAction} description={description} error={error} disabled={disabled} className={className}>
      {action ? <div className={s.controlRow}>{control}{action}</div> : control}
    </FieldFrame>
  );
}

export function ReadOnlyField({ label, labelAction, description, error, disabled, className, block, children }: FieldProps & { block?: boolean; children: ReactNode }) {
  return (
    <FieldFrame label={label} labelAction={labelAction} description={description} error={error} disabled={disabled} className={className}>
      <div className={cx(s.shell, s.readOnly)}>
        {block ? <div className={s.value}>{children}</div> : <span className={s.value}>{children}</span>}
      </div>
    </FieldFrame>
  );
}

export function TextArea({ label, labelAction, description, error, disabled, className, maxLength, mono, rows, ...input }: TextProps & { maxLength?: number; rows?: number }) {
  const [value, setValue] = useText(input);
  const counter = maxLength === undefined ? undefined : (
    <span className={s.counter} data-over={value.length > maxLength ? "" : undefined}>{value.length} / {maxLength}</span>
  );
  return (
    <FieldFrame label={label} labelAction={labelAction} description={description} error={error} disabled={disabled} className={className} footer={counter}>
      <div className={s.shell}>
        <Field.Control
          render={<textarea rows={rows} />}
          aria-label={input.ariaLabel}
          className={cx(s.input, s.textarea, mono && s.mono)}
          value={value}
          onValueChange={(next) => setValue(String(next))}
          placeholder={input.placeholder}
          name={input.name}
          required={input.required}
          autoFocus={input.autoFocus}
        />
      </div>
    </FieldFrame>
  );
}

export function PasswordField({ label, description, error, disabled, className, ...input }: TextProps) {
  const [value, setValue] = useText(input);
  const [visible, setVisible] = useState(false);
  const [caps, setCaps] = useState(false);
  const track = (event: KeyboardEvent<HTMLInputElement>) => setCaps(event.getModifierState("CapsLock"));
  return (
    <FieldFrame
      label={label}
      description={description}
      error={error}
      disabled={disabled}
      className={className}
      footer={caps && <span className={s.hint}>Caps Lock is on</span>}
    >
      <div className={s.shell}>
        <Field.Control
          className={cx(s.input, visible && s.mono)}
          type={visible ? "text" : "password"}
          value={value}
          onValueChange={(next) => setValue(String(next))}
          onKeyDown={track}
          onKeyUp={track}
          onBlur={() => setCaps(false)}
          placeholder={input.placeholder}
          name={input.name}
          autoComplete="off"
          spellCheck={false}
        />
        <span className={s.trailing}>
          <button type="button" className={s.iconButton} disabled={disabled} onClick={() => setVisible((v) => !v)} aria-label={visible ? "Hide password" : "Show password"}>
            <span className={s.swap}>
              <EyeIcon data-off={visible ? "" : undefined} />
              <EyeOffIcon data-off={visible ? undefined : ""} />
            </span>
          </button>
        </span>
      </div>
    </FieldFrame>
  );
}

export function SearchField({ label, description, error, disabled, className, shortcut, size = "md", ...input }: TextProps & { shortcut?: string }) {  const [value, setValue] = useText(input);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!shortcut) return;
    const key = shortcut.at(-1)!.toLowerCase();
    const onKey = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === key) {
        event.preventDefault();
        ref.current?.focus();
        ref.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcut]);
  return (
    <FieldFrame label={label} description={description} error={error} disabled={disabled} className={className}>
      <div className={cx(s.shell, size === "sm" && s.sm)}>
        <span className={s.leading}><SearchIcon /></span>
        <Field.Control
          ref={ref}
          className={s.input}
          type="text"
          role="searchbox"
          aria-label={input.ariaLabel}
          value={value}
          onValueChange={(next) => setValue(String(next))}
          onKeyDown={(event) => {
            if (event.key === "Escape" && value) {
              event.preventDefault();
              setValue("");
            }
          }}
          placeholder={input.placeholder ?? "Search"}
          spellCheck={false}
        />
        <span className={cx(s.trailing, s.stack)}>
          {shortcut && <kbd className={s.kbd} data-hidden={value ? "" : undefined}>{shortcut}</kbd>}
          <button
            type="button"
            className={cx(s.iconButton, s.clear)}
            data-hidden={value ? undefined : ""}
            tabIndex={value ? 0 : -1}
            onClick={() => {
              setValue("");
              ref.current?.focus();
            }}
            aria-label="Clear search"
          >
            <XIcon size="xs" bold />
          </button>
        </span>
      </div>
    </FieldFrame>
  );
}

export function SearchTrigger({ label = "Search", shortcut, disabled, onClick }: {
  label?: string; shortcut?: string; disabled?: boolean; onClick?(): void;
}) {
  return <button type="button" className={s.searchTrigger} disabled={disabled} onClick={onClick} aria-keyshortcuts="Control+k Meta+k">
    <SearchIcon />
    <span className={s.searchLabel}>{label}</span>
    {shortcut && <kbd className={s.kbd}>{shortcut}</kbd>}
  </button>;
}

export const FileInput = forwardRef<HTMLInputElement, ComponentProps<"input">>(function FileInput({ className, ...props }, ref) {
  return <input ref={ref} type="file" className={[s.fileInput, className].filter(Boolean).join(" ")} {...props} />;
});
