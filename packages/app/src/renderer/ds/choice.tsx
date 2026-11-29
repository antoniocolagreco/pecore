import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup as BaseRadioGroup } from "@base-ui/react/radio-group";
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { forwardRef, useEffect, useId, useState } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import s from "./choice.module.css";
import { CheckIcon, CopyIcon } from "./icons";

type Toggle = {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  label: ReactNode;
  detail?: ReactNode;
};

function Text({ label, detail }: { label: ReactNode; detail?: ReactNode }) {
  return (
    <span className={s.optionText}>
      <span>{label}</span>
      {detail && <span className={s.optionDetail}>{detail}</span>}
    </span>
  );
}

export function Checkbox({ label, detail, indeterminate, ...props }: Toggle & { indeterminate?: boolean }) {
  return (
    <label className={s.option} data-disabled={props.disabled ? "" : undefined}>
      <BaseCheckbox.Root className={s.box} indeterminate={indeterminate} {...props}>
        <BaseCheckbox.Indicator className={s.check} keepMounted>
          <svg width="14" height="14" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d={indeterminate ? "M3 6h6" : "m2.5 6.25 2.25 2.25L9.5 3.5"} pathLength={16} />
          </svg>
        </BaseCheckbox.Indicator>
      </BaseCheckbox.Root>
      <Text label={label} detail={detail} />
    </label>
  );
}

export function RadioGroup({
  label, options, value, defaultValue, onValueChange, disabled,
}: {
  label?: ReactNode;
  options: { value: string; label: ReactNode; detail?: ReactNode; disabled?: boolean }[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <BaseRadioGroup
      className={s.group}
      aria-labelledby={label ? id : undefined}
      value={value}
      defaultValue={defaultValue}
      onValueChange={(next) => onValueChange?.(next as string)}
      disabled={disabled}
    >
      {label && <div id={id} className={s.groupLabel}>{label}</div>}
      {options.map((o) => (
        <label key={o.value} className={s.option} data-disabled={disabled || o.disabled ? "" : undefined}>
          <Radio.Root value={o.value} className={`${s.box} ${s.radio}`} disabled={o.disabled}>
            <span className={s.dot} />
          </Radio.Root>
          <Text label={o.label} detail={o.detail} />
        </label>
      ))}
    </BaseRadioGroup>
  );
}

export function Switch({ label, detail, ...props }: Toggle) {
  return (
    <label className={s.switchRow}>
      <Text label={label} detail={detail} />
      <BaseSwitch.Root className={s.switch} {...props}>
        <BaseSwitch.Thumb className={s.thumb} />
      </BaseSwitch.Root>
    </label>
  );
}

export function Chips({ label, children }: { label: string; children: ReactNode }) {
  return <div className={s.chips} role="group" aria-label={label}>{children}</div>;
}

export const Chip = forwardRef<HTMLButtonElement, Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> & { pressed?: boolean; variant?: "copy" }>(function Chip({ pressed, variant, ...rest }, ref) {
  return <button ref={ref} type="button" className={variant === "copy" ? `${s.chip} ${s.copyChip}` : s.chip} aria-pressed={pressed} {...rest} />;
});

export function CopyChip({ label, value }: { label: string; value: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (status === "idle") return;
    const timer = window.setTimeout(() => setStatus("idle"), 3000);
    return () => window.clearTimeout(timer);
  }, [status]);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  };
  return (
    <>
      <Chip variant="copy" aria-label={`Copy ${label}: ${value}`} title={`Copy ${label}: ${value}`}
        data-copied={status === "copied" || undefined} data-failed={status === "failed" || undefined} onClick={() => void copy()}>
        <span className={s.copyChipText}>{label}: {value}</span>
        {status === "copied" ? <CheckIcon size="xs" /> : <CopyIcon size="xs" />}
      </Chip>
      <span className={s.copyChipStatus} data-tone={status === "failed" ? "danger" : status === "copied" ? "success" : undefined} role="status" aria-live="polite">
        {status === "copied" ? "Copied to clipboard" : status === "failed" ? "Could not copy to clipboard." : ""}
      </span>
    </>
  );
}
