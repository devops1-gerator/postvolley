import type { ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronsUpDown, LogOut, Moon, Pause, Play, Sun, Send } from "lucide-react";
import { SidebarProvider, Sidebar, SidebarInset, SidebarTrigger, SidebarMenu, SidebarMenuItem, SidebarMenuButton, SidebarHeader, SidebarContent, SidebarFooter, SidebarGroupLabel } from "@/components/ui/sidebar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { assetUrl, fmt } from "@/api";
import { cn } from "@/lib/utils";
import { snappy } from "@/lib/motion";
import { ROLE_LABEL, type NavItem, type Tab } from "@/nav";
import type { AppState, Brand, Me } from "@/types";

type ShellProps = {
  nav: NavItem[]; tab: Tab; onNavigate: (t: Tab) => void; title: string;
  brand: Brand; me: Me; state: AppState | null; canPause: boolean; onTogglePause: () => void;
  dark: boolean; onToggleTheme: () => void; onSignOut: () => void; children: ReactNode;
};

const initials = (me: Me) => (me.name || me.email).split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((s) => s[0]!.toUpperCase()).join("");

function Avatar({ me, className }: { me: Me; className?: string }) {
  return <span className={cn("grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary", className)}>{initials(me)}</span>;
}

function BrandMark({ brand }: { brand: Brand }) {
  return (
    <SidebarHeader>
      <div className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-xl bg-primary text-primary-foreground" data-testid="brand-mark">
        {brand.custom ? <img src={assetUrl(brand.logo)} alt="" className="size-6 object-contain" /> : <Send className="size-4 -rotate-12" />}
      </div>
      <div className="min-w-0 leading-tight group-data-[state=collapsed]/sidebar:hidden">
        <div className="truncate text-sm font-semibold text-sidebar-foreground">{brand.name || "PostVolley"}</div>
        <div className="text-xs text-muted-foreground">Social auto-poster</div>
      </div>
    </SidebarHeader>
  );
}

