import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Check, ChevronDown, ExternalLink, MoreVertical, Plus, RefreshCw, Rss, Search, Settings2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DataTableShell } from "@/components/ui/data-table-shell";
import { Switch } from "@/components/ui/switch";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { PlatformIcon } from "@/components/PlatformIcon";
import { PageHeader } from "@/components/layout/PageHeader";
import { api, fmt } from "@/api";
import type { Channel, FeedPreview, Source } from "@/types";
import type { Ctx } from "@/App";

type SourceResult = { newItems: number; queued: number };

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
      const r = await api<{ result: SourceResult }>("/sources", { body: { url: preview?.feedUrl || url, name, channelIds, intervalMin: +intervalMin, startWith: +startWith, keywords } });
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
          <Input data-testid="source-url-input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/blog  or  https://example.com/feed.xml  or  …/feed.json" aria-label="Website or feed address" />
          <Button type="submit" variant="outline" disabled={fetching || !url.trim()} data-testid="source-fetch-btn"><Search />{fetching ? "Fetching…" : "Fetch"}</Button>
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
            <Button onClick={add} disabled={saving || !channelIds.length} data-testid="source-add-btn"><Plus />{saving ? "Adding…" : "Add source"}</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function SourceRow({ s, channels, reload }: { s: Source; channels: Channel[]; reload: () => Promise<void> }) {
  const [kw, setKw] = useState(s.keywords.join(", "));
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const patch = async (body: object, msg = "Saved") => {
    try { await api(`/sources/${s.id}`, { method: "PATCH", body }); toast.success(msg); await reload(); }
    catch (e) { toast.error((e as Error).message); }
  };
  const check = async () => {
    setBusy(true);
    try { const r = await api<{ result: SourceResult }>(`/sources/${s.id}/check`, { method: "POST" }); toast.success(r.result.queued ? `${r.result.queued} new post${r.result.queued > 1 ? "s" : ""} queued` : "Checked. Nothing new."); }
    catch (e) { toast.error((e as Error).message); }
    finally { setBusy(false); reload(); }
  };
  const remove = async () => {
    try { const r = await api<{ cancelled: number }>(`/sources/${s.id}`, { method: "DELETE" }); toast.success(`Source removed${r.cancelled ? ", waiting posts cancelled" : ""}`); reload(); }
    catch (e) { toast.error((e as Error).message); }
  };

  return <>
    <TableRow data-testid={`source-row-${s.id}`} className={!s.enabled ? "text-muted-foreground" : undefined}>
      <TableCell><div className="flex min-w-56 items-center gap-3.5"><span className="grid size-9 shrink-0 place-items-center rounded-full border border-border bg-muted text-muted-foreground"><Rss className="size-4" /></span><span className="min-w-0"><span className="block truncate text-sm font-medium leading-snug text-foreground">{s.name || "-"}</span><a href={s.feedUrl} target="_blank" rel="noreferrer" title={s.feedUrl} className="mt-0.5 flex max-w-60 items-center gap-1 truncate font-mono text-xs text-muted-foreground/80 hover:text-foreground">{s.feedUrl || "-"}<ExternalLink className="size-3 shrink-0" /></a><span className="block font-mono text-[10px] text-muted-foreground/70">#{s.id}</span></span></div></TableCell>
      <TableCell><Badge variant="secondary">Feed</Badge></TableCell>
      <TableCell className="whitespace-nowrap tabular-nums"><span className="block font-medium">{s.itemsSeen}</span><span className="text-xs text-muted-foreground">{s.queued} queued · {s.sent} sent</span></TableCell>
      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{s.lastCheckedAt ? fmt(s.lastCheckedAt) : "-"}</TableCell>
      <TableCell><div className="flex items-center gap-2"><Switch checked={s.enabled} onCheckedChange={(enabled) => patch({ enabled }, enabled ? "Source resumed" : "Source paused")} aria-label={`${s.enabled ? "Pause" : "Resume"} ${s.name}`} /><span className="text-xs text-muted-foreground">{s.enabled ? "Active" : "Paused"}</span></div></TableCell>
      <TableCell className="text-right"><div className="flex items-center justify-end gap-1"><Button type="button" size="sm" variant="ghost" className="h-8 gap-1.5 text-muted-foreground" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded} aria-label={`${expanded ? "Hide" : "Manage"} ${s.name}`}><Settings2 className="size-4" /><span className="hidden lg:inline">Manage</span><ChevronDown className={`size-3.5 transition-transform ${expanded ? "rotate-180" : ""}`} /></Button><DropdownMenu><DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-foreground" aria-label={`Actions for ${s.name}`}><MoreVertical className="h-4 w-4" /></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem disabled={busy} onSelect={check}><RefreshCw className={busy ? "animate-spin" : ""} />Check now</DropdownMenuItem><DropdownMenuItem onSelect={() => patch({ enabled: !s.enabled }, s.enabled ? "Source paused" : "Source resumed")}>{s.enabled ? "Pause source" : "Resume source"}</DropdownMenuItem><DropdownMenuSeparator /><DropdownMenuItem variant="destructive" onSelect={() => setConfirmRemove(true)}><Trash2 />Remove source</DropdownMenuItem></DropdownMenuContent></DropdownMenu></div></TableCell>
    </TableRow>
    {expanded && <TableRow className="hover:bg-transparent"><TableCell colSpan={6} className="bg-muted/10">
      <div className="grid gap-4 p-1 sm:grid-cols-2">
        <div className="grid gap-1.5"><Label>Check every</Label><Select value={String(s.intervalMin)} onValueChange={(v) => patch({ intervalMin: +v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{INTERVALS.map(([m, l]) => <SelectItem key={m} value={String(m)}>{l}</SelectItem>)}</SelectContent></Select></div>
        <div className="grid gap-1.5"><Label>Only articles mentioning</Label><Input value={kw} placeholder="empty = every article" onChange={(e) => setKw(e.target.value)} onBlur={() => kw !== s.keywords.join(", ") && patch({ keywords: kw })} /></div>
        <div className="grid gap-1.5 sm:col-span-2"><Label>Post to</Label><ChannelPicker channels={channels} value={s.channelIds} onChange={(ids) => ids.length ? patch({ channelIds: ids }) : toast.error("Keep at least one channel.")} /></div>
        {s.lastError && <p className="text-sm text-destructive sm:col-span-2" role="alert">Last check failed: {s.lastError}</p>}
      </div>
    </TableCell></TableRow>}
    <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Remove {s.name}?</AlertDialogTitle><AlertDialogDescription>The feed stops being checked and its {s.queued} waiting post{s.queued === 1 ? "" : "s"} will be cancelled. Posts already sent stay in your reports.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Keep</AlertDialogCancel><AlertDialogAction onClick={remove}>Remove source</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </>;
}

export default function SourcesPage({ channels }: Ctx) {
  const [sources, setSources] = useState<Source[] | null>(null);
  const load = useCallback(async () => {
    try { setSources(await api<Source[]>("/sources")); } catch (e) { toast.error((e as Error).message); }
  }, []);
  useEffect(() => { load(); const t = setInterval(() => !document.hidden && load(), 30000); return () => clearInterval(t); }, [load]);

  return (
    <div className="space-y-6">
      <PageHeader title="Content sources" description="Websites and RSS, Atom or JSON feeds that PostVolley watches for new articles to auto-post." />
      <AddSource channels={channels} onAdded={load} />
      <DataTableShell rows={sources ?? []} loading={sources === null} testId="sources-table">
        {(pageSources) => <Table>
          <TableHeader><TableRow><TableHead>Source</TableHead><TableHead>Type</TableHead><TableHead>Items</TableHead><TableHead>Last synced</TableHead><TableHead>Status</TableHead><TableHead className="w-12 text-right">Actions</TableHead></TableRow></TableHeader>
          <TableBody>
            {sources === null && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">Loading sources…</TableCell></TableRow>}
            {sources?.length === 0 && <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground" data-testid="sources-empty">No sources yet. Add a website or feed above.</TableCell></TableRow>}
            {pageSources.map((s) => <SourceRow key={s.id} s={s} channels={channels} reload={load} />)}
          </TableBody>
        </Table>}
      </DataTableShell>
    </div>
  );
}
