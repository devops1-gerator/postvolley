import { AlertTriangle, CheckCircle2, Clock, CornerDownRight, Pin, Repeat2, LockKeyhole } from "lucide-react";
import { PlatformIcon } from "@/components/PlatformIcon";
import { cn } from "@/lib/utils";
import { dayLabel, timeIn } from "@/lib/dates";
import type { CalItem } from "@/types";

export function PostCard({ item, tz, active, dragging, onOpen, onDragStart, onDragEnd, onDropOnCard }: {
  item: CalItem; tz: string; active?: boolean; dragging?: boolean;
  onOpen: () => void; onDragStart?: () => void; onDragEnd?: () => void; onDropOnCard?: () => void;
}) {
  const sent = item.status === "sent";
  const canDrag = item.status === "queued";
  const failed = item.status === "failed";
  const held = item.status === "held";
  return (
    <div
      role="button" tabIndex={0} draggable={canDrag}
      onClick={onOpen} onKeyDown={(e) => e.key === "Enter" && onOpen()}
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", String(item.id)); e.dataTransfer.effectAllowed = "move"; onDragStart?.(); }}
      onDragEnd={onDragEnd}
      onDragOver={(e) => { if (canDrag && onDropOnCard) { e.preventDefault(); e.stopPropagation(); } }}
      onDrop={(e) => { if (canDrag && onDropOnCard) { e.preventDefault(); e.stopPropagation(); onDropOnCard(); } }}
      data-testid="post-card" data-job={item.id} data-status={item.status}
      className={cn(
        "cursor-grab rounded-lg border border-border bg-card p-2 text-xs shadow-2xs outline-none transition-colors hover:border-primary/40 focus-visible:ring-[3px] focus-visible:ring-ring/50",
        failed && "border-destructive/30 bg-destructive/10 text-destructive", active && "ring-2 ring-primary", dragging && "opacity-40", canDrag && "active:cursor-grabbing",
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        {failed ? <AlertTriangle className="size-3 shrink-0 text-destructive" /> : held ? <LockKeyhole className="size-3 shrink-0 text-muted-foreground" /> : item.pinned || item.movedFrom ? <Repeat2 className="size-3 shrink-0 text-foreground" /> : sent ? <CheckCircle2 className="size-3 shrink-0 text-success" /> : <Clock className="size-3 shrink-0 text-muted-foreground" />}
        <span className={cn("min-w-0 truncate whitespace-nowrap text-xs font-medium text-foreground", (failed || held) && "text-muted-foreground")}>{timeIn(item.at, tz)}</span>
        <div className="ml-auto flex shrink-0 items-center gap-1"><PlatformIcon platform={item.channelPlatform} className="size-3.5 text-[8px]" /></div>
      </div>
      <div className={cn("mt-1 truncate text-xs text-muted-foreground", failed && "text-destructive")}>{item.listing.title}</div>
      <div className="sr-only">{item.channelName}</div>
      {item.pinned || item.movedFrom ? (
        <div className="sr-only">
          {item.pinned && <span><Pin />Fixed</span>}
          {item.movedFrom && <span><CornerDownRight />Moved from {dayLabel(item.movedFrom, { month: "short", day: "numeric" })}</span>}
        </div>
      ) : null}
    </div>
  );
}
