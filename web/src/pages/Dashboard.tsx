import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { RefreshCw, ExternalLink, MoreHorizontal, Eye, Send, Zap, SkipForward, Check, RotateCcw } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "@/components/StatusBadge";
import { PlatformIcon } from "@/components/PlatformIcon";
import { api, fmt } from "@/api";
import { TYPES, type Job } from "@/types";
import type { Ctx } from "@/App";

const STATUSES = ["queued", "held", "sent", "failed", "skipped", "cancelled"];

export default function Dashboard({ state, channels, refresh }: Ctx) {
  const [status, setStatus] = useState("queued");
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  const load = useCallback(async () => {
    try { setJobs(await api<Job[]>(`/jobs?status=${status}&limit=200`)); } catch (e) { toast.error((e as Error).message); }
  }, [status]);
  useEffect(() => { load(); }, [load, state.counts]);

  const act = async (id: number, action: string) => {
    setBusy(id);
    try { await api(`/jobs/${id}/${action}`, { method: "POST" }); await Promise.all([load(), refresh()]); }
    catch (e) { toast.error((e as Error).message); }
    finally { setBusy(null); }
  };

  const sync = async () => {
    const r = await api("/ingest-now", { method: "POST" });
    r.error ? toast.error("Sync failed: " + r.error) : toast.success(`Synced, ${r.total ?? 0} listings changed`);
    refresh();
  };

  // Workflow actions available per status; shown in the row's three-dot menu.
  const actionsFor = (j: Job): { action: string; label: string; icon: typeof Zap; destructive?: boolean }[] => {
    switch (j.status) {
      case "queued": return [{ action: "post-now", label: "Post now", icon: Zap }, { action: "skip", label: "Skip", icon: SkipForward }];
      case "held": return [
        { action: "post-now", label: "Approve & post now", icon: Zap }, { action: "approve", label: "Approve (queue)", icon: Check },
        { action: "skip", label: "Skip", icon: SkipForward }];
      case "failed": return [{ action: "retry", label: "Retry", icon: RotateCcw }];
      case "skipped": return [{ action: "approve", label: "Queue anyway", icon: Check }];
      default: return [];
    }
  };

  const menu = (j: Job) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label="More actions"><MoreHorizontal /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        {actionsFor(j).map(({ action, label, icon: Icon }) => (
          <DropdownMenuItem key={action} disabled={busy === j.id} onSelect={() => act(j.id, action)}><Icon />{label}</DropdownMenuItem>
        ))}
        {actionsFor(j).length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem asChild disabled={!j.listing.url}>
          <a href={j.listing.url} target="_blank" rel="noreferrer"><Eye />View listing<ExternalLink className="ml-auto opacity-50" /></a>
        </DropdownMenuItem>
        {j.postUrl ? (
          <DropdownMenuItem asChild>
            <a href={j.postUrl} target="_blank" rel="noreferrer"><Send />View in channel<ExternalLink className="ml-auto opacity-50" /></a>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem disabled><Send />View in channel<span className="ml-auto text-xs">not sent yet</span></DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {channels.length ? channels.map((c) => (
          <Card key={c.id} className="gap-3 py-4">
            <CardContent className="space-y-2 px-4">
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2"><PlatformIcon platform={c.platform} /><span className="truncate font-medium">{c.name}</span></span>
                <StatusBadge status={c.enabled ? c.status.state : "disabled"} />
              </div>
              <div className="text-sm text-muted-foreground">
                {c.status.sentToday}/{c.status.cap} sent today
                {c.status.gapLeftSec ? ` · next in ${Math.ceil(c.status.gapLeftSec / 60)}m` : ""}
              </div>
              {c.lastError && <div className="text-xs text-destructive">{c.lastError}</div>}
            </CardContent>
          </Card>
        )) : <Card className="py-6"><CardContent className="text-sm text-muted-foreground">No channels yet. Add one in Channels.</CardContent></Card>}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={status} onValueChange={setStatus}>
          <TabsList className="h-auto flex-wrap">
            {STATUSES.map((s) => (
              <TabsTrigger key={s} value={s} className="capitalize">{s}<span className="ml-1.5 text-xs text-muted-foreground">{state.counts[s] || 0}</span></TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {state.feedConfigured && ( // the button only makes sense when a listings API (FEED_URL) is set up
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={sync}><RefreshCw />Sync feed now</Button>
          </div>
        )}
      </div>

      <Card className="gap-0 overflow-hidden py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-14" />
              <TableHead>Listing</TableHead>
              <TableHead>Channel</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>When</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {jobs === null ? (
              <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">Loading…</TableCell></TableRow>
            ) : jobs.length === 0 ? (
              <TableRow><TableCell colSpan={6} className="py-10 text-center text-muted-foreground">No {status} posts.</TableCell></TableRow>
            ) : jobs.map((j) => (
              <TableRow key={j.id}>
                <TableCell>
                  {j.listing.imageUrl ? <img src={j.listing.imageUrl} alt="" className="size-10 rounded-md bg-muted object-cover" /> : <div className="size-10 rounded-md bg-muted" />}
                </TableCell>
                <TableCell className="max-w-sm whitespace-normal">
                  <div className="line-clamp-2 font-medium">{j.listing.title}</div>
                  <div className="text-xs text-muted-foreground">{TYPES[j.listing.postType]} · {j.listing.businessName}</div>
                </TableCell>
                <TableCell>{j.channelName}</TableCell>
                <TableCell className="whitespace-normal">
                  <StatusBadge status={j.status} />
                  {j.reason && <div className="mt-1 text-xs text-muted-foreground">{j.reason.startsWith("claims:") ? "Restricted wording: " + j.reason.slice(7).split("|").join(", ") : j.reason}</div>}
                  {j.lastError && <div className="mt-1 text-xs text-destructive">{j.lastError}</div>}
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">
                  {j.sentAt ? `Sent ${fmt(j.sentAt)}` : j.status === "queued" ? (j.plannedAt ? `Planned ${fmt(j.plannedAt)}${j.pinned ? " (fixed)" : ""}` : "No free slot yet") : fmt(j.scheduledAt)}
                  {j.attempts ? <div>attempt {j.attempts}</div> : null}
                </TableCell>
                <TableCell><div className="flex justify-end">{menu(j)}</div></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
