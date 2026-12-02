import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Activity, AlertTriangle, BellRing, CalendarClock, Search, Send, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/api";
import { motion } from "framer-motion";
import type { AlertsConfig, Channel } from "@/types";

type AlertKey = "onFailed" | "onAccess" | "onStuck" | "dailySummary";

export function AlertsCard({ channels }: { channels: Channel[] }) {
  const [a, setA] = useState<AlertsConfig | null>(null);
  const [found, setFound] = useState<{ chatId: string; name: string; username: string | null }[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<AlertsConfig>("/alerts").then(setA).catch((e) => toast.error(e.message)); }, []);
  if (!a) return null;
  const set = (p: Partial<AlertsConfig>) => setA({ ...a, ...p });
  const bot = a.botChannelId ? String(a.botChannelId) : "auto";

  const save = async () => { try { setA(await api<AlertsConfig>("/alerts", { method: "PUT", body: a })); toast.success("Alert settings saved"); } catch (e) { toast.error((e as Error).message); } };
  const detect = async () => {
    setBusy(true);
    try {
      const r = await api<{ chats: NonNullable<typeof found> }>("/alerts/detect-chat", { method: "POST", body: { botChannelId: a.botChannelId } });
      setFound(r.chats);
      if (!r.chats.length) toast.warning("No private chat found. Open the bot in Telegram, press Start, send it a message, then try again.");
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const test = async () => { try { await save(); await api("/alerts/test", { method: "POST" }); toast.success("Test alert sent. Check Telegram."); } catch (e) { toast.error((e as Error).message); } };

  const events: { k: AlertKey; label: string; hint: string; icon: typeof AlertTriangle; tone: string }[] = [
    { k: "onFailed", label: "A post failed", hint: "After all retry attempts fail, with listing, channel, and error reason.", icon: AlertTriangle, tone: "bg-destructive/10 text-destructive" },
    { k: "onAccess", label: "A bot lost access", hint: "Token revoked, or the bot is no longer an admin of the channel.", icon: ShieldAlert, tone: "bg-muted/50 text-muted-foreground" },
    { k: "onStuck", label: "Queue stuck, or feed sync failing", hint: "Posts were due 15+ minutes ago and nothing went out.", icon: Activity, tone: "bg-muted/50 text-muted-foreground" },
    { k: "dailySummary", label: "Daily summary", hint: "Sent, failed, held, clicks, and remaining queue count.", icon: CalendarClock, tone: "bg-primary/10 text-primary" },
  ];

  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12" data-testid="alerts-card">
      <div className="space-y-6 lg:col-span-7">
        <Card className="gap-5 rounded-xl border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
            <div className="flex min-w-0 items-center gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 p-2 text-primary"><Send className="size-5" /></span><div><h2 className="text-base font-semibold">Admin alerts on Telegram</h2><p className="mt-0.5 text-xs text-muted-foreground">Real-time failure notifications and daily queue digests.</p></div></div>
            <div className="flex items-center gap-3"><div className="text-right"><p className="text-sm font-medium">Enable alerts</p><p className="text-xs text-muted-foreground">{a.enabled ? "Enabled" : "Disabled"}</p></div><Switch checked={a.enabled} onCheckedChange={(v) => set({ enabled: v })} aria-label="Enable alerts" /></div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5"><Label>Send from bot</Label><Select value={bot} onValueChange={(v) => set({ botChannelId: v === "auto" ? null : Number(v) })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="auto">First active channel's bot</SelectItem>{channels.filter((c) => c.platform === "telegram").map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name} (@{c.botUsername})</SelectItem>)}</SelectContent></Select></div>
            <div className="grid gap-1.5"><Label>Your Telegram chat ID</Label><div className="flex items-center gap-2"><Input className="font-mono text-sm" value={a.chatId} onChange={(e) => set({ chatId: e.target.value })} placeholder="e.g. 123456789" /><Button type="button" variant="outline" size="sm" className="shrink-0" disabled={busy} onClick={detect}><Search />Find ID</Button></div></div>
          </div>
          {found && found.length > 0 && <div className="flex flex-wrap gap-2" data-testid="found-chats">{found.map((c) => <Button key={c.chatId} type="button" size="sm" variant={a.chatId === c.chatId ? "default" : "outline"} onClick={() => set({ chatId: c.chatId })}>{c.name}{c.username ? ` @${c.username}` : ""} · {c.chatId}</Button>)}</div>}
          <p className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"><BellRing className="size-3.5 shrink-0" />Open your bot in Telegram, press Start, send any message, then click Find ID.</p>
        </Card>

        <Card className="gap-0 overflow-hidden rounded-xl border-border bg-card">
          <div className="flex items-center justify-between gap-3 border-b border-border bg-muted/20 px-5 py-3.5"><h3 className="text-sm font-semibold">Alert triggers</h3><Badge variant="secondary" className="text-[11px] font-normal">Rate-limited (10m cooldown)</Badge></div>
          <motion.div animate={{ opacity: a.enabled ? 1 : 0.5 }} transition={{ duration: 0.2 }} className={a.enabled ? "divide-y divide-border" : "pointer-events-none divide-y divide-border"}>
            {events.map(({ k, label, hint, icon: Icon, tone }) => <div key={k} className="flex items-center justify-between gap-4 px-5 py-4">
              <div className="flex min-w-0 items-center gap-3"><span className={`grid size-9 shrink-0 place-items-center rounded-lg ${tone}`}><Icon className="size-4" /></span><div className="min-w-0"><p className="text-sm font-medium">{label}</p><p className="mt-0.5 text-xs text-muted-foreground">{hint}</p></div></div>
              <div className="flex shrink-0 items-center gap-3">{k === "dailySummary" && <><Select value={String(a.summaryHour)} onValueChange={(v) => set({ summaryHour: Number(v) })}><SelectTrigger size="sm" className="w-20"><SelectValue /></SelectTrigger><SelectContent>{Array.from({ length: 24 }, (_, h) => <SelectItem key={h} value={String(h)}>{String(h).padStart(2, "0")}:00</SelectItem>)}</SelectContent></Select><span className="hidden text-xs text-muted-foreground sm:inline">workspace time</span></>}<Switch checked={a[k]} onCheckedChange={(v) => set({ [k]: v } as Partial<AlertsConfig>)} aria-label={label} /></div>
            </div>)}
          </motion.div>
        </Card>
      </div>

      <Card className="flex flex-col gap-0 overflow-hidden rounded-xl border-border bg-card lg:sticky lg:top-20 lg:col-span-5">
        <div className="flex items-center justify-between gap-3 border-b border-border bg-muted/20 px-5 py-3.5"><h3 className="text-xs font-medium text-muted-foreground">Alert message preview</h3><span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><span className={`size-2 rounded-full ${a.chatId.trim() ? "bg-primary" : "bg-muted-foreground/50"}`} />{a.chatId.trim() ? "Chat ID connected" : "Chat ID required"}</span></div>
        <div className="flex-1 bg-muted/10 p-5"><div className="space-y-2 rounded-2xl rounded-tl-sm border border-border bg-card p-4 text-xs shadow-2xs">
          <div className="flex items-center gap-2"><span className="font-semibold text-primary">PostVolley Alerts</span><Badge variant="secondary" className="px-1.5 py-0 text-[10px]">BOT</Badge></div>
          <div className="space-y-1"><p className="font-semibold text-foreground">Daily Summary · {String(a.summaryHour).padStart(2, "0")}:00</p><p className="text-muted-foreground">Sent: 18 <span className="text-border">|</span> Queued: 6 <span className="text-border">|</span> Failed: 0</p><p className="text-muted-foreground">A concise update on your workspace queue, delivery status, and clicks.</p></div>
        </div></div>
        <div className="flex items-center justify-between gap-3 border-t border-border bg-card p-4"><Button type="button" variant="outline" size="sm" className="min-w-0 flex-1" onClick={test}><Send />Save &amp; send test alert</Button><Button type="button" size="sm" className="min-w-0 flex-1 bg-primary text-primary-foreground" onClick={save}>Save alerts</Button></div>
      </Card>
    </div>
  );
}
