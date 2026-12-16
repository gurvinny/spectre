/**
 * App shell. Wide screens get a header with the full navigation; narrower
 * screens get a compact header, a bottom tab bar and a menu drawer for the rest.
 * Everything authed renders inside the shared live-feed provider.
 * Author: gurvinny
 */
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Radar, AudioLines, Orbit, Activity, Boxes, ShieldAlert, Cpu, Settings2, Settings, Search,
  Menu as MenuIcon, X, ChevronRight, Lock,
} from "lucide-react";
import { LiveProvider, useLive } from "@/components/LiveProvider";
import { SpectreLockup } from "@/components/SpectreMark";
import { CommandPalette, OPEN_SEARCH_EVENT } from "@/components/CommandPalette";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { EXPERIMENTAL, visibleNav } from "@/lib/flags";
import { useModKey } from "@/hooks/useModKey";
import { WazuhTooltip, WAZUH_DOT } from "@/components/WazuhStatus";
import { WAZUH_WORD, capsuleText, wazuhView, type WazuhView } from "@/lib/wazuh";

const NAV_ALL = [
  { href: "/", label: "Command Center", icon: Radar },
  { href: "/spectrum", label: "Spectrum", icon: AudioLines },
  { href: "/live", label: "Live Feed", icon: Activity },
  { href: "/inventory", label: "Inventory", icon: Boxes },
  { href: "/threats", label: "Threats", icon: ShieldAlert },
  { href: "/boards", label: "Boards", icon: Cpu },
  { href: "/settings", label: "Settings", icon: Settings2 },
  { href: "/battlespace", label: "RF Battlespace", icon: Orbit, experimental: true },
];
const NAV = visibleNav(NAV_ALL, EXPERIMENTAL);
/** Desktop puts Settings behind the gear at the end of the header. */
const DESKTOP_NAV = NAV.filter((n) => n.href !== "/settings");

/** The bottom tab bar on narrow screens; everything else is in the menu. */
const TABS = [
  { href: "/", label: "Overview", icon: Radar },
  { href: "/spectrum", label: "Spectrum", icon: AudioLines },
  { href: "/threats", label: "Threats", icon: ShieldAlert },
];

const openSearch = () => window.dispatchEvent(new Event(OPEN_SEARCH_EVENT));

async function lockConsole() {
  await api.post("/api/logout");
  location.reload();
}

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

const WAZUH_TINT: Record<WazuhView, string> = {
  ok: "bg-primary-soft text-primary",
  stale: "bg-warning-soft text-warning",
  error: "bg-high-soft text-critical",
  off: "bg-field text-muted",
  waiting: "bg-field text-muted",
  unknown: "bg-field text-muted",
};

/**
 * Link state and Wazuh forwarding in one capsule. The left half is ARMED when
 * the stream is live, otherwise what it is doing; the right half is the
 * sensor's forwarding state and leads to Settings > Wazuh.
 */
function StatusCapsule({ phone = false }: { phone?: boolean }) {
  const { conn, overview, overviewStale } = useLive();
  const pathname = usePathname();
  const live = conn === "live";
  const label = live ? "ARMED" : conn === "connecting" ? "LINKING" : "LINK DOWN";
  const tone = live
    ? "bg-primary-soft text-primary"
    : conn === "connecting"
      ? "bg-warning-soft text-warning"
      : "bg-high-soft text-critical";
  const status = overview?.wazuh;
  const view = wazuhView(status, live && !overviewStale);
  const text = capsuleText(view, phone);
  return (
    <span className="inline-flex items-stretch h-7 font-mono text-xs font-medium whitespace-nowrap">
      <span
        role="status"
        aria-live="polite"
        className={cn("inline-flex items-center gap-1.5 px-2.5 xl:px-3.5 rounded-l-[0.375rem]", tone)}
      >
        <span className={cn("w-1.5 h-1.5 rounded-full bg-current max-[359px]:hidden", live && "armed-dot")} aria-hidden="true" />
        {label}
      </span>
      <Link
        href="/settings#wazuh"
        data-testid="wazuh-pill"
        aria-label={`Wazuh forwarding: ${WAZUH_WORD[view].toLowerCase()}`}
        onClick={(e) => {
          // Already on Settings: a hash-only push does not fire hashchange, so set it directly.
          if (pathname === "/settings") {
            e.preventDefault();
            window.location.hash = "wazuh";
          }
        }}
        className={cn(
          "group relative inline-flex items-center gap-1.5 rounded-r-[0.375rem] border-l border-[var(--spectre-chrome)]",
          phone ? "px-2" : "px-3",
          WAZUH_TINT[view],
        )}
      >
        <span className={cn("w-1.5 h-1.5 rounded-full", WAZUH_DOT[view])} aria-hidden="true" />
        {text && <span className={cn(phone && "max-[359px]:hidden")} aria-hidden="true">{text}</span>}
        {!phone && <WazuhTooltip view={view} status={status} />}
      </Link>
    </span>
  );
}

