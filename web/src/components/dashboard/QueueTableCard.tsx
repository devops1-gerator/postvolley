import { motion } from "framer-motion";
import { Ban, CalendarClock, Check, ExternalLink, Eye, Hand, Inbox, MoreVertical, PenSquare, RotateCcw, Send, SkipForward, Zap, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DataTableShell } from "@/components/ui/data-table-shell";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { StatusBadge } from "@/components/StatusBadge";
import { PlatformIcon } from "@/components/PlatformIcon";
import { fmt } from "@/api";
import { cn } from "@/lib/utils";
import { snappy } from "@/lib/motion";
import { JOB_STATUSES, TYPES, type Job, type JobAction, type JobStatus } from "@/types";

type RowAction = { action: JobAction | "reschedule"; label: string; icon: LucideIcon; destructive?: boolean };

const ACTIONS: Record<JobStatus, RowAction[]> = {
  queued: [{ action: "post-now", label: "Send now", icon: Zap }, { action: "reschedule", label: "Reschedule", icon: CalendarClock }, { action: "hold", label: "Hold", icon: Hand }, { action: "skip", label: "Skip", icon: SkipForward }, { action: "cancel", label: "Cancel", icon: Ban, destructive: true }],
  held: [{ action: "post-now", label: "Approve & send now", icon: Zap }, { action: "approve", label: "Approve (queue)", icon: Check }, { action: "skip", label: "Skip", icon: SkipForward }, { action: "cancel", label: "Cancel", icon: Ban, destructive: true }],
  failed: [{ action: "retry", label: "Retry", icon: RotateCcw }, { action: "cancel", label: "Cancel", icon: Ban, destructive: true }],
  skipped: [{ action: "approve", label: "Queue anyway", icon: Check }],
  sent: [], cancelled: [],
};

const EMPTY: Record<JobStatus, string> = {
  queued: "New listings and composed posts land here and go out in each channel's next free slot.",
  held: "Posts with restricted wording wait here for your approval.",
  sent: "Delivered posts show up here with a link to the channel.",
  failed: "Nothing has failed. Posts that run out of retries appear here.",
  skipped: "Skipped posts appear here and can be queued again.",
  cancelled: "Cancelled posts appear here.",
};

type Props = {
  status: JobStatus; onStatus: (s: JobStatus) => void; counts: Record<string, number>; jobs: Job[] | null; busyId: number | null;
  onAction: (j: Job, a: JobAction | "reschedule") => void; onCompose: () => void;
};

