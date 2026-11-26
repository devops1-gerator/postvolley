import { useEffect, useState } from "react";
import { toast } from "sonner";
import { BellRing, Search, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/api";
import type { AlertsConfig, Channel } from "@/types";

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
  const Row = ({ k, label, hint }: { k: "onFailed" | "onAccess" | "onStuck" | "dailySummary"; label: string; hint: string }) => (
    <Label className="flex items-start gap-3 font-normal"><Checkbox checked={a[k]} onCheckedChange={(v) => set({ [k]: !!v } as Partial<AlertsConfig>)} className="mt-0.5" /><span><span className="font-medium">{label}</span><span className="block text-xs text-muted-foreground">{hint}</span></span></Label>
  );

  return (
    <Card className="mt-6 max-w-3xl" data-testid="alerts-card">
      <CardHeader><CardTitle className="flex items-center gap-2"><BellRing className="size-4" />Admin alerts on Telegram</CardTitle><CardDescription>Get a message when something needs you. The same alert is not repeated more than once every 10 minutes (6 hours for lost access, 1 hour for a stuck queue).</CardDescription></CardHeader>
      <CardContent className="space-y-5">
        <Label className="flex items-center gap-3 font-medium"><Checkbox checked={a.enabled} onCheckedChange={(v) => set({ enabled: !!v })} />Send alerts</Label>
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="grid gap-1.5"><Label>Send from bot</Label>
            <Select value={bot} onValueChange={(v) => set({ botChannelId: v === "auto" ? null : Number(v) })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="auto">First active channel's bot</SelectItem>{channels.filter((c) => c.platform === "telegram").map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name} (@{c.botUsername})</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5"><Label>Your Telegram chat id</Label>
            <div className="flex gap-2"><Input value={a.chatId} onChange={(e) => set({ chatId: e.target.value })} placeholder="e.g. 123456789" /><Button type="button" variant="outline" disabled={busy} onClick={detect}><Search />Find</Button></div>
          </div>
        </div>
        {found && found.length > 0 && (
          <div className="flex flex-wrap gap-2" data-testid="found-chats">
            {found.map((c) => <Button key={c.chatId} type="button" size="sm" variant={a.chatId === c.chatId ? "default" : "outline"} onClick={() => set({ chatId: c.chatId })}>{c.name}{c.username ? ` @${c.username}` : ""} · {c.chatId}</Button>)}
          </div>
        )}
        <p className="text-xs text-muted-foreground">To find your chat id: open the bot in Telegram, press Start and send any message, then click Find.</p>
        <div className="grid gap-4">
          <Row k="onFailed" label="A post failed" hint="After all retries, with the listing, channel and error." />
          <Row k="onAccess" label="A bot lost access" hint="Token revoked, or the bot is no longer an admin of the channel." />
          <Row k="onStuck" label="Queue stuck, or feed sync failing" hint="Posts were due 15+ minutes ago and nothing went out." />
          <Row k="dailySummary" label="Daily summary" hint="Sent, failed, held, clicks and what is still queued." />
          {a.dailySummary && (
            <div className="ml-7 flex items-center gap-2 text-sm">Send at
              <Select value={String(a.summaryHour)} onValueChange={(v) => set({ summaryHour: Number(v) })}>
                <SelectTrigger size="sm" className="w-24"><SelectValue /></SelectTrigger>
                <SelectContent>{Array.from({ length: 24 }, (_, h) => <SelectItem key={h} value={String(h)}>{String(h).padStart(2, "0")}:00</SelectItem>)}</SelectContent>
              </Select><span className="text-muted-foreground">in your timezone</span>
            </div>
          )}
        </div>
      </CardContent>
      <CardFooter className="gap-2"><Button onClick={save}>Save alerts</Button><Button variant="outline" onClick={test}><Send />Save and send test</Button></CardFooter>
    </Card>
  );
}
