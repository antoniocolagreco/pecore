import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Popover } from "@base-ui/react/popover";
import { Toast } from "@base-ui/react/toast";
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import type { ComponentProps, CSSProperties, ReactElement, ReactNode } from "react";
import { createContext, useContext, useEffect, useId, useMemo, useRef } from "react";
import { Button } from "./button";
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
          {toast.actionProps && <span className={s.toastActionSlot}><Toast.Action render={<Button size="sm" variant="secondary" />} /></span>}
          <Toast.Close className={s.toastClose} aria-label="Dismiss"><XIcon size="xs" /></Toast.Close>
        </Toast.Content>
      </Toast.Root>
    );
  });
}

type ToastWriter = Pick<ReturnType<typeof Toast.useToastManager>, "add" | "close" | "update">;

const ToastWriterContext = createContext<ToastWriter | null>(null);
const toastManager = Toast.createToastManager();

function ToastWriterBridge({ children }: { children: ReactNode }) {
  const manager = Toast.useToastManager();
  const writer = useMemo<ToastWriter>(() => ({
    add: manager.add,
    close: manager.close,
    update: manager.update,
  }), [manager.add, manager.close, manager.update]);
  return <ToastWriterContext.Provider value={writer}>{children}</ToastWriterContext.Provider>;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  useEffect(() => () => toastManager.close(), []);
  return <Toast.Provider toastManager={toastManager} limit={6} timeout={6000}>
    <ToastWriterBridge>{children}</ToastWriterBridge>
  </Toast.Provider>;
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

function actionProps(actions: { current: Map<string, ToastAction> }, id: string): Parameters<ToastWriter["add"]>[0]["actionProps"] {
  const action: ToastAction | undefined = actions.current.get(id);
  return action ? {
    children: action.label,
    disabled: action.disabled,
    onClick: () => actions.current.get(id)?.onClick(),
  } : undefined;
}

export function useToastMessages(messages: readonly ToastMessage[]): void {
  const writer = useContext(ToastWriterContext) ?? toastManager;
  const latest = useRef<readonly ToastMessage[]>(messages);
  latest.current = messages;
  const actions = useRef<Map<string, ToastAction>>(new Map());
  const actionMap = new Map<string, ToastAction>();
  for (const message of messages) if (message.action) actionMap.set(message.id, message.action);
  actions.current = actionMap;
  const active = useRef<Set<string>>(new Set());
  const sent = useRef<Map<string, ToastMessage>>(new Map());
  const dismissed = useRef<Map<string, string>>(new Map());
  const signature: string = messages.map(toastSignature).join("\u0001");

  useEffect(() => {
    const current: readonly ToastMessage[] = latest.current;
    const next: Set<string> = new Set(current.map(({ id }) => id));
    for (const message of current) {
      const { id } = message;
      const dismissedSignature: string | undefined = dismissed.current.get(id);
      if (dismissedSignature !== undefined) {
        if (dismissedSignature === toastSignature(message)) continue;
        dismissed.current.delete(id);
      }
      const previous: ToastMessage | undefined = sent.current.get(id);
      if (!active.current.has(id) || !previous) {
        writer.add({
          id,
          title: message.title,
          description: message.description,
          type: message.tone ?? "accent",
          timeout: message.timeout,
          priority: message.priority,
          actionProps: actionProps(actions, id),
          onClose: () => {
            active.current.delete(id);
            sent.current.delete(id);
            const currentMessage: ToastMessage | undefined = latest.current.find((item) => item.id === id);
            dismissed.current.set(id, currentMessage ? toastSignature(currentMessage) : "");
          },
        });
        active.current.add(id);
        sent.current.set(id, message);
        continue;
      }
      if (toastSignature(previous) === toastSignature(message)) continue;
      const updates: Parameters<ToastWriter["update"]>[1] = {};
      if (previous.title !== message.title) updates.title = message.title;
      if (previous.description !== message.description) updates.description = message.description;
      const previousType: string = previous.tone ?? "accent";
      const nextType: string = message.tone ?? "accent";
      if (previousType !== nextType) updates.type = nextType;
      if (previous.timeout !== message.timeout) updates.timeout = message.timeout;
      if (previous.priority !== message.priority) updates.priority = message.priority;
      if (previous.action?.label !== message.action?.label || previous.action?.disabled !== message.action?.disabled) {
        updates.actionProps = actionProps(actions, id);
      }
      writer.update(id, updates);
      sent.current.set(id, message);
    }
    for (const id of [...active.current]) {
      if (next.has(id)) continue;
      writer.close(id);
      active.current.delete(id);
      sent.current.delete(id);
    }
    for (const id of [...dismissed.current.keys()]) {
      if (!next.has(id)) dismissed.current.delete(id);
    }
  }, [signature, writer]);

  useEffect(() => () => {
    for (const id of [...active.current]) writer.close(id);
    active.current.clear();
    sent.current.clear();
    dismissed.current.clear();
  }, [writer]);
}

export function useToastMessage(message: ToastMessage | null): void {
  useToastMessages(message ? [message] : []);
}

export function usePersistentErrorToast(title: string, description: string | null): void {
  const id: string = useId();
  useToastMessage(description ? { id, title, description, tone: "danger", timeout: 0 } : null);
}
