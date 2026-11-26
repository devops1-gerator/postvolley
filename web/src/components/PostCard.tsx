import { CheckCircle2, Clock, CornerDownRight, Pin } from "lucide-react";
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
        "cursor-pointer rounded-lg border border-l-4 bg-card p-2 text-xs shadow-xs outline-none transition hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring/50",
        sent ? "border-l-emerald-500" : "border-l-primary", active && "ring-2 ring-primary", dragging && "opacity-40", canDrag && "active:cursor-grabbing",
      )}
    >
      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <Clock className="size-3" />
        <span className="whitespace-nowrap font-semibold text-foreground">{timeIn(item.at, tz)}</span>
        <PlatformIcon platform={item.channelPlatform} className="ml-1 size-4 text-[9px]" /><span className="truncate">{item.channelName}</span>
        {sent && <CheckCircle2 className="ml-auto size-3.5 shrink-0 text-emerald-600" />}
      </div>
      <div className="mt-1.5 flex gap-2">
        {item.listing.imageUrl
          ? <img src={item.listing.imageUrl} alt="" draggable={false} className="size-9 shrink-0 rounded-md bg-muted object-cover" />
          : <div className="size-9 shrink-0 rounded-md bg-muted" />}
        <div className="line-clamp-2 font-medium leading-snug">{item.listing.title}</div>
      </div>
      {(item.pinned || item.movedFrom) && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {item.pinned && <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary"><Pin className="size-2.5" />Fixed</span>}
          {item.movedFrom && <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400"><CornerDownRight className="size-2.5" />Moved from {dayLabel(item.movedFrom, { month: "short", day: "numeric" })}</span>}
        </div>
      )}
    </div>
  );
}
