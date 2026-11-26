import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Check, ExternalLink, Plus, RefreshCw, Rss, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { PlatformIcon } from "@/components/PlatformIcon";
import { api, fmt } from "@/api";
import type { Channel, FeedPreview, Source } from "@/types";
import type { Ctx } from "@/App";

const INTERVALS = [[15, "15 minutes"], [30, "30 minutes"], [60, "1 hour"], [180, "3 hours"], [360, "6 hours"], [1440, "Once a day"]] as const;

function ChannelPicker({ channels, value, onChange }: { channels: Channel[]; value: number[]; onChange: (ids: number[]) => void }) {
  if (!channels.length) return <p className="text-sm text-muted-foreground">Add a channel first (Channels page).</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {channels.map((c) => (
        <Button key={c.id} type="button" size="sm" variant={value.includes(c.id) ? "default" : "outline"}
          onClick={() => onChange(value.includes(c.id) ? value.filter((x) => x !== c.id) : [...value, c.id])}>
          {value.includes(c.id) && <Check aria-label="selected" />}<PlatformIcon platform={c.platform} />{c.name}
        </Button>
      ))}
    </div>
  );
}

function AddSource({ channels, onAdded }: { channels: Channel[]; onAdded: () => void }) {
  const [url, setUrl] = useState("");
  const [preview, setPreview] = useState<FeedPreview | null>(null);
  const [fetching, setFetching] = useState(false);
  const [channelIds, setChannelIds] = useState<number[]>([]);
  const [intervalMin, setIntervalMin] = useState("30");
  const [startWith, setStartWith] = useState("0");
  const [keywords, setKeywords] = useState("");
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  const fetchFeed = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!url.trim()) return;
    setFetching(true); setPreview(null);
    try { const p = await api<FeedPreview>("/sources/preview", { body: { url } }); setPreview(p); setName(p.title); }
    catch (err) { toast.error((err as Error).message); }
    finally { setFetching(false); }
  };

  const add = async () => {
    setSaving(true);
    try {
      const r = await api("/sources", { body: { url: preview?.feedUrl || url, name, channelIds, intervalMin: +intervalMin, startWith: +startWith, keywords } });
      toast.success(r.result.queued ? `Source added, ${r.result.queued} post${r.result.queued > 1 ? "s" : ""} queued` : `Source added. ${r.result.newItems} existing article${r.result.newItems === 1 ? "" : "s"} skipped, only new ones will be posted.`);
      setUrl(""); setPreview(null); setChannelIds([]); setKeywords(""); setName(""); setStartWith("0");
      onAdded();
    } catch (err) { toast.error((err as Error).message); }
    finally { setSaving(false); }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Rss className="size-4" />Add a source</CardTitle>
        <CardDescription>Paste a website or an RSS, Atom or JSON Feed address. New articles are picked up automatically and posted to the channels you choose, using the Article template and your channel limits.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={fetchFeed} className="flex gap-2">
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/blog  or  https://example.com/feed.xml  or  …/feed.json" aria-label="Website or feed address" />
          <Button type="submit" variant="outline" disabled={fetching || !url.trim()}><Search />{fetching ? "Fetching…" : "Fetch"}</Button>
        </form>

        {preview && (
          <div className="space-y-4">
            <div className="rounded-lg border bg-muted/30 p-3">
              <div className="text-sm font-medium">{preview.title || "Untitled feed"} <span className="font-normal text-muted-foreground">· {preview.total} articles</span></div>
              <div className="truncate text-xs text-muted-foreground">{preview.feedUrl}</div>
              <ul className="mt-2 space-y-1.5">
                {preview.items.map((i) => (
                  <li key={i.url} className="flex items-center gap-2 text-sm">
                    {i.imageUrl ? <img src={i.imageUrl} alt="" className="size-8 shrink-0 rounded bg-muted object-cover" /> : <div className="size-8 shrink-0 rounded bg-muted" />}
                    <span className="line-clamp-1">{i.title}</span>
                    {i.publishedAt && <span className="ml-auto shrink-0 text-xs text-muted-foreground">{fmt(i.publishedAt)}</span>}
                  </li>
                ))}
              </ul>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5"><Label>Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} /></div>
              <div className="grid gap-1.5"><Label>Check for new articles</Label>
                <Select value={intervalMin} onValueChange={setIntervalMin}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{INTERVALS.map(([m, l]) => <SelectItem key={m} value={String(m)}>Every {l.toLowerCase().replace("once a day", "day")}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5"><Label>Only articles mentioning (optional)</Label><Input value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="ventilator, ultrasound" /></div>
              <div className="grid gap-1.5"><Label>Articles already in the feed</Label>
                <Select value={startWith} onValueChange={setStartWith}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">Skip them, post only new ones</SelectItem>
                    <SelectItem value="1">Post the latest 1 now</SelectItem>
                    <SelectItem value="3">Post the latest 3 now</SelectItem>
                    <SelectItem value="5">Post the latest 5 now</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid gap-1.5"><Label>Post to</Label><ChannelPicker channels={channels} value={channelIds} onChange={setChannelIds} /></div>
            <Button onClick={add} disabled={saving || !channelIds.length}><Plus />{saving ? "Adding…" : "Add source"}</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function SourceCard({ s, channels, reload }: { s: Source; channels: Channel[]; reload: () => Promise<void> }) {
  const [kw, setKw] = useState(s.keywords.join(", "));
  const [busy, setBusy] = useState(false);
  const patch = async (body: object, msg = "Saved") => {
    try { await api(`/sources/${s.id}`, { method: "PATCH", body }); toast.success(msg); await reload(); }
    catch (e) { toast.error((e as Error).message); }
  };
  const check = async () => {
    setBusy(true);
    try { const r = await api(`/sources/${s.id}/check`, { method: "POST" }); toast.success(r.result.queued ? `${r.result.queued} new post${r.result.queued > 1 ? "s" : ""} queued` : "Checked. Nothing new."); }
    catch (e) { toast.error((e as Error).message); }
    finally { setBusy(false); reload(); }
  };
  const remove = async () => {
    try { const r = await api(`/sources/${s.id}`, { method: "DELETE" }); toast.success(`Source removed${r.cancelled ? ", waiting posts cancelled" : ""}`); reload(); }
    catch (e) { toast.error((e as Error).message); }
  };

  return (
    <Card className={s.enabled ? "" : "opacity-70"}>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <Rss className="size-4 shrink-0" />{s.name}
          {!s.enabled && <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">paused</span>}
        </CardTitle>
        <CardDescription className="truncate"><a href={s.feedUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">{s.feedUrl}<ExternalLink className="size-3" /></a></CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
          <span>{s.lastCheckedAt ? `Checked ${fmt(s.lastCheckedAt)}` : "Not checked yet"}</span>
          <span>{s.queued} waiting</span><span>{s.sent} posted</span><span>{s.itemsSeen} articles seen</span>
        </div>
        {s.lastError && <p className="text-sm text-destructive" role="alert">Last check failed: {s.lastError}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5"><Label>Check every</Label>
            <Select value={String(s.intervalMin)} onValueChange={(v) => patch({ intervalMin: +v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{INTERVALS.map(([m, l]) => <SelectItem key={m} value={String(m)}>{l}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5"><Label>Only articles mentioning</Label>
            <Input value={kw} placeholder="empty = every article" onChange={(e) => setKw(e.target.value)} onBlur={() => kw !== s.keywords.join(", ") && patch({ keywords: kw })} /></div>
        </div>
        <div className="grid gap-1.5"><Label>Post to</Label>
          <ChannelPicker channels={channels} value={s.channelIds} onChange={(ids) => ids.length ? patch({ channelIds: ids }) : toast.error("Keep at least one channel.")} /></div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={check} disabled={busy}><RefreshCw className={busy ? "animate-spin" : ""} />Check now</Button>
          <Button size="sm" variant="outline" onClick={() => patch({ enabled: !s.enabled }, s.enabled ? "Source paused" : "Source resumed")}>{s.enabled ? "Pause" : "Resume"}</Button>
          <AlertDialog>
            <AlertDialogTrigger asChild><Button size="sm" variant="ghost" className="ml-auto text-destructive"><Trash2 />Remove</Button></AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Remove {s.name}?</AlertDialogTitle>
                <AlertDialogDescription>The feed stops being checked and its {s.queued} waiting post{s.queued === 1 ? "" : "s"} will be cancelled. Posts already sent stay in your reports.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter><AlertDialogCancel>Keep</AlertDialogCancel><AlertDialogAction onClick={remove}>Remove source</AlertDialogAction></AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </CardContent>
    </Card>
  );
}

export default function SourcesPage({ channels }: Ctx) {
  const [sources, setSources] = useState<Source[] | null>(null);
  const load = useCallback(async () => {
    try { setSources(await api<Source[]>("/sources")); } catch (e) { toast.error((e as Error).message); }
  }, []);
  useEffect(() => { load(); const t = setInterval(() => !document.hidden && load(), 30000); return () => clearInterval(t); }, [load]);

  return (
    <div className="space-y-6">
      <AddSource channels={channels} onAdded={load} />
      {sources === null ? <p className="text-sm text-muted-foreground">Loading…</p>
        : sources.length === 0 ? <Card className="py-6"><CardContent className="text-sm text-muted-foreground">No sources yet. Add a website or feed above.</CardContent></Card>
        : <div className="grid gap-4 lg:grid-cols-2">{sources.map((s) => <SourceCard key={s.id} s={s} channels={channels} reload={load} />)}</div>}
    </div>
  );
}
