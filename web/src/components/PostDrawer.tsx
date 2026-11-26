import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ExternalLink, Pin, Send, SkipForward, Undo2, Zap } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { StatusBadge } from "@/components/StatusBadge";
import { TelegramPreview } from "@/components/TelegramPreview";
import { api } from "@/api";
import { dayLabel, timeIn, zonedToIso } from "@/lib/dates";
import { TYPES, type CalItem, type Preview } from "@/types";

export function PostDrawer({ item, tz, onClose, onChanged }: { item: CalItem | null; tz: string; onClose: () => void; onChanged: () => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [day, setDay] = useState("");
  const [time, setTime] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    setPreview(null); setErr("");
    if (!item) return;
    setDay(item.day); setTime(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(item.at)));
    api<Preview>("/preview", { body: { listingId: item.listingId } }).then(setPreview).catch(() => {});
  }, [item?.id, item?.at]); // eslint-disable-line

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true); setErr("");
    try { await fn(); toast.success(ok); onChanged(); }
    catch (e) { setErr((e as Error).message); toast.error((e as Error).message); }
    finally { setBusy(false); }
  };
  const queued = item?.status === "queued";

  return (
    <Sheet open={!!item} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        {item && (
          <>
            <SheetHeader>
              <SheetTitle className="pr-6 leading-snug">{item.listing.title}</SheetTitle>
              <SheetDescription>{TYPES[item.listing.postType]} · {item.listing.businessName}</SheetDescription>
            </SheetHeader>
            <div className="space-y-5 px-4 pb-6">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <StatusBadge status={item.status} />
                <span className="text-muted-foreground">{item.channelName}</span>
                <span>· {item.status === "sent" ? "Sent" : "Planned"} {dayLabel(item.day, { weekday: "short", month: "short", day: "numeric" })}, {timeIn(item.at, tz)}</span>
              </div>
              {item.pinned && <p className="flex items-center gap-1.5 text-xs text-primary"><Pin className="size-3" />Time fixed by hand. The scheduler won't move it.</p>}
              {item.movedFrom && <p className="text-xs text-amber-700 dark:text-amber-400">It was queued for {dayLabel(item.movedFrom, { month: "short", day: "numeric" })} but didn't go out then (daily cap, posting hours, or posting was paused), so it moved forward.</p>}

              <TelegramPreview data={preview} />

              {queued && (
                <>
                  <Separator />
                  <div className="grid gap-2">
                    <Label>Move to ({tz})</Label>
                    <div className="grid grid-cols-2 gap-2">
                      <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
                      <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
                    </div>
                    <Button variant="outline" disabled={busy || !day || !time}
                      onClick={() => run(() => api(`/jobs/${item.id}/time`, { method: "PATCH", body: { plannedAt: zonedToIso(day, time, tz) } }), "Moved and fixed at that time")}>
                      <Pin />Move here
                    </Button>
                    {err && <p className="text-sm text-destructive" role="alert">{err}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button disabled={busy} onClick={() => run(() => api(`/jobs/${item.id}/post-now`, { method: "POST" }), "Posting now")}><Zap />Post now</Button>
                    <Button variant="outline" disabled={busy} onClick={() => run(() => api(`/jobs/${item.id}/skip`, { method: "POST" }), "Skipped")}><SkipForward />Skip</Button>
                    {item.pinned && <Button variant="ghost" disabled={busy} onClick={() => run(() => api(`/jobs/${item.id}/time`, { method: "PATCH", body: { unpin: true } }), "Scheduler will choose the time")}><Undo2 />Let scheduler choose</Button>}
                  </div>
                </>
              )}

              <Separator />
              <div className="flex flex-wrap gap-2">
                <Button variant="ghost" size="sm" asChild><a href={item.listing.url} target="_blank" rel="noreferrer">View listing <ExternalLink /></a></Button>
                {item.postUrl && <Button variant="ghost" size="sm" asChild><a href={item.postUrl} target="_blank" rel="noreferrer"><Send />View in channel <ExternalLink /></a></Button>}
              </div>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