function DesktopHeader() {
  const pathname = usePathname();
  const modKey = useModKey();
  return (
    <header className="hidden xl:flex sticky top-0 z-30 h-[var(--spectre-desktop-header-height)] items-center gap-8 px-[var(--spectre-gutter)] bg-chrome border-b border-line">
      <Link href="/" aria-label="SPECTRE Command Center" className="shrink-0 flex items-center">
        <SpectreLockup height={32} />
      </Link>
      <nav aria-label="Primary" className="flex items-center gap-1 shrink-0">
        {DESKTOP_NAV.map(({ href, label }) => {
          const active = isActive(pathname, href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "h-10 inline-flex items-center px-3 rounded-[var(--spectre-control-radius)] text-ui font-normal whitespace-nowrap transition-colors",
                active ? "bg-primary-soft text-primary" : "text-muted hover:text-text hover:bg-field",
              )}
            >
              {label}
            </Link>
          );
        })}
      </nav>
      <div className="ml-auto flex-1 min-w-0 flex items-center justify-end gap-3">
        <StatusCapsule />
        <button
          type="button"
          onClick={openSearch}
          aria-label="Search devices, networks, detections"
          className="@container h-10 flex-1 min-w-48 max-w-[40rem] inline-flex items-center gap-2 px-3 rounded-[var(--spectre-control-radius)] border border-line bg-field text-muted text-sm hover:border-line-strong transition-colors"
        >
          <Search size={16} strokeWidth={2.5} aria-hidden="true" />
          {/* The box fills the free header space. Its label follows the box's own width
              (container query), not the viewport: the full prompt needs ~22rem. */}
          <span className="flex-1 text-left truncate" aria-hidden="true">
            <span className="@min-[22rem]:hidden">Search</span>
            <span className="hidden @min-[22rem]:inline">Search devices, networks, detections, or paste MACs</span>
          </span>
          <span className="flex gap-1" aria-hidden="true">
            <kbd className="font-mono text-micro border border-line rounded px-1.5 py-0.5 bg-surface">{modKey}</kbd>
            <kbd className="font-mono text-micro border border-line rounded px-1.5 py-0.5 bg-surface">K</kbd>
          </span>
        </button>
        <Link
          href="/settings"
          aria-label="Settings"
          title="Settings"
          aria-current={isActive(pathname, "/settings") ? "page" : undefined}
          className={cn(
            "h-10 w-10 inline-flex items-center justify-center rounded-[var(--spectre-control-radius)] border border-line transition-colors",
            isActive(pathname, "/settings") ? "bg-primary-soft text-primary border-transparent" : "bg-field text-muted hover:text-text hover:border-line-strong",
          )}
        >
          <Settings size={18} strokeWidth={2.5} aria-hidden="true" />
        </Link>
      </div>
    </header>
  );
}

function MobileHeader({ menuOpen, onMenu }: { menuOpen: boolean; onMenu: () => void }) {
  const icon =
    "h-11 w-11 inline-flex items-center justify-center rounded-[var(--spectre-control-radius)] border-2 border-line bg-chrome text-text hover:bg-field";
  return (
    <header className="xl:hidden sticky top-0 z-30 h-[var(--spectre-mobile-header-height)] flex items-center gap-2 px-4 bg-chrome border-b border-line">
      <Link href="/" aria-label="SPECTRE Command Center" className="shrink-0 flex items-center">
        <SpectreLockup height={24} />
      </Link>
      <StatusCapsule phone />
      <div className="ml-auto flex items-center gap-1.5">
        <button type="button" onClick={openSearch} aria-label="Search" className={icon}>
          <Search size={20} strokeWidth={2.5} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onMenu}
          aria-label="Menu"
          aria-expanded={menuOpen}
          aria-controls="spectre-menu"
          className={icon}
        >
          <MenuIcon size={20} strokeWidth={2.5} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}

