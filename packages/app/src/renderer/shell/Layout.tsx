import { appName } from "@pecore/schemas";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { Outlet } from "react-router";
import { call } from "../api/client";
import { useAction, useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { IconButton } from "../ds/button";
import { BellIcon, BookIcon, BoxIcon, FactoryIcon, FolderIcon, GearIcon, ListIcon, NodesIcon, PauseIcon, PlayIcon, SidebarIcon, SparkIcon, UsageIcon } from "../ds/icons";
import { AppContent, AppMain, AppToolbar, PanelResizer, Sidebar, SidebarBrand, SidebarExtra, SidebarGroup, SidebarLink } from "../ds/nav";
import { ToastViewport, useToasts } from "../ds/overlay";
import { ChatPanel } from "../screens/AssistantChat";
import { CommandPalette } from "./CommandPalette";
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
      { to: "/usage", label: "Usage", icon: <UsageIcon size="md" /> },
      { to: "/notifications", label: "Notifications", icon: <BellIcon size="md" />, badge: "notifications" },
      { to: "/nodes", label: "Nodes", icon: <NodesIcon size="md" /> },
      { to: "/workflows", label: "Workflows", icon: <BookIcon size="md" /> },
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
  const status = useData(() => call("getStatus"), [], (m) => m.type === "queue.updated" || m.type === "job.updated" || m.type === "notify" || m.type === "questions.changed");
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const pause = useAction(() => (status.data?.globalPause ? call("playAll") : call("pauseAll")).then(status.reload));
  const st = status.data;
  const counts: Record<Badge, { value: number; label: string }> = {
    notifications: { value: st?.notifications ?? 0, label: `${st?.notifications ?? 0} new` },
  };
  const toasts = useToasts();
  const lastConnected = useRef(connected);
  const wasDisconnected = useRef(false);
  useEffect(() => {
    const previous: boolean = lastConnected.current;
    lastConnected.current = connected;
    if (previous === connected) return;
    if (!connected) {
      wasDisconnected.current = true;
      toasts.add({ title: "Disconnected from the engine", description: "Reconnecting… Controls are disabled and data may be stale." });
    } else if (wasDisconnected.current) {
      wasDisconnected.current = false;
      toasts.add({ title: "Connected to the engine", description: "Controls are enabled and data is up to date." });
    }
  }, [connected, toasts]);
  const findings = st?.homeFindings ?? [];
  const findingsKey: string = findings.map((finding) => `${finding.path}\n${finding.fix.join(" ")}`).join("\n");
  const findingsDescription: string = findings.map((finding) => `${finding.path}: ${finding.fix.join(" ")}`).join("\n");
  const lastFindings = useRef<string>("");
  useEffect(() => {
    if (!findingsKey) {
      lastFindings.current = "";
      return;
    }
    if (lastFindings.current === findingsKey) return;
    lastFindings.current = findingsKey;
    toasts.add({ title: "Login files can be read by other users", description: findingsDescription });
  }, [findingsKey, findingsDescription, toasts]);
  const lastPauseError = useRef<string | null>(null);
  useEffect(() => {
    if (!pause.error) {
      lastPauseError.current = null;
      return;
    }
    if (lastPauseError.current === pause.error) return;
    lastPauseError.current = pause.error;
    toasts.add({ title: "Could not change the global pause", description: pause.error });
  }, [pause.error, toasts]);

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
      <AppMain>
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
        <AppContent disabled={!connected}>
          <SidebarSlot.Provider value={slot}>
            <Outlet />
          </SidebarSlot.Provider>
        </AppContent>
        <ToastViewport />
      </AppMain>
      <PanelResizer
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
