import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { BarChart3, CalendarDays, LayoutDashboard, LogOut, EllipsisVertical, PenSquare, Radio, Rss, Settings as Cog, Pause, Play, Moon, Sun, TriangleAlert, Users } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, AuthError, fmt } from "@/api";
import { applySettings, type Brand, type AppState, type Channel, type Me, type Role } from "@/types";
import { cn } from "@/lib/utils";
import Dashboard from "@/pages/Dashboard";
import Compose from "@/pages/Compose";
import CalendarPage from "@/pages/Calendar";
import ReportsPage from "@/pages/Reports";
import SourcesPage from "@/pages/Sources";
import Channels from "@/pages/Channels";
import SettingsPage from "@/pages/Settings";
import UsersPage from "@/pages/Users";

// `min` = lowest role that sees the page (the server enforces the same rules).
const RANK: Record<Role, number> = { user: 0, team_member: 1, admin: 2, super_admin: 3 };
const ALL_NAV = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, min: "team_member" },
  { id: "compose", label: "Compose & Preview", icon: PenSquare, min: "team_member" },
  { id: "reports", label: "Reports", icon: BarChart3, min: "team_member" },
  { id: "sources", label: "Sources", icon: Rss, min: "admin" },
  { id: "channels", label: "Channels", icon: Radio, min: "admin" },
  { id: "settings", label: "Settings", icon: Cog, min: "admin" },
  { id: "users", label: "Users", icon: Users, min: "admin" },
] as const;
type Tab = (typeof ALL_NAV)[number]["id"] | "calendar"; // Calendar is reached from the Dashboard row's ⋯ menu, not its own sidebar item
const ROLE_LABEL: Record<Role, string> = { super_admin: "Super admin", admin: "Admin", team_member: "Team member", user: "User" };

export type Ctx = { state: AppState; channels: Channel[]; refresh: () => Promise<void>; go: (t: Tab) => void };

