import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AnimatePresence, motion } from "framer-motion";
import { Toaster } from "@/components/ui/sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, API_BASE, assetUrl, AuthError } from "@/api";
import { applySettings, type Brand, type AppState, type Channel, type Me } from "@/types";
import { cn } from "@/lib/utils";
import { snappy } from "@/lib/motion";
import { applyAccentColor, DEFAULT_ACCENT_COLOR, isHexColor } from "@/lib/accent-color";
import { ALL_NAV, RANK, type Tab } from "@/nav";
import { AppShell } from "@/components/layout/AppShell";
import Dashboard from "@/pages/Dashboard";
import Compose from "@/pages/Compose";
import CalendarPage from "@/pages/Calendar";
import ReportsPage from "@/pages/Reports";
import SourcesPage from "@/pages/Sources";
import Channels from "@/pages/Channels";
import SettingsPage from "@/pages/Settings";
import UsersPage from "@/pages/Users";

export type { Tab } from "@/nav";
export type Ctx = { state: AppState; channels: Channel[]; refresh: () => Promise<void>; go: (t: Tab) => void; togglePause: () => Promise<void>; canPause: boolean; onAccentColorChange: (color: string) => void };

type AuthCfg = { setup: boolean; sso: { id: string; label: string }[]; brand: Brand };
const ROUTE_SEGMENT: Record<Tab, string> = { dashboard: "dashboard", compose: "composer", calendar: "calendar", reports: "reports", sources: "sources", channels: "channels", settings: "settings", users: "users" };
const tabFromPath = (pathname: string): Tab => {
  const segment = pathname.replace(/\/+$/, "").split("/").at(-1);
  const entry = (Object.entries(ROUTE_SEGMENT) as [Tab, string][]).find(([, slug]) => slug === segment);
  return entry?.[0] || "dashboard";
};