function TabBar({ menuOpen, onMenu }: { menuOpen: boolean; onMenu: () => void }) {
  const pathname = usePathname();
  const onTab = TABS.some((t) => isActive(pathname, t.href));
  const tab = "flex-1 flex items-center justify-center min-h-11 py-1.5";
  const face = (active: boolean) =>
    cn(
      "flex flex-col items-center justify-center gap-0.5 min-w-[4.5rem] px-3 py-1.5 rounded-[var(--spectre-control-radius)] text-micro font-medium transition-colors",
      active ? "bg-primary-soft text-primary" : "text-muted hover:text-text",
    );
  return (
    <nav
      aria-label="Tabs"
      inert={menuOpen}
      className="xl:hidden fixed inset-x-0 bottom-0 z-30 h-[var(--spectre-mobile-tab-bar-height)] flex items-stretch px-2 pb-[env(safe-area-inset-bottom)] bg-chrome border-t border-line"
    >
      {TABS.map(({ href, label, icon: Icon }) => {
        const active = !menuOpen && isActive(pathname, href);
        return (
          <Link key={href} href={href} aria-current={active ? "page" : undefined} className={tab}>
            <span className={face(active)}>
              <Icon size={20} strokeWidth={2.25} aria-hidden="true" />
              {label}
            </span>
          </Link>
        );
      })}
      <button
        type="button"
        onClick={onMenu}
        aria-expanded={menuOpen}
        aria-controls="spectre-menu"
        className={tab}
      >
        <span className={face(menuOpen || !onTab)}>
          <MenuIcon size={20} strokeWidth={2.25} aria-hidden="true" />
          Menu
        </span>
      </button>
    </nav>
  );
}

function MenuDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const pathname = usePathname();
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>("a,button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key !== "Tab" || !panel.current) return;
      const items = panel.current.querySelectorAll<HTMLElement>("a,button");
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;
  const action =
    "min-h-11 w-full flex items-center justify-between gap-3 px-4 rounded-[var(--spectre-control-radius)] border-2 text-ui font-semibold transition-colors";
  return (
    <div className="xl:hidden fixed inset-0 z-40">
      <button
        type="button"
        aria-label="Close menu"
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 bg-[var(--spectre-scrim)]"
      />
      <div
        id="spectre-menu"
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="spectre-menu-title"
        className="absolute inset-x-4 top-[calc(var(--spectre-mobile-header-height)+1.5rem)] max-h-[calc(100dvh-var(--spectre-mobile-header-height)-2rem)] overflow-y-auto bg-surface border-2 border-line rounded-[var(--spectre-panel-radius)] shadow-[var(--spectre-shadow)] p-4"
      >
        <div className="flex items-center justify-between mb-2">
          <h2 id="spectre-menu-title" className="font-display text-title font-semibold leading-tight text-text">Menu</h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 inline-flex items-center gap-1.5 px-3 rounded-[var(--spectre-control-radius)] border-2 border-line text-ui font-semibold text-text hover:bg-field"
          >
            <X size={16} aria-hidden="true" />
            Close
          </button>
        </div>
        <nav aria-label="All views">
          <ul className="divide-y-2 divide-line">
            {NAV.map(({ href, label, experimental }) => {
              const active = isActive(pathname, href);
              return (
                <li key={href}>
                  <Link
                    href={href}
                    onClick={onClose}
                    aria-current={active ? "page" : undefined}
                    className="min-h-[3.125rem] flex items-center gap-3 px-2 text-sm font-normal text-text hover:text-primary transition-colors"
                  >
                    <span className="flex-1">{label}</span>
                    {experimental && (
                      <span className="font-mono text-micro text-warning bg-warning-soft rounded-full px-2 py-0.5">
                        Experimental
                      </span>
                    )}
                    <ChevronRight size={18} strokeWidth={2.5} aria-hidden="true" className="text-muted" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="flex flex-col gap-2 mt-3">
          <button type="button" onClick={lockConsole} className={cn(action, "border-line text-text hover:bg-field")}>
            Lock console
            <Lock size={18} strokeWidth={2.5} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);

  // Navigating anywhere closes the drawer.
  useEffect(() => setMenuOpen(false), [pathname]);

  return (
    <LiveProvider>
      <div className="min-h-dvh flex flex-col" inert={menuOpen}>
        <DesktopHeader />
        <MobileHeader menuOpen={menuOpen} onMenu={() => setMenuOpen((o) => !o)} />
        <main
          id="main"
          className={cn(
            "flex-1 min-w-0 w-full mx-auto px-4 pt-4 pb-[calc(var(--spectre-mobile-tab-bar-height)+1rem+env(safe-area-inset-bottom))]",
                        // Every view fills the screen edge to edge at desktop width; the deferred
            // battlespace keeps its old scrolling layout.
            pathname.startsWith("/battlespace")
              ? "max-w-[1600px] xl:px-[var(--spectre-gutter)] xl:pt-7 xl:pb-10"
              : "xl:p-[var(--cc-margin)] xl:max-w-[calc(var(--stage-w)+2*var(--cc-margin))]",
          )}
        >
          {children}
        </main>
      </div>
      <TabBar menuOpen={menuOpen} onMenu={() => setMenuOpen((o) => !o)} />
      <MenuDrawer open={menuOpen} onClose={closeMenu} />
      <CommandPalette />
    </LiveProvider>
  );
}
