import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, List, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PostCard } from "@/components/PostCard";
import { PostDrawer } from "@/components/PostDrawer";
import { api } from "@/api";
import { addDays, addMonths, dayInTz, dayLabel, timeIn, weekStart } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { TYPES, type CalendarData, type CalItem, type Source } from "@/types";
import type { Ctx } from "@/App";

type View = "day" | "week" | "month";

export default function CalendarPage({ state, channels, refresh, onList }: Ctx & { onList: () => void }) {
  const tz = state.settings.timezone;
  const today = dayInTz(new Date(), tz);
  const [view, setView] = useState<View>("week");
  const [anchor, setAnchor] = useState(today);
  const [channelId, setChannelId] = useState("all");
  const [status, setStatus] = useState("all");
  const [type, setType] = useState("all");
  const [sources, setSources] = useState<Source[]>([]);
  const [data, setData] = useState<CalendarData | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [dragId, setDragId] = useState<number | null>(null);
  const [overDay, setOverDay] = useState<string | null>(null);
  const seq = useRef(0);

  const range = useMemo(() => {
    if (view === "day") return { from: anchor, days: 1 };
    if (view === "week") return { from: weekStart(anchor), days: 7 };
    return { from: weekStart(anchor.slice(0, 8) + "01"), days: 42 };
  }, [view, anchor]);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const d = await api<CalendarData>(`/calendar?from=${range.from}&days=${range.days}${channelId !== "all" ? `&channelId=${channelId}` : ""}`);
      if (mine === seq.current) setData(d);
    } catch (e) { toast.error((e as Error).message); }
  }, [range, channelId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { api<Source[]>("/sources").then(setSources).catch(() => {}); }, []);
  useEffect(() => { const t = setInterval(() => !document.hidden && load(), 20000); return () => clearInterval(t); }, [load]);

  const items = useMemo(() => (data?.items ?? []).filter((i) => (status === "all" || i.status === status) && (type === "all" || (type.startsWith("src:") ? i.listing.sourceId === Number(type.slice(4)) : String(i.listing.postType) === type))), [data, status, type]);
  const byDay = useMemo(() => { const m: Record<string, CalItem[]> = {}; items.forEach((i) => (m[i.day] ||= []).push(i)); return m; }, [items]);
  const usage = useMemo(() => Object.fromEntries((data?.days ?? []).map((d) => [d.date, d.channels])), [data]);
  const open = items.find((i) => i.id === openId) ?? data?.items.find((i) => i.id === openId) ?? null;

  const step = (dir: number) => setAnchor(view === "month" ? addMonths(anchor, dir) : addDays(anchor, dir * (view === "week" ? 7 : 1)));
  const title = view === "day" ? dayLabel(anchor, { weekday: "long", month: "long", day: "numeric", year: "numeric" })
    : view === "month" ? dayLabel(anchor, { month: "long", year: "numeric" })
    : `${dayLabel(range.from, { month: "short", day: "numeric" })} – ${dayLabel(addDays(range.from, 6), { month: "short", day: "numeric", year: "numeric" })}`;

  // ---- drag and drop: onto a card = take that card's time; onto an empty part of a day = first free slot that day
  const move = async (id: number, body: object) => {
    setDragId(null); setOverDay(null);
    try { await api(`/jobs/${id}/time`, { method: "PATCH", body }); toast.success("Moved. That time is now fixed."); await Promise.all([load(), refresh()]); }
    catch (e) { toast.error((e as Error).message); }
  };
  const dropOnDay = (day: string) => { if (dragId && day >= today) move(dragId, { day }); };
  const dropOnCard = (target: CalItem) => { if (dragId && dragId !== target.id) move(dragId, { plannedAt: target.at }); };
  const dayProps = (day: string) => ({
    onDragOver: (e: React.DragEvent) => { if (dragId && day >= today) { e.preventDefault(); setOverDay(day); } },
    onDragLeave: () => setOverDay((d) => (d === day ? null : d)),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); dropOnDay(day); },
  });

  const DayHeader = ({ day, compact }: { day: string; compact?: boolean }) => {
    const u = usage[day] ?? [];
    const used = u.reduce((n, c) => n + c.sent + c.planned, 0), cap = u.reduce((n, c) => n + c.cap, 0);
    const pct = cap ? Math.min(100, (used / cap) * 100) : 0;
    const isToday = day === today;
    return (
      <div className={cn("space-y-1.5", compact ? "" : "border-b p-2.5")}>
        <div className="flex items-center justify-between">
          <div className="flex items-baseline gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">{dayLabel(day, { weekday: "short" })}</span>
            <span className={cn("grid size-6 place-items-center rounded-full text-sm font-semibold", isToday && "bg-primary text-primary-foreground")}>{dayLabel(day, { day: "numeric" })}</span>
          </div>
          {cap > 0 && <span className={cn("text-xs tabular-nums", used >= cap ? "font-semibold text-amber-600 dark:text-amber-400" : "text-muted-foreground")} title={u.map((c) => `${c.name}: ${c.sent} sent, ${c.planned} planned of ${c.cap}`).join("\n")}>{used}/{cap}{used >= cap ? " full" : ""}</span>}
        </div>
        {cap > 0 && <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className={cn("h-full rounded-full", used >= cap ? "bg-amber-500" : "bg-primary")} style={{ width: `${pct}%` }} /></div>}
      </div>
    );
  };

  const Cards = ({ day }: { day: string }) => (
    <div className="space-y-2 p-2">
      {(byDay[day] ?? []).map((i) => (
        <PostCard key={i.id} item={i} tz={tz} active={i.id === openId} dragging={i.id === dragId}
          onOpen={() => setOpenId(i.id)} onDragStart={() => setDragId(i.id)} onDragEnd={() => { setDragId(null); setOverDay(null); }}
          onDropOnCard={dragId ? () => dropOnCard(i) : undefined} />
      ))}
      {!(byDay[day] ?? []).length && <p className="py-6 text-center text-xs text-muted-foreground">{dragId && day >= today ? "Drop here" : "No posts"}</p>}
    </div>
  );

  const dayCols = view === "day" ? [anchor] : Array.from({ length: 7 }, (_, i) => addDays(range.from, i));

  return (
    <div className="space-y-4">
      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button size="icon-sm" variant="outline" aria-label="Previous" onClick={() => step(-1)}><ChevronLeft /></Button>
          <Button size="sm" variant="outline" onClick={() => setAnchor(today)}>Today</Button>
          <Button size="icon-sm" variant="outline" aria-label="Next" onClick={() => step(1)}><ChevronRight /></Button>
        </div>
        <h2 className="mr-2 text-base font-semibold" data-testid="range-title">{title}</h2>
        <Tabs value={view} onValueChange={(v) => setView(v as View)}>
          <TabsList><TabsTrigger value="day">Day</TabsTrigger><TabsTrigger value="week">Week</TabsTrigger><TabsTrigger value="month">Month</TabsTrigger></TabsList>
        </Tabs>
        <div className="flex-1" />
        <Button size="sm" variant="outline" onClick={onList}><List />List</Button>
        <Select value={channelId} onValueChange={setChannelId}>
          <SelectTrigger size="sm" className="w-40" aria-label="Channel"><SelectValue placeholder="Channel" /></SelectTrigger>
          <SelectContent><SelectItem value="all">All channels</SelectItem>{channels.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger size="sm" className="w-32" aria-label="Status"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All status</SelectItem><SelectItem value="queued">Planned</SelectItem><SelectItem value="sent">Sent</SelectItem></SelectContent>
        </Select>
        <Select value={type} onValueChange={setType}>
          <SelectTrigger size="sm" className="w-44" aria-label="Listing type"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All types</SelectItem>
            {Object.entries(TYPES).filter(([id]) => id !== "6").map(([id, n]) => <SelectItem key={id} value={id}>{n}</SelectItem>)}
            {/* Articles come from RSS sources: filter by the source's own name instead of "Article" */}
            {sources.map((s) => <SelectItem key={s.id} value={`src:${s.id}`}>{s.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <p className="text-xs text-muted-foreground">Times are in {tz}. Drag a planned post onto another day to take its first free slot, or onto another post to take that time. A moved post stays fixed until you let the scheduler choose again.</p>

      {data && (data.unplanned.held > 0 || data.unplanned.noSlot > 0) && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
          <TriangleAlert className="size-4 shrink-0" />
          {data.unplanned.held > 0 && <span>{data.unplanned.held} held post{data.unplanned.held > 1 ? "s" : ""} waiting for your approval (Dashboard → Held).</span>}
          {data.unplanned.noSlot > 0 && <span>{data.unplanned.noSlot} post{data.unplanned.noSlot > 1 ? "s have" : " has"} no free slot in the next 30 days.</span>}
        </div>
      )}

      {/* day + week */}
      {view !== "month" && (
        <div className="overflow-x-auto pb-2">
          <div className={cn("grid gap-2", view === "week" ? "min-w-[1020px] grid-cols-7" : "max-w-xl grid-cols-1")}>
            {dayCols.map((day) => (
              <Card key={day} data-testid="day-col" data-day={day} {...dayProps(day)}
                className={cn("min-h-64 gap-0 py-0 transition", day === today && "ring-1 ring-primary/40", overDay === day && "bg-primary/5 ring-2 ring-primary")}>
                <DayHeader day={day} />
                <Cards day={day} />
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* month */}
      {view === "month" && (
        <div className="overflow-x-auto pb-2">
          <div className="grid min-w-[900px] grid-cols-7 gap-1.5">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="px-1 text-xs font-medium text-muted-foreground">{d}</div>)}
            {Array.from({ length: 42 }, (_, i) => addDays(range.from, i)).map((day) => {
              const list = byDay[day] ?? [];
              const inMonth = day.slice(0, 7) === anchor.slice(0, 7);
              return (
                <Card key={day} data-testid="month-cell" data-day={day} {...dayProps(day)} onClick={() => { setAnchor(day); setView("day"); }}
                  className={cn("min-h-28 cursor-pointer gap-0 p-2 py-2 transition hover:border-primary/50", !inMonth && "opacity-50", day === today && "ring-1 ring-primary/40", overDay === day && "ring-2 ring-primary")}>
                  <DayHeader day={day} compact />
                  <div className="mt-1.5 space-y-1">
                    {list.slice(0, 3).map((i) => (
                      <div key={i.id} className={cn("truncate rounded border-l-2 bg-muted/60 px-1.5 py-0.5 text-[10px]", i.status === "sent" ? "border-l-emerald-500" : "border-l-primary")}>
                        <span className="font-semibold">{timeIn(i.at, tz)}</span> {i.listing.title}
                      </div>
                    ))}
                    {list.length > 3 && <div className="text-[10px] text-muted-foreground">+{list.length - 3} more</div>}
                  </div>
                </Card>
              );
            })}
          </div>
        </div>
      )}

      <PostDrawer item={open} tz={tz} onClose={() => setOpenId(null)} onChanged={() => { setOpenId(null); load(); refresh(); }} />
    </div>
  );
}