function StatusTabs({ status, onStatus, counts }: Pick<Props, "status" | "onStatus" | "counts">) {
  return (
    <Tabs value={status} onValueChange={(v) => onStatus(v as JobStatus)} className="min-w-0">
      <div className="-mx-1 overflow-x-auto px-1 pb-0.5">
        <TabsList className="h-9 w-max gap-0.5 rounded-md bg-muted/70 p-1">
          {JOB_STATUSES.map((s) => (
            <TabsTrigger key={s} value={s} data-testid={`queue-tab-${s}`}
              className="relative h-7 rounded-md border-0 px-3 text-xs capitalize text-muted-foreground shadow-none data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none">
              {status === s && <motion.span layoutId="queue-tab-pill" transition={snappy} className="absolute inset-0 rounded-md border border-border bg-background" />}
              <span className="relative flex items-center gap-1.5">{s}<Badge variant="secondary" className="h-4 min-w-4 rounded-full px-1 text-[10px] tabular-nums">{counts[s] || 0}</Badge></span>
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
    </Tabs>
  );
}

function RowMenu({ j, busy, onAction }: { j: Job; busy: boolean; onAction: Props["onAction"] }) {
  const acts = ACTIONS[j.status];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" className="h-8 w-8 rounded-md text-muted-foreground hover:text-foreground" aria-label="Post actions" data-testid={`queue-row-actions-${j.id}`}><MoreVertical className="h-4 w-4" /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        {acts.map(({ action, label, icon: Icon, destructive }) => (
          <DropdownMenuItem key={action} disabled={busy} onSelect={() => onAction(j, action)} className={cn(destructive && "text-destructive focus:text-destructive")} data-testid={`queue-action-${action}-${j.id}`}><Icon />{label}</DropdownMenuItem>
        ))}
        {acts.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem asChild disabled={!j.listing.url}><a href={j.listing.url} target="_blank" rel="noreferrer"><Eye />View listing<ExternalLink className="ml-auto opacity-50" /></a></DropdownMenuItem>
        {j.postUrl
          ? <DropdownMenuItem asChild><a href={j.postUrl} target="_blank" rel="noreferrer"><Send />View in channel<ExternalLink className="ml-auto opacity-50" /></a></DropdownMenuItem>
          : <DropdownMenuItem disabled><Send />View in channel<span className="ml-auto text-xs">not sent</span></DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function When({ j }: { j: Job }) {
  const at = j.sentAt || (j.status === "queued" ? j.plannedAt : j.scheduledAt);
  const label = j.sentAt ? "Sent" : j.status === "queued" ? (j.plannedAt ? (j.pinned ? "Fixed" : "Planned") : null) : "Created";
  if (!at || !label) return <span className="text-xs text-muted-foreground">No free slot yet</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="cursor-default text-xs"><span className="text-muted-foreground">{label} </span><span className="tabular-nums text-foreground">{fmt(at)}</span>{j.attempts > 0 && <span className="block text-muted-foreground">attempt {j.attempts}</span>}</span>
      </TooltipTrigger>
      <TooltipContent>{new Date(at).toUTCString()}</TooltipContent>
    </Tooltip>
  );
}

function EmptyRow({ status, onCompose }: { status: JobStatus; onCompose: () => void }) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell colSpan={5} className="py-14">
        <div className="flex w-full max-w-full flex-col items-center gap-3 text-center" data-testid="queue-empty-state">
          <span className="grid size-11 place-items-center rounded-xl border border-border bg-muted/50 text-muted-foreground"><Inbox className="size-5" /></span>
          <div className="space-y-1"><p className="text-sm font-medium text-foreground">No {status} posts yet</p><p className="text-xs text-muted-foreground">{EMPTY[status]}</p></div>
          <Button variant="outline" size="sm" className="rounded-md" onClick={onCompose} data-testid="queue-empty-compose-btn"><PenSquare />Compose a post</Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

function JobRow({ j, busy, onAction }: { j: Job; busy: boolean; onAction: Props["onAction"] }) {
  return (
    <TableRow className={cn("transition-opacity", busy && "opacity-50")} data-testid={`queue-row-${j.id}`}>
      <TableCell className="min-w-[240px] max-w-full whitespace-normal">
        <div className="flex items-center gap-3">
          {j.listing.imageUrl ? <img src={j.listing.imageUrl} alt="" className="size-9 shrink-0 rounded-full border border-border bg-muted object-cover" /> : <div className="size-9 shrink-0 rounded-full border border-border bg-muted" />}
          <div className="min-w-0"><div className="line-clamp-1 text-sm font-medium">{j.listing.title || "-"}</div><div className="mt-0.5 truncate font-mono text-xs text-muted-foreground/80">#{j.listingId} · {TYPES[j.listing.postType] || "-"} · {j.listing.businessName || "-"}</div></div>
        </div>
      </TableCell>
      <TableCell><span className="inline-flex max-w-full items-center gap-2 text-sm"><PlatformIcon platform={j.channelPlatform} className="size-4 rounded text-[8px]" /><span className="max-w-full truncate">{j.channelName || "-"}</span></span></TableCell>
      <TableCell className="max-w-full whitespace-normal">
        <StatusBadge status={j.status} />
        {j.reason && <div className="mt-1 line-clamp-2 text-xs text-muted-foreground">{j.reason.startsWith("claims:") ? "Restricted wording: " + j.reason.slice(7).split("|").join(", ") : j.reason}</div>}
        {j.lastError && <div className="mt-1 line-clamp-2 text-xs text-destructive">{j.lastError}</div>}
      </TableCell>
      <TableCell className="whitespace-nowrap"><When j={j} /></TableCell>
      <TableCell className="text-right"><RowMenu j={j} busy={busy} onAction={onAction} /></TableCell>
    </TableRow>
  );
}

export function QueueTableCard(p: Props) {
  return (
    <DataTableShell rows={p.jobs ?? []} loading={p.jobs === null} testId="queue-card" header={<div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
      <div><h3 className="text-sm font-semibold">Publishing Queue</h3><p className="text-xs text-muted-foreground">Every post, per channel, by status.</p></div>
      <StatusTabs status={p.status} onStatus={p.onStatus} counts={p.counts} />
    </div>}>
      {(pageJobs) => <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {["Listing", "Channel", "Status", "Scheduled / sent"].map((h) => <TableHead key={h}>{h}</TableHead>)}
              <TableHead className="w-12 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {p.jobs === null
              ? Array.from({ length: 3 }, (_, i) => <TableRow key={i}><TableCell colSpan={5}><div className="h-9 animate-pulse rounded-lg bg-muted/60" /></TableCell></TableRow>)
              : p.jobs.length === 0 ? <EmptyRow status={p.status} onCompose={p.onCompose} />
              : pageJobs.map((j) => <JobRow key={j.id} j={j} busy={p.busyId === j.id} onAction={p.onAction} />)}
          </TableBody>
        </Table>}
    </DataTableShell>
  );
}
