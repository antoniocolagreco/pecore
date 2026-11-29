import { appName } from "@pecore/schemas";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { Outlet } from "react-router";
import { call } from "../api/client";
import { useAction, useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { ErrorText } from "../components/ui";
import { Button, IconButton } from "../ds/button";
import { CodeBlock } from "../ds/data";
import { Alert } from "../ds/feedback";
import { BellIcon, BookIcon, BoxIcon, FactoryIcon, FolderIcon, GearIcon, ListIcon, PauseIcon, PlayIcon, SidebarIcon, SparkIcon } from "../ds/icons";
import { AppAlerts, AppContent, AppToolbar, Sidebar, SidebarBrand, SidebarExtra, SidebarGroup, SidebarLink } from "../ds/nav";
import { ChatPanel } from "../screens/AssistantChat";
import { CommandPalette } from "./CommandPalette";
import { SetupBanner } from "./SetupBanner";
import { SidebarSlot } from "./sidebar";
import { useHistoryShortcuts } from "./useHistoryShortcuts";
import s from "./Layout.module.css";

type Badge = "notifications";

const nav: { group: string | null; items: { to: string; label: string; icon: ReactNode; badge?: Badge }[] }[] = [
  {
    group: null,
    items: [
      { to: "/", label: "Factory", icon: <FactoryIcon size="md" /> },
      { to: "/projects", label: "Projects", icon: <FolderIcon size="md" /> },
      { to: "/jobs", label: "Jobs", icon: <ListIcon size="md" /> },
      { to: "/notifications", label: "Notifications", icon: <BellIcon size="md" />, badge: "notifications" },
      { to: "/templates", label: "Templates", icon: <BookIcon size="md" /> },
      { to: "/agents", label: "Agents", icon: <SparkIcon size="md" /> },
      { to: "/settings", label: "Settings", icon: <GearIcon size="md" /> },
      { to: "/showcase", label: "Showcase", icon: <BoxIcon size="md" /> },
    ],
  },
];

export function Layout() {
  useHistoryShortcuts();
  const connected = useConnected();
  const [menu, setMenu] = useState<boolean>(false);
  const [chatWidth, setChatWidth] = useState<number>();
  const chatDragOffset = useRef<number>(0);
  useEffect(() => {
    const narrow: MediaQueryList = window.matchMedia("(width < 1024px)");
    const collapse = (event: MediaQueryListEvent): void => {
      if (event.matches) setMenu(false);
    };
    narrow.addEventListener("change", collapse);
    return () => narrow.removeEventListener("change", collapse);
  }, []);
  const status = useData(() => call("getStatus"), [], (m) => m.type === "queue.updated" || m.type === "job.updated" || m.type === "notify");
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const pause = useAction(() => (status.data?.globalPause ? call("playAll") : call("pauseAll")).then(status.reload));
  const st = status.data;
  const counts: Record<Badge, { value: number; label: string }> = {
    notifications: { value: st?.notifications ?? 0, label: `${st?.notifications ?? 0} new` },
  };

  return (
    <div className={s.shell} data-menu-collapsed={menu ? undefined : ""} style={chatWidth === undefined ? undefined : { "--chat-width": `${chatWidth}px` } as CSSProperties}>
      <Sidebar label="Main" collapsed={!menu}>
        <SidebarBrand action={<IconButton label={menu ? "Hide menu" : "Show menu"} aria-expanded={menu} icon={<SidebarIcon />} onClick={() => setMenu((open) => !open)} />}>
          {appName}
        </SidebarBrand>
        {nav.map((g) => (
          <SidebarGroup key={g.group ?? "main"} title={g.group ?? undefined}>
            {g.items.map((i) => (
              <SidebarLink key={i.to} to={i.to} end={i.to === "/"} collapsed={!menu} icon={i.icon} label={i.label}
                count={i.badge ? counts[i.badge] : undefined} />
            ))}
          </SidebarGroup>
        ))}
        <SidebarExtra ref={setSlot} />
      </Sidebar>
      <div className={s.main}>
        <AppToolbar>
          <CommandPalette />
          <IconButton
            label={st?.globalPause ? "Play all" : "Pause all"}
            data-tone={st?.globalPause ? "warning" : undefined}
            icon={st?.globalPause ? <PlayIcon /> : <PauseIcon />}
            onClick={() => void pause.run()}
            disabled={!connected || pause.busy}
          />
        </AppToolbar>
        <AppAlerts>
          {!connected && <Alert tone="danger" title="Disconnected from the engine">Reconnecting… Controls are disabled and data may be stale.</Alert>}
          <SetupBanner />
          {st?.globalPause && (
            <Alert tone="warning" title="Global pause is on" actions={<Button size="sm" onClick={() => void pause.run()} disabled={!connected}>Play</Button>}>
              Running jobs hold and queued jobs do not start.
            </Alert>
          )}
          {pause.error && <ErrorText error={pause.error} />}
          {st && st.homeFindings.length > 0 && (
            <Alert tone="warning" title="Login files can be read by other users">
              {st.homeFindings.map((f) => f.path).join(", ")}
              <CodeBlock>{st.homeFindings.map((f) => f.fix.join(" ")).join("\n")}</CodeBlock>
            </Alert>
          )}
        </AppAlerts>
        <AppContent disabled={!connected}>
          <SidebarSlot.Provider value={slot}>
            <Outlet />
          </SidebarSlot.Provider>
        </AppContent>
      </div>
      <div
        className={s.chatResize}
        role="separator"
        aria-label="Resize Assistant panel"
        aria-orientation="vertical"
        tabIndex={0}
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return;
          const handle: HTMLDivElement = event.currentTarget;
          const bounds: DOMRect = handle.getBoundingClientRect();
          chatDragOffset.current = event.clientX - (bounds.left + bounds.width / 2);
          handle.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const handle: HTMLDivElement = event.currentTarget;
          if (!handle.hasPointerCapture(event.pointerId)) return;
          const right: number = handle.parentElement!.getBoundingClientRect().right;
          setChatWidth(right - event.clientX + chatDragOffset.current);
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          const handle: HTMLDivElement = event.currentTarget;
          const bounds: DOMRect = handle.getBoundingClientRect();
          const right: number = handle.parentElement!.getBoundingClientRect().right;
          setChatWidth(right - (bounds.left + bounds.width / 2) + (event.key === "ArrowLeft" ? 20 : -20));
        }}
      />
      <ChatPanel />
    </div>
  );
}
