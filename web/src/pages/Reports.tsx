import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Download, ExternalLink, MoreVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DataTableShell } from "@/components/ui/data-table-shell";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LimitsPanel } from "@/components/LimitsPanel";
import { ListingPostsDrawer } from "@/components/ListingPostsDrawer";
import { StatusBadge } from "@/components/StatusBadge";
import { PageHeader } from "@/components/layout/PageHeader";
import { api, download, fmt } from "@/api";
import { dayLabel } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { motion } from "framer-motion";
import { snappy } from "@/lib/motion";
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { TYPES, type Attempt, type Limits, type Report } from "@/types";
import type { Ctx } from "@/App";

const SERIES = [
  { key: "sent", label: "Sent", color: "var(--success)" },
  { key: "failed", label: "Failed", color: "var(--destructive)" },
  { key: "held", label: "Held", color: "var(--warning)" },
  { key: "skipped", label: "Skipped", color: "var(--muted-foreground)" },
  { key: "cancelled", label: "Cancelled", color: "var(--chart-2)" },
  { key: "retries", label: "Retries", color: "var(--chart-4)" },
] as const;

function ReportChartTooltip({ active, payload, label, timezone }: { active?: boolean; payload?: { dataKey?: string; name?: string; value?: number; color?: string }[]; label?: string; timezone: string }) {
  if (!active || !payload?.length || !label) return null;
  const rows = [...payload].reverse();
  return <div className="min-w-40 rounded-lg border border-border bg-popover p-3 text-xs text-popover-foreground shadow-md">
    <p className="mb-2 font-medium">{dayLabel(label, { weekday: "short", month: "short", day: "numeric" })} <span className="font-normal text-muted-foreground">· {timezone}</span></p>
    <div className="space-y-1.5">{rows.map((row) => <div key={row.dataKey} className="flex items-center justify-between gap-5"><span className="flex items-center gap-2 text-muted-foreground"><i className="size-2 rounded-sm" style={{ backgroundColor: row.color }} />{row.name}</span><span className="font-medium tabular-nums">{row.value ?? 0}</span></div>)}</div>
  </div>;
}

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
  const [reportLoading, setReportLoading] = useState(true);
  const [reportError, setReportError] = useState("");
  const q = `days=${days}${channelId !== "all" ? `&channelId=${channelId}` : ""}`;
  useEffect(() => {
    let current = true;
    setReportLoading(true); setReportError(""); setRep(null);
    api<Report>(`/reports?${q}`).then((data) => { if (current) setRep(data); }).catch((e) => { if (current) { setReportError((e as Error).message); toast.error((e as Error).message); } }).finally(() => { if (current) setReportLoading(false); });
    return () => { current = false; };
  }, [q]);
  const t = rep?.totals;
  const hasActivity = !!rep?.days.some((d) => d.sent + d.failed + d.held + d.skipped + d.cancelled + d.retries + d.clicks > 0);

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
        <Stat label="Sent" value={t?.sent ?? "…"} tone="text-success" />
        <Stat label="Failed" value={t?.failed ?? "…"} sub={t?.retries ? `${t.retries} retries` : undefined} tone={t?.failed ? "text-destructive" : undefined} />
        <Stat label="Held" value={t?.held ?? "…"} sub="waiting for approval" />
        <Stat label="Skipped" value={t?.skipped ?? "…"} sub={t?.cancelled ? `${t.cancelled} cancelled` : undefined} />
        <Stat label="Success rate" value={reportLoading ? "…" : rep?.successRate == null ? "n/a" : `${Math.round(rep.successRate * 100)}%`} sub="sent / (sent + failed)" />
        <Stat label="Clicks" value={t?.clicks ?? "…"} sub={t ? `${t.uniqueClicks} people` : undefined} />
      </div>

      <Card>
        <CardHeader><CardTitle>Activity by day</CardTitle><CardDescription>{reportLoading ? "Loading report data…" : rep ? `${dayLabel(rep.from, { month: "short", day: "numeric" })} to ${dayLabel(rep.to, { month: "short", day: "numeric" })} · ${rep.timezone}` : ""}</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          {reportError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">Could not load report data: {reportError}</p>}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            {SERIES.map((s) => <span key={s.key} className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm" style={{ backgroundColor: s.color }} />{s.label}</span>)}
            <span className="flex items-center gap-1.5"><i className="h-0.5 w-3 bg-primary" />Clicks</span>
          </div>
          <div className="relative h-64 w-full sm:h-72" data-testid="activity-chart" role="img" aria-label="Daily stacked posts by outcome with clicks trend">
            {rep && !reportLoading && <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <ComposedChart data={rep.days} margin={{ top: 8, right: 4, bottom: 2, left: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
                <XAxis dataKey="date" tickFormatter={(date: string) => dayLabel(date, rep.days.length <= 14 ? { month: "numeric", day: "numeric" } : { day: "numeric" })} interval={Math.max(0, Math.ceil(rep.days.length / 12) - 1)} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={{ stroke: "var(--border)" }} minTickGap={8} />
                <YAxis yAxisId="posts" allowDecimals={false} width={38} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
                <YAxis yAxisId="clicks" orientation="right" allowDecimals={false} width={34} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
                <Tooltip content={<ReportChartTooltip timezone={rep.timezone} />} cursor={{ fill: "var(--muted)", opacity: 0.45 }} />
                {SERIES.map((s) => <Bar key={s.key} yAxisId="posts" dataKey={s.key} name={s.label} stackId="posts" fill={s.color} maxBarSize={32} />)}
                <Line yAxisId="clicks" type="monotone" dataKey="clicks" name="Clicks" stroke="var(--primary)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
              </ComposedChart>
            </ResponsiveContainer>}
            {reportLoading && <div className="grid h-full place-items-center rounded-lg border border-dashed border-border text-sm text-muted-foreground">Loading chart…</div>}
            {!reportLoading && rep && !hasActivity && <div className="pointer-events-none absolute inset-0 grid place-items-center"><span className="rounded-md border border-border bg-background/90 px-3 py-2 text-sm text-muted-foreground">No activity in this date range.</span></div>}
            {!reportLoading && !rep && !reportError && <div className="grid h-full place-items-center text-sm text-muted-foreground">No report data available.</div>}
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
        <section className="space-y-3"><h3 className="text-sm font-semibold">By channel</h3>
          <DataTableShell rows={rep?.byChannel ?? []} loading={!rep}>
            {(channelsOnPage) => <Table>
              <TableHeader><TableRow><TableHead>Channel</TableHead><TableHead className="text-right">Sent</TableHead><TableHead className="text-right">Failed</TableHead><TableHead className="text-right">Held</TableHead><TableHead className="text-right">Clicks</TableHead></TableRow></TableHeader>
              <TableBody>
                {!rep && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">Loading channels…</TableCell></TableRow>}
                {rep && !rep.byChannel.length && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">Nothing yet.</TableCell></TableRow>}
                {channelsOnPage.map((c) => <TableRow key={c.channelId ?? c.name}><TableCell><div className="flex min-w-40 items-center gap-3.5"><span className="grid size-9 shrink-0 place-items-center rounded-full border border-border bg-muted text-xs font-medium text-muted-foreground">{c.name?.trim().charAt(0).toUpperCase() || "-"}</span><span className="min-w-0"><span className="block truncate text-sm font-medium leading-snug text-foreground">{c.name || "-"}</span><span className="mt-0.5 block truncate font-mono text-xs text-muted-foreground/80">{c.channelId == null ? "-" : `#${c.channelId}`}</span></span></div></TableCell><TableCell className="text-right tabular-nums">{c.sent}</TableCell><TableCell className="text-right tabular-nums">{c.failed}</TableCell><TableCell className="text-right tabular-nums">{c.held}</TableCell><TableCell className="text-right tabular-nums">{c.clicks}</TableCell></TableRow>)}
              </TableBody>
            </Table>}
          </DataTableShell>
        </section>
      </div>

      <section className="space-y-3">
        <div><h3 className="text-sm font-semibold">Top posts by clicks</h3><p className="text-xs text-muted-foreground">People only. Link-preview bots and crawlers are not counted.</p></div>
        <DataTableShell rows={rep?.topPosts ?? []} loading={!rep}>
          {(postsOnPage) => <Table>
          <TableHeader><TableRow><TableHead>Listing</TableHead><TableHead>Channel</TableHead><TableHead>Posted</TableHead><TableHead className="text-right">Clicks</TableHead><TableHead className="text-right">People</TableHead></TableRow></TableHeader>
          <TableBody>
            {!rep && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">Loading posts…</TableCell></TableRow>}
            {rep && !rep.topPosts.length && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">No clicks yet. Clicks are counted when a post uses a tracked link (needs PUBLIC_BASE_URL on the server).</TableCell></TableRow>}
            {postsOnPage.map((p) => (
              <TableRow key={p.code}>
                <TableCell className="max-w-sm whitespace-normal"><div className="flex min-w-44 items-center gap-3.5"><span className="grid size-9 shrink-0 place-items-center rounded-full border border-border bg-muted text-xs font-medium text-muted-foreground">{p.title?.trim().charAt(0).toUpperCase() || "-"}</span><span className="min-w-0"><span className="block line-clamp-2 font-medium">{p.title || "-"}</span><span className="mt-0.5 block truncate font-mono text-xs text-muted-foreground/80">#{p.jobId ?? "-"} · {p.postType ? TYPES[p.postType] : "-"}</span></span></div></TableCell>
                <TableCell>{p.channelName || "-"}</TableCell><TableCell className="whitespace-nowrap text-xs text-muted-foreground">{p.sentAt ? fmt(p.sentAt) : "-"}</TableCell>
                <TableCell className="text-right tabular-nums">{p.clicks}</TableCell><TableCell className="text-right tabular-nums">{p.uniqueClicks}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          </Table>}
        </DataTableShell>
      </section>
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
      <DataTableShell rows={rows ?? []} loading={rows === null} hasMore={more !== null}>
        {(pageRows) => <Table>
          <TableHeader><TableRow><TableHead>Created at</TableHead><TableHead>Listing</TableHead><TableHead>Channel</TableHead><TableHead>Result</TableHead><TableHead>Details</TableHead><TableHead className="text-right">Clicks</TableHead><TableHead className="w-12 text-right">Actions</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows === null && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">Loading…</TableCell></TableRow>}
            {rows?.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">Nothing in the log for these filters.</TableCell></TableRow>}
            {pageRows.map((a) => (
              <TableRow key={a.id} data-testid="log-row" className={a.listingId ? "cursor-pointer" : ""} onClick={() => a.listingId && setOpen(a.listingId)}>
                <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{a.at ? fmt(a.at) : "-"}</TableCell>
                <TableCell className="max-w-xs whitespace-normal"><div className="flex min-w-44 items-center gap-3.5"><span className="grid size-9 shrink-0 place-items-center rounded-full border border-border bg-muted text-xs font-medium text-muted-foreground">{a.title?.trim().charAt(0).toUpperCase() || "-"}</span><span className="min-w-0"><span className="block line-clamp-2 font-medium">{a.title || "(listing removed)"}</span><span className="mt-0.5 block truncate font-mono text-xs text-muted-foreground/80">{a.listingId == null ? "-" : `#${a.listingId}`} · {a.postType ? TYPES[a.postType] : "-"}</span></span></div></TableCell>
                <TableCell>{a.channelName || "-"}</TableCell>
                <TableCell><StatusBadge status={a.outcome} />{a.attemptNo > 0 && <div className="mt-1 text-xs text-muted-foreground">try {a.attemptNo}</div>}</TableCell>
                <TableCell className="max-w-xs whitespace-normal text-xs text-muted-foreground">{a.message ? `${a.errorCode ? a.errorCode + ": " : ""}${a.message}` : a.latencyMs != null ? `${a.latencyMs} ms` : "-"}</TableCell>
                <TableCell className="text-right tabular-nums">{a.outcome === "sent" ? a.clicks : "-"}</TableCell>
                <TableCell onClick={(e) => e.stopPropagation()}>{a.postUrl ? <DropdownMenu><DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-foreground" aria-label="Post actions"><MoreVertical className="h-4 w-4" /></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem asChild><a href={a.postUrl} target="_blank" rel="noreferrer"><ExternalLink />View in channel</a></DropdownMenuItem></DropdownMenuContent></DropdownMenu> : <span className="text-muted-foreground">-</span>}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>}
      </DataTableShell>
      {more && <div className="text-center"><Button variant="outline" onClick={loadMore}>Load more</Button></div>}
      <ListingPostsDrawer listingId={open} onClose={() => setOpen(null)} />
    </div>
  );
}

export default function ReportsPage({ state, channels }: Ctx) {
  const [reportTab, setReportTab] = useState("overview");
  const [limits, setLimits] = useState<Limits[]>([]);
  const load = useCallback(() => api<{ channels: Limits[] }>("/limits").then((r) => setLimits(r.channels)).catch(() => {}), []);
  useEffect(() => { load(); const t = setInterval(() => !document.hidden && load(), 20000); return () => clearInterval(t); }, [load, state.counts]);
  return (
    <div className="space-y-6">
      <PageHeader title="Performance" description="Delivery, failures and clicks across channels, plus today's rate-limit headroom." />
      <section className="space-y-3"><h3 className="text-sm font-semibold">Daily limits</h3><LimitsPanel limits={limits} tz={state.settings.timezone} /></section>
      <Tabs value={reportTab} onValueChange={setReportTab}>
        <div className="overflow-x-auto pb-0.5"><TabsList className="h-9 w-max gap-0.5 rounded-md bg-muted/70 p-1">
          {[{ id: "overview", label: "Overview" }, { id: "log", label: "Post log" }].map(({ id, label }) => <TabsTrigger key={id} value={id} className="relative h-7 rounded-md border-0 px-3 text-xs text-muted-foreground shadow-none data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none">{reportTab === id && <motion.span layoutId="reports-tab-pill" transition={snappy} className="absolute inset-0 rounded-md border border-border bg-background" />}<span className="relative">{label}</span></TabsTrigger>)}
        </TabsList></div>
        <TabsContent value="overview" className="mt-4"><Overview channels={channels} /></TabsContent>
        <TabsContent value="log" className="mt-4"><PostLog channels={channels} /></TabsContent>
      </Tabs>
    </div>
  );
}
