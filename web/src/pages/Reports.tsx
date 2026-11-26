import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Download, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LimitsPanel } from "@/components/LimitsPanel";
import { ListingPostsDrawer } from "@/components/ListingPostsDrawer";
import { StatusBadge } from "@/components/StatusBadge";
import { api, download, fmt } from "@/api";
import { dayLabel } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { TYPES, type Attempt, type Limits, type Report } from "@/types";
import type { Ctx } from "@/App";

const SEG = [
  { key: "sent", label: "Sent", cls: "bg-emerald-500" },
  { key: "failed", label: "Failed", cls: "bg-destructive" },
  { key: "held", label: "Held", cls: "bg-amber-500" },
  { key: "skipped", label: "Skipped", cls: "bg-muted-foreground/40" },
] as const;

const Stat = ({ label, value, sub, tone }: { label: string; value: string | number; sub?: string; tone?: string }) => (
  <Card className="gap-1 py-4"><CardContent className="px-4">
    <div className="text-xs text-muted-foreground">{label}</div>
    <div className={cn("text-2xl font-semibold tabular-nums", tone)}>{value}</div>
    {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
  </CardContent></Card>
);

function Overview({ channels }: { channels: Ctx["channels"] }) {
  const [days, setDays] = useState("7");
  const [channelId, setChannelId] = useState("all");
  const [rep, setRep] = useState<Report | null>(null);
  const q = `days=${days}${channelId !== "all" ? `&channelId=${channelId}` : ""}`;
  useEffect(() => { api<Report>(`/reports?${q}`).then(setRep).catch((e) => toast.error(e.message)); }, [q]);
  const max = Math.max(1, ...(rep?.days ?? []).map((d) => d.sent + d.failed + d.held + d.skipped));
  const t = rep?.totals;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={days} onValueChange={setDays}>
          <SelectTrigger size="sm" className="w-36" aria-label="Range"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="7">Last 7 days</SelectItem><SelectItem value="14">Last 14 days</SelectItem><SelectItem value="30">Last 30 days</SelectItem><SelectItem value="90">Last 90 days</SelectItem></SelectContent>
        </Select>
        <Select value={channelId} onValueChange={setChannelId}>
          <SelectTrigger size="sm" className="w-40" aria-label="Channel"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All channels</SelectItem>{channels.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
        </Select>
        <div className="flex-1" />
        <Button size="sm" variant="outline" onClick={() => download(`/reports/export?kind=daily&${q}`, "postvolley-daily.csv").catch((e) => toast.error(e.message))}><Download />Export daily CSV</Button>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Sent" value={t?.sent ?? "…"} tone="text-emerald-600 dark:text-emerald-400" />
        <Stat label="Failed" value={t?.failed ?? "…"} sub={t?.retries ? `${t.retries} retries` : undefined} tone={t?.failed ? "text-destructive" : undefined} />
        <Stat label="Held" value={t?.held ?? "…"} sub="waiting for approval" />
        <Stat label="Skipped" value={t?.skipped ?? "…"} sub={t?.cancelled ? `${t.cancelled} cancelled` : undefined} />
        <Stat label="Success rate" value={rep?.successRate == null ? "n/a" : `${Math.round(rep.successRate * 100)}%`} sub="sent / (sent + failed)" />
        <Stat label="Clicks" value={t?.clicks ?? "…"} sub={t ? `${t.uniqueClicks} people` : undefined} />
      </div>

      <Card>
        <CardHeader><CardTitle>By day</CardTitle><CardDescription>{rep ? `${dayLabel(rep.from, { month: "short", day: "numeric" })} to ${dayLabel(rep.to, { month: "short", day: "numeric" })} · ${rep.timezone}` : ""}</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-4 text-xs">{SEG.map((s) => <span key={s.key} className="flex items-center gap-1.5"><i className={cn("size-2.5 rounded-sm", s.cls)} />{s.label}</span>)}</div>
          <div className="flex h-44 items-end gap-1" data-testid="day-bars">
            {(rep?.days ?? []).map((d) => {
              const total = d.sent + d.failed + d.held + d.skipped;
              return (
                <div key={d.date} className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${d.date}\nSent ${d.sent}\nFailed ${d.failed}\nHeld ${d.held}\nSkipped ${d.skipped}\nClicks ${d.clicks}`}>
                  <span className="text-[10px] tabular-nums text-muted-foreground">{total || ""}</span>
                  <div className="flex w-full max-w-10 flex-col-reverse overflow-hidden rounded-t-sm" style={{ height: `${(total / max) * 85}%` }}>
                    {SEG.map((s) => d[s.key] > 0 && <div key={s.key} className={s.cls} style={{ flex: d[s.key] }} />)}
                  </div>
                  <span className="text-[10px] text-muted-foreground">{rep!.days.length <= 14 ? dayLabel(d.date, { month: "numeric", day: "numeric" }) : dayLabel(d.date, { day: "numeric" })}</span>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Why posts failed</CardTitle><CardDescription>Same errors are grouped together.</CardDescription></CardHeader>
          <CardContent>
            {!rep?.failureReasons.length ? <p className="text-sm text-muted-foreground">No failures in this period.</p> : (
              <ul className="space-y-2" data-testid="failure-reasons">
                {rep.failureReasons.map((r) => (
                  <li key={r.reason} className="flex items-start justify-between gap-3 text-sm"><span className="break-words">{r.reason}</span><span className="shrink-0 tabular-nums text-muted-foreground">{r.count}×</span></li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card className="gap-0 overflow-hidden py-0">
          <CardHeader className="pt-6 pb-3"><CardTitle>By channel</CardTitle></CardHeader>
          <Table>
            <TableHeader><TableRow><TableHead>Channel</TableHead><TableHead className="text-right">Sent</TableHead><TableHead className="text-right">Failed</TableHead><TableHead className="text-right">Held</TableHead><TableHead className="text-right">Clicks</TableHead></TableRow></TableHeader>
            <TableBody>
              {!rep?.byChannel.length && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">Nothing yet.</TableCell></TableRow>}
              {rep?.byChannel.map((c) => <TableRow key={c.channelId ?? c.name}><TableCell>{c.name}</TableCell><TableCell className="text-right tabular-nums">{c.sent}</TableCell><TableCell className="text-right tabular-nums">{c.failed}</TableCell><TableCell className="text-right tabular-nums">{c.held}</TableCell><TableCell className="text-right tabular-nums">{c.clicks}</TableCell></TableRow>)}
            </TableBody>
          </Table>
        </Card>
      </div>

      <Card className="gap-0 overflow-hidden py-0">
        <CardHeader className="pt-6 pb-3"><CardTitle>Top posts by clicks</CardTitle><CardDescription>People only. Link-preview bots and crawlers are not counted.</CardDescription></CardHeader>
        <Table>
          <TableHeader><TableRow><TableHead>Listing</TableHead><TableHead>Channel</TableHead><TableHead>Posted</TableHead><TableHead className="text-right">Clicks</TableHead><TableHead className="text-right">People</TableHead></TableRow></TableHeader>
          <TableBody>
            {!rep?.topPosts.length && <TableRow><TableCell colSpan={5} className="py-6 text-center text-muted-foreground">No clicks yet. Clicks are counted when a post uses a tracked link (needs PUBLIC_BASE_URL on the server).</TableCell></TableRow>}
            {rep?.topPosts.map((p) => (
              <TableRow key={p.code}>
                <TableCell className="max-w-sm whitespace-normal"><div className="line-clamp-2">{p.title}</div><div className="text-xs text-muted-foreground">{p.postType ? TYPES[p.postType] : ""}</div></TableCell>
                <TableCell>{p.channelName}</TableCell><TableCell className="text-xs text-muted-foreground">{fmt(p.sentAt)}</TableCell>
                <TableCell className="text-right tabular-nums">{p.clicks}</TableCell><TableCell className="text-right tabular-nums">{p.uniqueClicks}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

function PostLog({ channels }: { channels: Ctx["channels"] }) {
  const [channelId, setChannelId] = useState("all");
  const [outcome, setOutcome] = useState("all");
  const [days, setDays] = useState("30");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Attempt[] | null>(null);
  const [more, setMore] = useState<number | null>(null);
  const [open, setOpen] = useState<number | null>(null);

  const query = useCallback((before?: number) =>
    `/attempts?days=${days}&limit=50${channelId !== "all" ? `&channelId=${channelId}` : ""}${outcome !== "all" ? `&outcome=${outcome}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}${before ? `&before=${before}` : ""}`, [days, channelId, outcome, q]);
  useEffect(() => {
    const t = setTimeout(() => api<{ items: Attempt[]; nextBefore: number | null }>(query()).then((r) => { setRows(r.items); setMore(r.nextBefore); }).catch((e) => toast.error(e.message)), 250);
    return () => clearTimeout(t);
  }, [query]);
  const loadMore = async () => { if (!more) return; const r = await api<{ items: Attempt[]; nextBefore: number | null }>(query(more)); setRows((p) => [...(p ?? []), ...r.items]); setMore(r.nextBefore); };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="h-8 w-56" placeholder="Search listing or error…" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select value={channelId} onValueChange={setChannelId}>
          <SelectTrigger size="sm" className="w-40" aria-label="Channel"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All channels</SelectItem>{channels.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={outcome} onValueChange={setOutcome}>
          <SelectTrigger size="sm" className="w-36" aria-label="Outcome"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All outcomes</SelectItem><SelectItem value="sent">Sent</SelectItem><SelectItem value="failed">Failed</SelectItem><SelectItem value="retry,rate_limited">Retries</SelectItem>
            <SelectItem value="held">Held</SelectItem><SelectItem value="skipped">Skipped</SelectItem><SelectItem value="cancelled">Cancelled</SelectItem>
          </SelectContent>
        </Select>
        <Select value={days} onValueChange={setDays}>
          <SelectTrigger size="sm" className="w-32" aria-label="Range"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="7">Last 7 days</SelectItem><SelectItem value="30">Last 30 days</SelectItem><SelectItem value="90">Last 90 days</SelectItem></SelectContent>
        </Select>
        <div className="flex-1" />
        <Button size="sm" variant="outline" onClick={() => download(`/reports/export?kind=log&days=${days}${channelId !== "all" ? `&channelId=${channelId}` : ""}`, "postvolley-log.csv").catch((e) => toast.error(e.message))}><Download />Export CSV</Button>
      </div>
      <Card className="gap-0 overflow-hidden py-0">
        <Table>
          <TableHeader><TableRow><TableHead>Time</TableHead><TableHead>Listing</TableHead><TableHead>Channel</TableHead><TableHead>Result</TableHead><TableHead>Details</TableHead><TableHead className="text-right">Clicks</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {rows === null && <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">Loading…</TableCell></TableRow>}
            {rows?.length === 0 && <TableRow><TableCell colSpan={7} className="py-10 text-center text-muted-foreground">Nothing in the log for these filters.</TableCell></TableRow>}
            {rows?.map((a) => (
              <TableRow key={a.id} data-testid="log-row" className={a.listingId ? "cursor-pointer" : ""} onClick={() => a.listingId && setOpen(a.listingId)}>
                <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{fmt(a.at)}</TableCell>
                <TableCell className="max-w-xs whitespace-normal"><div className="line-clamp-2 font-medium">{a.title ?? "(listing removed)"}</div><div className="text-xs text-muted-foreground">{a.postType ? TYPES[a.postType] : ""}</div></TableCell>
                <TableCell>{a.channelName ?? "(removed)"}</TableCell>
                <TableCell><StatusBadge status={a.outcome} />{a.attemptNo > 0 && <div className="mt-1 text-xs text-muted-foreground">try {a.attemptNo}</div>}</TableCell>
                <TableCell className="max-w-xs whitespace-normal text-xs text-muted-foreground">{a.message ? `${a.errorCode ? a.errorCode + ": " : ""}${a.message}` : a.latencyMs != null ? `${a.latencyMs} ms` : ""}</TableCell>
                <TableCell className="text-right tabular-nums">{a.outcome === "sent" ? a.clicks : ""}</TableCell>
                <TableCell onClick={(e) => e.stopPropagation()}>{a.postUrl && <Button size="icon-sm" variant="ghost" asChild aria-label="View in channel"><a href={a.postUrl} target="_blank" rel="noreferrer"><ExternalLink /></a></Button>}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      {more && <div className="text-center"><Button variant="outline" onClick={loadMore}>Load more</Button></div>}
      <ListingPostsDrawer listingId={open} onClose={() => setOpen(null)} />
    </div>
  );
}

export default function ReportsPage({ state, channels }: Ctx) {
  const [limits, setLimits] = useState<Limits[]>([]);
  const load = useCallback(() => api<{ channels: Limits[] }>("/limits").then((r) => setLimits(r.channels)).catch(() => {}), []);
  useEffect(() => { load(); const t = setInterval(() => !document.hidden && load(), 20000); return () => clearInterval(t); }, [load, state.counts]);
  return (
    <div className="space-y-6">
      <section className="space-y-3"><h2 className="text-sm font-semibold">Daily limits</h2><LimitsPanel limits={limits} tz={state.settings.timezone} /></section>
      <Tabs defaultValue="overview">
        <TabsList><TabsTrigger value="overview">Overview</TabsTrigger><TabsTrigger value="log">Post log</TabsTrigger></TabsList>
        <TabsContent value="overview" className="mt-4"><Overview channels={channels} /></TabsContent>
        <TabsContent value="log" className="mt-4"><PostLog channels={channels} /></TabsContent>
      </Tabs>
    </div>
  );
}
