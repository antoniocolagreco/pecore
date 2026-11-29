import { Command } from "cmdk";
import type { ComponentProps, ReactNode } from "react";
import s from "./command.module.css";

export function CommandSurface({ label, children, onValueChange, onKeyDown }: {
  label: string; children: ReactNode; onValueChange?(value: string): void; onKeyDown?: ComponentProps<"div">["onKeyDown"];
}) {
  return <Command shouldFilter={false} label={label} className={s.command} onValueChange={onValueChange} onKeyDown={onKeyDown}>{children}</Command>;
}

export function CommandInput({ value, onValueChange, placeholder, disabled }: {
  value: string; onValueChange(value: string): void; placeholder?: string; disabled?: boolean;
}) {
  return <Command.Input className={s.input} disabled={disabled} value={value} onValueChange={onValueChange} placeholder={placeholder} />;
}

export function CommandResults({ label, children }: { label: string; children: ReactNode }) {
  return <Command.List className={s.results} aria-label={label}>{children}</Command.List>;
}

export function CommandEmpty({ children }: { children: ReactNode }) {
  return <Command.Empty className={s.empty}>{children}</Command.Empty>;
}

export function CommandRow({ value, disabled, title, onSelect, children }: {
  value: string; disabled?: boolean; title?: string; onSelect(): void; children: ReactNode;
}) {
  return <Command.Item className={s.item} value={value} disabled={disabled} title={title} onSelect={onSelect}>{children}</Command.Item>;
}
