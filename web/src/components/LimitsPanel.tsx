import { Info } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { StatusBadge } from "@/components/StatusBadge";
import { PlatformIcon } from "@/components/PlatformIcon";
import { cn } from "@/lib/utils";
import { dayLabel, dayInTz, timeIn } from "@/lib/dates";
import type { Limits } from "@/types";

const when = (iso: string | null, tz: string) => {
  if (!iso) return "none planned";
  const d = dayInTz(new Date(iso), tz), today = dayInTz(new Date(), tz);
  return `${d === today ? "today" : dayLabel(d, { weekday: "short", month: "short", day: "numeric" })}, ${timeIn(iso, tz)}`;
};

export function LimitsPanel({ limits, tz }: { limits: Limits[]; tz: string }) {
  if (!limits.length) return <Card className="py-6"><CardContent className="text-sm text-muted-foreground">No channels yet.</CardContent></Card>;
  return (
    <TooltipProvider delayDuration={150}>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {limits.map((c) => {
          const pct = c.cap ? Math.min(100, (c.sentToday / c.cap) * 100) : 0;
          const full = c.cap > 0 && c.sentToday >= c.cap;
          return (
            <Card key={c.channelId} className="gap-3 py-4" data-testid="limit-card">
              <CardContent className="space-y-3 px-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2"><PlatformIcon platform={c.platform as never} /><span className="truncate font-medium">{c.name}</span></span>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge status={c.enabled ? c.state : "disabled"} />
                    {c.tokenStatus && c.tokenStatus !== "ok" && <StatusBadge status={c.tokenStatus} />}
                    <Tooltip>
                      <TooltipTrigger asChild><Info className="size-4 cursor-help text-muted-foreground" /></TooltipTrigger>
                      <TooltipContent className="max-w-xs">{c.hint}</TooltipContent>
                    </Tooltip>
                  </div>
                </div>
                <div>
                  <div className="flex items-baseline justify-between">
                    <span className="text-2xl font-semibold tabular-nums">{c.sentToday}<span className="text-base font-normal text-muted-foreground"> / {c.cap}</span></span>
                    <span className={cn("text-sm", full ? "font-medium text-amber-600 dark:text-amber-400" : "text-muted-foreground")}>{full ? "Daily cap reached" : `${c.remaining} left today`}</span>
                  </div>
                  <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted"><div className={cn("h-full rounded-full", full ? "bg-amber-500" : "bg-primary")} style={{ width: `${pct}%` }} /></div>
                </div>
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  <dt className="text-muted-foreground">Planned today</dt><dd>{c.plannedToday} post{c.plannedToday === 1 ? "" : "s"}</dd>
                  <dt className="text-muted-foreground">Waiting in queue</dt><dd>{c.queued}</dd>
                  <dt className="text-muted-foreground">Next post goes out</dt><dd>{when(c.nextPostAt, tz)}</dd>
                  <dt className="text-muted-foreground">Next free slot</dt><dd>{when(c.nextFreeSlot, tz)}</dd>
                  <dt className="text-muted-foreground">Counter resets</dt><dd>{when(c.resetsAt, tz)}</dd>
                  {c.quota && (<><dt className="text-muted-foreground">Instagram's own limit</dt><dd data-testid="ig-quota">{c.quota.used} of {c.quota.total} used in 24 h</dd></>)}
                  <dt className="text-muted-foreground">Rules</dt><dd>{c.windows.length ? c.windows.join(", ") : "all day"} · gap {c.minGapMin} min</dd>
                </dl>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </TooltipProvider>
  );
}