function NavList({ nav, tab, onNavigate }: Pick<ShellProps, "nav" | "tab" | "onNavigate">) {
  const main = nav.filter((n) => ["dashboard", "compose", "calendar", "reports"].includes(n.id));
  const admin = nav.filter((n) => !main.includes(n));
  const render = (items: NavItem[]) => (
    <SidebarMenu>
      {items.map(({ id, label, icon: Icon }) => (
        <SidebarMenuItem key={id}>
          {tab === id && <motion.span layoutId="active-nav-pill" transition={snappy} className="absolute inset-0 rounded-lg bg-sidebar-accent group-data-[state=collapsed]/sidebar:left-1/2 group-data-[state=collapsed]/sidebar:w-9 group-data-[state=collapsed]/sidebar:-translate-x-1/2" />}
          <SidebarMenuButton tooltip={label} isActive={tab === id} onClick={() => onNavigate(id)} data-testid={`nav-${id}`}>
            <Icon className="relative size-4 shrink-0" />
            <span className="relative truncate group-data-[state=collapsed]/sidebar:hidden">{label}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  );
  return (
    <SidebarContent>
      <SidebarGroupLabel>Workspace</SidebarGroupLabel>
      {render(main)}
      {admin.length > 0 && <><SidebarGroupLabel>Manage</SidebarGroupLabel>{render(admin)}</>}
    </SidebarContent>
  );
}

function syncLine(state: AppState | null) {
  if (!state) return { ok: false, text: "Connecting…" };
  if (!state.feedConfigured) return { ok: true, text: "RSS sources only" };
  if (!state.lastSync) return { ok: true, text: "Listings API · not synced yet" };
  return state.lastSync.ok ? { ok: true, text: `Synced ${fmt(state.lastSync.at)}` } : { ok: false, text: `Sync failed: ${state.lastSync.error}` };
}

function SidebarFooterCard({ me, state, onSignOut }: Pick<ShellProps, "me" | "state" | "onSignOut">) {
  const sync = syncLine(state);
  return (
    <SidebarFooter>
      <Tooltip>
        <TooltipTrigger asChild>
          <div className="flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs text-muted-foreground group-data-[state=collapsed]/sidebar:justify-center group-data-[state=collapsed]/sidebar:px-0" data-testid="sync-status">
            <span className={cn("size-1.5 shrink-0 rounded-full", sync.ok ? "bg-success" : "bg-warning")} />
            <span className="truncate group-data-[state=collapsed]/sidebar:hidden">{sync.text}</span>
          </div>
        </TooltipTrigger>
        <TooltipContent side="right">{sync.text}</TooltipContent>
      </Tooltip>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className="flex w-full items-center gap-2.5 rounded-xl border border-sidebar-border bg-background/60 p-2 text-left transition-colors hover:bg-background group-data-[state=collapsed]/sidebar:justify-center group-data-[state=collapsed]/sidebar:border-transparent group-data-[state=collapsed]/sidebar:bg-transparent group-data-[state=collapsed]/sidebar:p-0.5" data-testid="sidebar-user-card">
            <Avatar me={me} />
            <span className="min-w-0 flex-1 leading-tight group-data-[state=collapsed]/sidebar:hidden">
              <span className="block truncate text-sm font-medium text-foreground">{me.name || "Sovan Kandar"}</span>
              <span className="block truncate text-xs text-muted-foreground">{ROLE_LABEL[me.role]}</span>
            </span>
            <ChevronsUpDown className="size-4 text-muted-foreground group-data-[state=collapsed]/sidebar:hidden" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="end" className="w-56">
          <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">{me.email}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onSignOut} data-testid="sidebar-signout"><LogOut />Sign out</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarFooter>
  );
}

function StatusPill({ paused }: { paused: boolean }) {
  return (
    <span data-testid="system-status-pill" className={cn("inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium",
      paused ? "border-warning/30 bg-warning/10 text-warning" : "border-success/30 bg-success/10 text-success")}>
      <span className="relative flex size-2">
        {!paused && <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />}
        <span className={cn("relative inline-flex size-2 rounded-full", paused ? "bg-warning" : "bg-success")} />
      </span>
      <span className="hidden sm:inline md:hidden lg:inline">{paused ? "Paused" : "Active"}</span>
    </span>
  );
}

function TopHeader(p: ShellProps) {
  const paused = !!p.state?.settings.paused;
  return (
    <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-4 border-b border-border bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/80 md:px-6">
      <div className="flex min-w-0 flex-1 items-center gap-2 md:gap-3">
        <SidebarTrigger />
        <AnimatePresence mode="wait" initial={false}>
          <motion.h1 key={p.title} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={snappy}
            className="min-w-0 truncate text-lg font-semibold md:shrink-0 tracking-tight text-foreground md:text-xl" data-testid="page-title">{p.title}</motion.h1>
        </AnimatePresence>
      </div>
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        {p.state && <StatusPill paused={paused} />}
        {p.state && p.canPause && (
          <motion.div whileTap={{ scale: 0.98 }}>
            <Button onClick={p.onTogglePause} className="h-9 rounded-md bg-primary px-3 text-primary-foreground sm:px-4 md:px-3 lg:px-4" data-testid="header-toggle-posting-btn" aria-label={paused ? "Resume posting" : "Pause posting"}>
              {paused ? <Play /> : <Pause />}<span className="hidden sm:inline md:hidden lg:inline">{paused ? "Resume posting" : "Pause posting"}</span>
            </Button>
          </motion.div>
        )}
        <Button variant="ghost" size="icon" className="rounded-md" onClick={p.onToggleTheme} aria-label="Toggle theme" data-testid="theme-toggle-btn">
          <AnimatePresence mode="wait" initial={false}>
            <motion.span key={p.dark ? "sun" : "moon"} initial={{ rotate: -45, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }} exit={{ rotate: 45, opacity: 0 }} transition={snappy} className="grid place-items-center">
              {p.dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </motion.span>
          </AnimatePresence>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="rounded-md outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring" aria-label="Account menu" data-testid="header-profile-menu"><Avatar me={p.me} /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuLabel className="flex items-center gap-2.5 font-normal">
              <Avatar me={p.me} />
              <span className="min-w-0 leading-tight"><span className="block truncate text-sm font-medium">{p.me.name || "Sovan Kandar"}</span><span className="block truncate text-xs text-muted-foreground">{ROLE_LABEL[p.me.role]} · {p.me.email}</span></span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={p.onSignOut} data-testid="header-signout"><LogOut />Sign out</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}

export function AppShell(p: ShellProps) {
  return (
    <SidebarProvider className="min-h-screen">
      <Sidebar collapsible="icon">
        <BrandMark brand={p.brand} />
        <NavList nav={p.nav} tab={p.tab} onNavigate={p.onNavigate} />
        <SidebarFooterCard me={p.me} state={p.state} onSignOut={p.onSignOut} />
      </Sidebar>
      <SidebarInset>
        <TopHeader {...p} />
        <div className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden">{p.children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