export default function App() {
  const [tab, setTab] = useState<Tab>("dashboard");
  const [state, setState] = useState<AppState | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [me, setMe] = useState<Me | null>(null);
  const [needLogin, setNeedLogin] = useState(false); // decided by asking the server who we are
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [authCfg, setAuthCfg] = useState<{ setup: boolean; sso: { id: string; label: string }[]; brand: Brand }>({ setup: false, sso: [], brand: { name: "PostVolley", logo: "/logo.png", custom: false } });
  const [password2, setPassword2] = useState("");
  // A one-time link from an invite or reset looks like  /#/set-password?token=...
  const [linkToken, setLinkToken] = useState(() => (location.hash.startsWith("#/set-password") ? new URLSearchParams(location.hash.split("?")[1] || "").get("token") || "" : ""));
  const [linkEmail, setLinkEmail] = useState("");
  const [dark, setDark] = useState(() => localStorage.getItem("gs_theme") ? localStorage.getItem("gs_theme") === "dark" : matchMedia("(prefers-color-scheme: dark)").matches);

  useEffect(() => { document.documentElement.classList.toggle("dark", dark); localStorage.setItem("gs_theme", dark ? "dark" : "light"); }, [dark]);

  const refresh = useCallback(async () => {
    try {
      const [s, c] = await Promise.all([api<AppState>("/state"), api<Channel[]>("/channels")]);
      applySettings(s.settings); setState(s); setChannels(c);
    } catch (e) { if (!(e instanceof AuthError)) toast.error((e as Error).message); }
  }, []);

  useEffect(() => {
    const onAuth = (e: Event) => {
      setNeedLogin(true);
      const d = (e as CustomEvent).detail;
      if (d?.reason === "locked") setLoginError(d.message || "Too many wrong tokens. Try again later.");
    };
    window.addEventListener("gs:auth", onAuth);
    return () => window.removeEventListener("gs:auth", onAuth);
  }, []);
  useEffect(() => {
    const load = () => fetch("/api/auth/config").then((r) => r.json()).then(setAuthCfg).catch(() => {});
    load();
    window.addEventListener("pv:brand", load); // Settings fires this after the name or logo changed
    const err = new URLSearchParams(location.search).get("sso_error"); // set when "Sign in with ..." was refused
    if (err) { setLoginError(err); history.replaceState(null, "", location.pathname); }
    return () => window.removeEventListener("pv:brand", load);
  }, []);
  useEffect(() => { // browser tab: name and icon
    document.title = authCfg.brand.name;
    const icon = document.querySelector<HTMLLinkElement>("link[rel=icon]");
    if (icon) { icon.href = authCfg.brand.logo; icon.type = "image/png"; }
  }, [authCfg.brand]);
  useEffect(() => {
    if (!linkToken) return;
    fetch(`/api/auth/token-info?token=${encodeURIComponent(linkToken)}`).then(async (r) => {
      const j = await r.json().catch(() => ({}));
      if (r.ok) setLinkEmail(j.email); else { setLoginError(j.error || "This link is not valid."); setLinkToken(""); history.replaceState(null, "", location.pathname); }
    }).catch(() => {});
  }, [linkToken]);
  useEffect(() => {
    api<Me>("/auth/me").then((m) => setMe(m)).catch(() => setNeedLogin(true)).finally(() => setChecking(false));
  }, []);
  useEffect(() => { if (me && !needLogin && RANK[me.role] >= RANK.team_member) refresh(); }, [me, needLogin, refresh]);
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden && !needLogin && me && RANK[me.role] >= RANK.team_member) refresh(); }, 15000);
    return () => clearInterval(t);
  }, [needLogin, me, refresh]);

  const togglePause = async () => {
    if (!state) return;
    await api("/pause", { body: { paused: !state.settings.paused } });
    toast.success(state.settings.paused ? "Posting resumed" : "Posting paused");
    refresh();
  };

  const post = async (path: string, body: object) => {
    const res = await fetch(`/api/auth/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "That didn't work. Try again.");
  };
  const finishLogin = async () => {
    const m = await api<Me>("/auth/me");
    setMe(m); setNeedLogin(false); setPassword(""); setPassword2(""); setLoginError(""); setLinkToken("");
    if (location.hash) history.replaceState(null, "", location.pathname);
    setAuthCfg((c) => ({ ...c, setup: false }));
  };
  const run = async (fn: () => Promise<void>) => {
    setSigningIn(true); setLoginError("");
    try { await fn(); await finishLogin(); } catch (err) { setLoginError((err as Error).message || "Sign-in failed."); } finally { setSigningIn(false); }
  };
  const signIn = (e: React.FormEvent) => { e.preventDefault(); if (email.trim() && password) run(() => post("login", { email: email.trim(), password })); };
  const needsMatch = () => { if (password !== password2) { setLoginError("The two passwords are different."); return true; } return false; };
  const choosePassword = (e: React.FormEvent) => { e.preventDefault(); if (!needsMatch()) run(() => post("set-password", { token: linkToken, password })); };
  const createOwner = (e: React.FormEvent) => { e.preventDefault(); if (!needsMatch()) run(() => post("setup", { email: email.trim(), password })); };
  const forgot = () => toast.info("Ask an admin for a reset link: Users → Reset link.");
  const signOutNow = async () => {
    await fetch("/api/auth/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => {});
    setMe(null); setState(null); setChannels([]); setNeedLogin(true);
  };

  const NAV = ALL_NAV.filter((n) => me && RANK[me.role] >= RANK[n.min]);
  useEffect(() => { if (me && NAV.length && tab !== "calendar" && !NAV.some((n) => n.id === tab)) setTab(NAV[0].id); }, [me]); // eslint-disable-line react-hooks/exhaustive-deps

  if (checking) return <div className="grid min-h-screen place-items-center bg-background text-sm text-muted-foreground">Loading…</div>;

  if (needLogin) {
    const mode = linkToken ? "link" : authCfg.setup ? "setup" : "signin";
    const title = { link: "Choose a password", setup: `Welcome to ${authCfg.brand.name}`, signin: authCfg.brand.name }[mode];
    const sub = { link: linkEmail ? `For ${linkEmail}` : "…", setup: "Create the owner account to get started.", signin: "Sign in to continue." }[mode];
    const pwField = (id: string, label: string, v: string, set: (s: string) => void, auto: string) => (
      <div className="grid gap-1.5">
        <Label htmlFor={id}>{label}</Label>
        <Input id={id} type="password" autoComplete={auto} value={v} onChange={(e) => set(e.target.value)} aria-invalid={!!loginError} />
      </div>
    );
    return (
      <div className="grid min-h-screen place-items-center bg-background p-4 text-foreground">
        <Card className="w-full max-w-sm" data-testid="signin-card">
          <CardHeader className="items-center justify-items-center text-center">
            <img src={authCfg.brand.logo} alt="" className="mb-2 size-12 object-contain" />
            <CardTitle className="text-xl">{title}</CardTitle>
            <CardDescription>{sub}</CardDescription>
          </CardHeader>
          <CardContent className="mt-4 grid gap-3">
            <form onSubmit={mode === "link" ? choosePassword : mode === "setup" ? createOwner : signIn} className="grid gap-3">
              {mode !== "link" && (
                <div className="grid gap-1.5">
                  <Label htmlFor="em">Email</Label>
                  <Input id="em" type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!loginError} />
                </div>
              )}
              {pwField("pw", mode === "signin" ? "Password" : "New password", password, setPassword, mode === "signin" ? "current-password" : "new-password")}
              {mode !== "signin" && pwField("pw2", "Repeat the password", password2, setPassword2, "new-password")}
              {mode !== "signin" && <p className="text-xs text-muted-foreground">At least 10 characters.</p>}
              {loginError && <p className="text-sm text-destructive" role="alert" data-testid="signin-error">{loginError}</p>}
              <Button type="submit" disabled={signingIn || !password || (mode !== "link" && !email.trim())}>
                {signingIn ? "Checking…" : mode === "signin" ? "Sign in" : mode === "setup" ? "Create account" : "Save password"}
              </Button>
            </form>
            {mode === "signin" && authCfg.sso.map((p) => <Button key={p.id} asChild variant="outline"><a href={`/api/auth/sso/${p.id}`}>Continue with {p.label}</a></Button>)}
            {mode === "signin" && <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={forgot}>Forgot password?</button>}
          </CardContent>
        </Card>
        <Toaster richColors position="bottom-right" />
      </div>
    );
  }

  const ctx: Ctx | null = state ? { state, channels, refresh, go: setTab } : null;
  const paused = state?.settings.paused;

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* sidebar */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r bg-sidebar p-3 md:flex">
        <div className="flex items-center gap-2.5 px-2 py-3">
          <img src={authCfg.brand.logo} alt="" className="size-8 object-contain" />
          <div className="leading-tight">
            <div className="truncate text-sm font-semibold">{authCfg.brand.name}</div>
            <div className="text-xs text-muted-foreground">Social auto-poster</div>
          </div>
        </div>
        <nav className="mt-2 flex flex-col gap-1">
          {NAV.map(({ id, label, icon: Icon }) => {
            const active = tab === id || (id === "dashboard" && tab === "calendar"); // the calendar is a view of the Dashboard
            const row = cn("flex flex-1 items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent",
              active && "bg-sidebar-primary text-sidebar-primary-foreground hover:bg-sidebar-primary/90");
            return id !== "dashboard" ? (
              <button key={id} onClick={() => setTab(id)} className={row}><Icon className="size-4" />{label}</button>
            ) : (
              <div key={id} className={cn("flex items-center rounded-md", active && "bg-sidebar-primary text-sidebar-primary-foreground")}>
                <button onClick={() => setTab("dashboard")} className={cn(row, "bg-transparent hover:bg-transparent")}><Icon className="size-4" />{label}</button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon-sm" variant="ghost" className="mr-1 hover:bg-black/10 hover:text-inherit" aria-label="Dashboard views"><EllipsisVertical /></Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" side="right">
                    <DropdownMenuItem onClick={() => setTab("calendar")}><CalendarDays />Calendar</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            );
          })}
        </nav>
        <div className="mt-auto space-y-1 px-2 text-xs text-muted-foreground">
          {me && (
            <div className="mb-2 flex items-center gap-2 rounded-md border bg-background/60 p-2" data-testid="who">
              <div className="min-w-0 flex-1 leading-tight">
                <div className="truncate text-sm font-medium text-foreground">{me.name || me.email}</div>
                <div>{ROLE_LABEL[me.role]}</div>
              </div>
              <Button size="icon-sm" variant="ghost" onClick={signOutNow} aria-label="Sign out"><LogOut /></Button>
            </div>
          )}
          <div>{!state ? "Connecting…" : !state.feedConfigured ? "No listings API configured (RSS sources still work)" : state.lastSync ? (state.lastSync.ok ? `Synced ${fmt(state.lastSync.at)}` : `Sync failed: ${state.lastSync.error}`) : "Not synced yet"}</div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex h-14 items-center gap-2 border-b bg-background/80 px-4 backdrop-blur md:px-8">
          <div className="flex gap-1 md:hidden">
            {NAV.map(({ id, icon: Icon }) => (
              <Button key={id} size="icon-sm" variant={tab === id ? "default" : "ghost"} onClick={() => setTab(id)}><Icon /></Button>
            ))}
            {NAV.some((n) => n.id === "dashboard") && <Button size="icon-sm" variant={tab === "calendar" ? "default" : "ghost"} onClick={() => setTab("calendar")} aria-label="Calendar"><CalendarDays /></Button>}
          </div>
          <h1 className="hidden text-base font-semibold md:block">{tab === "calendar" ? "Calendar" : NAV.find((n) => n.id === tab)?.label}</h1>
          <div className="flex-1" />
          <Button size="icon-sm" variant="ghost" onClick={() => setDark(!dark)} aria-label="Toggle theme">{dark ? <Sun /> : <Moon />}</Button>
          {me && <Button size="icon-sm" variant="ghost" className="md:hidden" onClick={signOutNow} aria-label="Sign out"><LogOut /></Button>}
          {state && me && RANK[me.role] >= RANK.admin && (
            <Button size="sm" variant={paused ? "default" : "outline"} onClick={togglePause}>
              {paused ? <><Play />Resume posting</> : <><Pause />Pause all</>}
            </Button>
          )}
        </header>

        {paused && (
          <div className="flex items-center justify-center gap-3 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm font-medium text-amber-800 dark:text-amber-300">
            <TriangleAlert className="size-4" /> Posting is paused, so nothing will be sent.
            {me && RANK[me.role] >= RANK.admin && <Button size="sm" onClick={togglePause}>Resume posting</Button>}
          </div>
        )}

        <main className={cn("mx-auto w-full flex-1 p-4 md:p-8", tab === "calendar" ? "max-w-[1700px]" : tab === "reports" ? "max-w-7xl" : "max-w-6xl")}>
          {ctx && tab === "dashboard" && <Dashboard {...ctx} />}
          {ctx && tab === "calendar" && <CalendarPage {...ctx} onList={() => setTab("dashboard")} />}
          {ctx && tab === "compose" && <Compose {...ctx} />}
          {ctx && tab === "reports" && <ReportsPage {...ctx} />}
          {ctx && tab === "sources" && <SourcesPage {...ctx} />}
          {ctx && tab === "channels" && <Channels {...ctx} />}
          {ctx && tab === "settings" && <SettingsPage {...ctx} />}
          {me && tab === "users" && <UsersPage me={me} />}
          {me && !NAV.length && (
            <div className="mx-auto mt-24 max-w-md text-center text-sm text-muted-foreground" data-testid="no-screens">
              <p className="text-base font-medium text-foreground">Your account is signed in.</p>
              <p className="mt-1">Self-service posting for customers isn't available yet. We'll let you know when it is.</p>
            </div>
          )}
        </main>
      </div>

      <Toaster richColors position="bottom-right" />
    </div>
  );
}