export default function App() {
  const [tab, setTab] = useState<Tab>(() => tabFromPath(window.location.pathname));
  const [state, setState] = useState<AppState | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [me, setMe] = useState<Me | null>(null);
  const [needLogin, setNeedLogin] = useState(false); // decided by asking the server who we are
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [authCfg, setAuthCfg] = useState<AuthCfg>({ setup: false, sso: [], brand: { name: "PostVolley", logo: "/logo.svg", custom: false } });
  const [password2, setPassword2] = useState("");
  // A one-time link from an invite or reset looks like  /#/set-password?token=...
  const [linkToken, setLinkToken] = useState(() => (window.location.hash.startsWith("#/set-password") ? new URLSearchParams(window.location.hash.split("?")[1] || "").get("token") || "" : ""));
  const [linkEmail, setLinkEmail] = useState("");
  const [dark, setDark] = useState(() => localStorage.getItem("gs_theme") ? localStorage.getItem("gs_theme") === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches);
  const [accentColor, setAccentColor] = useState(() => {
    const saved = localStorage.getItem("pv_accent_color");
    return saved && isHexColor(saved) ? saved : DEFAULT_ACCENT_COLOR;
  });
  const accentLoaded = useRef(false);

  const go = useCallback((t: Tab) => {
    setTab(t);
    const path = `/dashboard/${ROUTE_SEGMENT[t]}`;
    if (window.location.pathname !== path) window.history.pushState({ tab: t }, "", path);
  }, []);
  const onAccentColorChange = useCallback((color: string) => {
    if (!isHexColor(color)) return;
    const normalized = color.toUpperCase();
    setAccentColor(normalized);
    localStorage.setItem("pv_accent_color", normalized);
  }, []);

  const toggleTheme = () => { const next = !dark; setDark(next); localStorage.setItem("gs_theme", next ? "dark" : "light"); };
  useEffect(() => { document.documentElement.classList.toggle("dark", dark); }, [dark]);
  useEffect(() => { applyAccentColor(accentColor, dark); }, [accentColor, dark]);
  useEffect(() => { // follow the device until the user picks a theme
    const q = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => { if (!localStorage.getItem("gs_theme")) setDark(q.matches); };
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [s, c] = await Promise.all([api<AppState>("/state"), api<Channel[]>("/channels")]);
      applySettings(s.settings); setState(s); setChannels(c);
      if (!accentLoaded.current) {
        accentLoaded.current = true;
        if (isHexColor(s.settings.accentColor)) {
          setAccentColor(s.settings.accentColor);
          localStorage.setItem("pv_accent_color", s.settings.accentColor);
        }
      }
    } catch (e) { if (!(e instanceof AuthError)) toast.error((e as Error).message); }
  }, []);

  useEffect(() => {
    const onAuth = (e: Event) => {
      setNeedLogin(true);
      const d = (e as CustomEvent<{ reason?: string; message?: string }>).detail;
      if (d?.reason === "locked") setLoginError(d.message || "Too many wrong tokens. Try again later.");
    };
    window.addEventListener("gs:auth", onAuth);
    return () => window.removeEventListener("gs:auth", onAuth);
  }, []);
  useEffect(() => {
    const load = () => fetch(`${API_BASE}/auth/config`, { credentials: "include" }).then((r) => r.json()).then((c: AuthCfg) => setAuthCfg(c)).catch(() => {});
    load();
    window.addEventListener("pv:brand", load); // Settings fires this after the name or logo changed
    const errParam = new URLSearchParams(window.location.search).get("sso_error"); // set when "Sign in with ..." was refused
    if (errParam) { setLoginError(errParam); window.history.replaceState(null, "", window.location.pathname); }
    return () => window.removeEventListener("pv:brand", load);
  }, []);
  useEffect(() => { // browser tab: name and icon
    document.title = authCfg.brand.name;
    const icon = document.querySelector<HTMLLinkElement>("link[rel=icon]");
    if (icon) icon.href = assetUrl(authCfg.brand.logo);
  }, [authCfg.brand]);
  useEffect(() => {
    if (!linkToken) return;
    fetch(`${API_BASE}/auth/token-info?token=${encodeURIComponent(linkToken)}`, { credentials: "include" }).then(async (r) => {
      const j = await r.json().catch(() => ({}));
      if (r.ok) setLinkEmail(j.email); else { setLoginError(j.error || "This link is not valid."); setLinkToken(""); window.history.replaceState(null, "", window.location.pathname); }
    }).catch(() => {});
  }, [linkToken]);
  useEffect(() => {
    if (linkToken) { setNeedLogin(true); setChecking(false); return; }
    api<Me>("/auth/me").then((m) => setMe(m)).catch(() => setNeedLogin(true)).finally(() => setChecking(false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (me && !needLogin && RANK[me.role] >= RANK.team_member) refresh(); }, [me, needLogin, refresh]);
  useEffect(() => {
    const syncRoute = () => setTab(tabFromPath(window.location.pathname));
    window.addEventListener("popstate", syncRoute);
    return () => window.removeEventListener("popstate", syncRoute);
  }, []);
  useEffect(() => {
    if (!me || needLogin) return;
    const path = `/dashboard/${ROUTE_SEGMENT[tab]}`;
    if (window.location.pathname !== path) window.history.replaceState({ tab }, "", path);
  }, [me, needLogin]); // Preserve direct links and normalize the initial root URL after sign-in.
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden && !needLogin && me && RANK[me.role] >= RANK.team_member) refresh(); }, 15000);
    return () => clearInterval(t);
  }, [needLogin, me, refresh]);

  const togglePause = async () => {
    if (!state) return;
    try {
      await api("/pause", { body: { paused: !state.settings.paused } });
      toast.success(state.settings.paused ? "Posting resumed" : "Posting paused");
      await refresh();
    } catch (e) { toast.error((e as Error).message); }
  };

  const post = async (path: string, body: object) => {
    const res = await fetch(`${API_BASE}/auth/${path}`, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "That didn't work. Try again.");
  };
  const finishLogin = async () => {
    const m = await api<Me>("/auth/me");
    setMe(m); setNeedLogin(false); setPassword(""); setPassword2(""); setLoginError(""); setLinkToken("");
    if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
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
    await fetch(`${API_BASE}/auth/logout`, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => {});
    setMe(null); setState(null); setChannels([]); setNeedLogin(true);
  };

  const NAV = ALL_NAV.filter((n) => me && RANK[me.role] >= RANK[n.min]);
  useEffect(() => { if (me && NAV.length && !NAV.some((n) => n.id === tab)) go(NAV[0].id); }, [me, tab, go]);

  if (checking) return <div className="grid min-h-screen place-items-center bg-background text-sm text-muted-foreground" data-testid="app-loading">Loading…</div>;

  if (needLogin) {
    const mode = linkToken ? "link" : authCfg.setup ? "setup" : "signin";
    const title = { link: "Choose a password", setup: `Welcome to ${authCfg.brand.name}`, signin: `Sign in to ${authCfg.brand.name}` }[mode];
    const sub = { link: linkEmail ? `For ${linkEmail}` : "…", setup: "Create the owner account to get started.", signin: "Schedule, preview and auto-post to every channel." }[mode];
    const pwField = (id: string, label: string, v: string, set: (s: string) => void, auto: string) => (
      <div className="grid gap-1.5">
        <Label htmlFor={id} className="text-xs">{label}</Label>
        <Input id={id} type="password" autoComplete={auto} value={v} onChange={(e) => set(e.target.value)} aria-invalid={!!loginError} className="h-10" data-testid={`signin-${id}-input`} />
      </div>
    );
    return (
      <div className="grid min-h-screen place-items-center bg-sidebar p-4 text-foreground">
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={snappy}
          className="w-full max-w-sm rounded-2xl border border-border bg-background p-6 md:p-8" data-testid="signin-card">
          <div className="mb-6 space-y-3">
            <img src={assetUrl(authCfg.brand.logo)} alt="" className="size-10 rounded-xl object-contain" />
            <div className="space-y-1"><h1 className="text-xl font-semibold tracking-tight">{title}</h1><p className="text-sm text-muted-foreground">{sub}</p></div>
          </div>
          <form onSubmit={mode === "link" ? choosePassword : mode === "setup" ? createOwner : signIn} className="grid gap-4">
            {mode !== "link" && (
              <div className="grid gap-1.5">
                <Label htmlFor="em" className="text-xs">Email</Label>
                <Input id="em" type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!loginError} className="h-10" data-testid="signin-email-input" />
              </div>
            )}
            {pwField("pw", mode === "signin" ? "Password" : "New password", password, setPassword, mode === "signin" ? "current-password" : "new-password")}
            {mode !== "signin" && pwField("pw2", "Repeat the password", password2, setPassword2, "new-password")}
            {mode !== "signin" && <p className="text-xs text-muted-foreground">At least 10 characters.</p>}
            <AnimatePresence>{loginError && <motion.p initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="text-sm text-destructive" role="alert" data-testid="signin-error">{loginError}</motion.p>}</AnimatePresence>
            <motion.div whileTap={{ scale: 0.98 }}>
              <Button type="submit" className="h-10 w-full rounded-md" disabled={signingIn || !password || (mode !== "link" && !email.trim())} data-testid="signin-submit-btn">
                {signingIn ? "Checking…" : mode === "signin" ? "Sign in" : mode === "setup" ? "Create account" : "Save password"}
              </Button>
            </motion.div>
          </form>
          {mode === "signin" && authCfg.sso.map((p) => <Button key={p.id} asChild variant="outline" className="mt-3 w-full rounded-md"><a href={`${API_BASE}/auth/sso/${p.id}`}>Continue with {p.label}</a></Button>)}
          {mode === "signin" && <button type="button" className="mt-4 text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={forgot} data-testid="forgot-password-btn">Forgot password?</button>}
        </motion.div>
        <Toaster richColors position="bottom-right" />
      </div>
    );
  }

  if (!me) return null;
  const canPause = RANK[me.role] >= RANK.admin;
  const ctx: Ctx | null = state ? { state, channels, refresh, go, togglePause, canPause, onAccentColorChange } : null;
  const pageTitle = NAV.find((n) => n.id === tab)?.label || "Dashboard";

  return (
    <>
      <AppShell nav={NAV} tab={tab} onNavigate={go} title={pageTitle} brand={authCfg.brand} me={me} state={state} canPause={canPause}
        onTogglePause={togglePause} dark={dark} onToggleTheme={toggleTheme} onSignOut={signOutNow}>
        <AnimatePresence mode="wait">
          <motion.div key={tab} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={snappy}
            className="w-full max-w-full space-y-6 p-4" data-testid={`page-${tab}`}>
            {!ctx && tab !== "users" && <div className="py-24 text-center text-sm text-muted-foreground">Loading workspace…</div>}
            {ctx && tab === "dashboard" && <Dashboard {...ctx} />}
            {ctx && tab === "calendar" && <CalendarPage {...ctx} onList={() => go("dashboard")} />}
            {ctx && tab === "compose" && <Compose {...ctx} />}
            {ctx && tab === "reports" && <ReportsPage {...ctx} />}
            {ctx && tab === "sources" && <SourcesPage {...ctx} />}
            {ctx && tab === "channels" && <Channels {...ctx} />}
            {ctx && tab === "settings" && <SettingsPage {...ctx} />}
            {tab === "users" && <UsersPage me={me} />}
            {!NAV.length && (
              <div className="mx-auto mt-24 max-w-md text-center text-sm text-muted-foreground" data-testid="no-screens">
                <p className="text-base font-medium text-foreground">Your account is signed in.</p>
                <p className="mt-1">Self-service posting for customers isn't available yet. We'll let you know when it is.</p>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </AppShell>
      <Toaster richColors position="bottom-right" />
    </>
  );
}
