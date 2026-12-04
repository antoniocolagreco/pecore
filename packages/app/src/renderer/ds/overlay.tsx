import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Popover } from "@base-ui/react/popover";
import { Toast } from "@base-ui/react/toast";
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import type { ComponentProps, CSSProperties, ReactElement, ReactNode } from "react";
import { useEffect, useId, useRef } from "react";
import { AlertIcon, BellIcon, CheckCircleIcon, InfoIcon, XIcon } from "./icons";
import s from "./overlay.module.css";

export function Tooltip({ content, shortcut, side = "bottom", delay, children }: { content: ReactNode; shortcut?: string; side?: "top" | "bottom" | "left" | "right"; delay?: number; children: ReactElement }) {
  return (
    <BaseTooltip.Root disableHoverablePopup>
      <BaseTooltip.Trigger render={children} delay={delay} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner side={side} sideOffset={6} style={{ zIndex: 70 }}>
          <BaseTooltip.Popup className={s.tooltip}>
            {content}
            {shortcut && <span className={s.shortcut}>{shortcut}</span>}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}

export function TooltipProvider({ children }: { children: ReactNode }) {
  return <BaseTooltip.Provider delay={450} closeDelay={80}>{children}</BaseTooltip.Provider>;
}

export function FieldHelp({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger className={s.helpTrigger} aria-label={`About ${title}`}><InfoIcon /></Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className={s.helpPositioner} align="start" sideOffset={6}>
          <Popover.Popup className={s.helpPopup} initialFocus={false}>
            <Popover.Title className={s.helpTitle}>{title}</Popover.Title>
            <Popover.Description className={s.helpText}>{children}</Popover.Description>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function Dialog({
  open, onOpenChange, title, description, children, footer, width, initialFocus, footerLayout = "end",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  width?: number;
  initialFocus?: ComponentProps<typeof BaseDialog.Popup>["initialFocus"];
  footerLayout?: "end" | "split";
}) {
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={s.backdrop} />
        <BaseDialog.Popup className={s.dialog} initialFocus={initialFocus} style={width ? ({ "--dialog-width": `${width}px` } as CSSProperties) : undefined}>
          <div className={s.dialogHeader}>
            <BaseDialog.Title className={s.dialogTitle}>{title}</BaseDialog.Title>
            {description && <BaseDialog.Description className={s.dialogDescription}>{description}</BaseDialog.Description>}
          </div>
          {children && <div className={s.dialogBody}>{children}</div>}
          {footer && <div className={s.dialogFooter} data-layout={footerLayout}>{footer}</div>}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

export type MenuEntry =
  | { label: ReactNode; icon?: ReactNode; shortcut?: string; onSelect: () => void; disabled?: boolean; danger?: boolean }
  | "separator";

export function Menu({ trigger, items, align = "start" }: { trigger: ReactElement; items: MenuEntry[]; align?: "start" | "center" | "end" }) {
  return (
    <BaseMenu.Root>
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner sideOffset={6} align={align} style={{ zIndex: 50 }}>
          <BaseMenu.Popup className={s.menu}>
            {items.map((item, i) =>
              item === "separator" ? (
                <BaseMenu.Separator key={i} className={s.menuSeparator} />
              ) : (
                <BaseMenu.Item key={i} className={`${s.menuItem} ${item.danger ? s.menuItemDanger : ""}`} onClick={item.onSelect} disabled={item.disabled}>
                  {item.icon}
                  <span>{item.label}</span>
                  {item.shortcut && <span className={s.menuShortcut}>{item.shortcut}</span>}
                </BaseMenu.Item>
              ),
            )}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

export type ToastTone = "accent" | "success" | "warning" | "danger" | "neutral";
export type ToastAction = { label: string; onClick(): void; disabled?: boolean };
export type ToastMessage = {
  id: string;
  title: string;
  description?: string;
  tone?: ToastTone;
  timeout?: number;
  action?: ToastAction;
  priority?: "low" | "high";
};

const toneIcons: Record<ToastTone, ReactNode> = {
  accent: <InfoIcon />,
  success: <CheckCircleIcon />,
  warning: <AlertIcon />,
  danger: <AlertIcon />,
  neutral: <BellIcon />,
};

function toastTone(type: string | undefined): ToastTone {
  if (type === "success" || type === "warning" || type === "danger" || type === "neutral") return type;
  if (type === "error") return "danger";
  return "accent";
}

function ToastList() {
  const { toasts } = Toast.useToastManager();
  return toasts.map((toast) => {
    const tone: ToastTone = toastTone(toast.type);
    return (
      <Toast.Root key={toast.id} toast={toast} className={s.toast} swipeDirection={toast.timeout === 0 ? [] : ["right", "down"]}>
        <Toast.Content className={s.toastContent}>
          <span className={s.toastIcon}>{toneIcons[tone]}</span>
          <div className={s.toastText}>
            <Toast.Title className={s.toastTitle} />
            <Toast.Description className={s.toastDescription} />
          </div>
          {toast.actionProps && <Toast.Action className={s.toastAction} />}
          <Toast.Close className={s.toastClose} aria-label="Dismiss"><XIcon size="xs" /></Toast.Close>
        </Toast.Content>
      </Toast.Root>
    );
  });
}

const toastManager = Toast.createToastManager();

export function ToastProvider({ children }: { children: ReactNode }) {
  useEffect(() => () => toastManager.close(), []);
  return <Toast.Provider toastManager={toastManager} limit={6} timeout={6000}>{children}</Toast.Provider>;
}

export function ToastViewport() {
  return <Toast.Viewport className={s.toasts}><ToastList /></Toast.Viewport>;
}

export const useToasts = Toast.useToastManager;

function toastSignature(message: ToastMessage): string {
  return [
    message.id,
    message.title,
    message.description ?? "",
    message.tone ?? "",
    message.timeout ?? "",
    message.priority ?? "",
    message.action?.label ?? "",
    message.action?.disabled ? "1" : "0",
  ].join("\u0000");
}

export function useToastMessages(messages: readonly ToastMessage[]): void {
  const latest = useRef<readonly ToastMessage[]>(messages);
  latest.current = messages;
  const actions = useRef<Map<string, ToastAction>>(new Map());
  const actionMap = new Map<string, ToastAction>();
  for (const message of messages) if (message.action) actionMap.set(message.id, message.action);
  actions.current = actionMap;
  const active = useRef<Set<string>>(new Set());
  const signature: string = messages.map(toastSignature).join("\u0001");

  useEffect(() => {
    const { add, close } = toastManager;
    const current: readonly ToastMessage[] = latest.current;
    const next: Set<string> = new Set(current.map(({ id }) => id));
    for (const message of current) {
      const action: ToastAction | undefined = actions.current.get(message.id);
      add({
        id: message.id,
        title: message.title,
        description: message.description,
        type: message.tone ?? "accent",
        timeout: message.timeout,
        priority: message.priority,
        actionProps: action ? {
          children: action.label,
          disabled: action.disabled,
          onClick: () => actions.current.get(message.id)?.onClick(),
        } : undefined,
      });
    }
    for (const id of [...active.current]) {
      if (next.has(id)) continue;
      close(id);
      active.current.delete(id);
    }
    active.current = next;
  }, [signature]);

  useEffect(() => () => {
    for (const id of [...active.current]) toastManager.close(id);
    active.current.clear();
  }, []);
}

export function useToastMessage(message: ToastMessage | null): void {
  useToastMessages(message ? [message] : []);
}

export function usePersistentErrorToast(title: string, description: string | null, action?: ToastAction): void {
  const id: string = useId();
  useToastMessage(description ? { id, title, description, tone: "danger", timeout: 0, action } : null);
}
