import { useMemo, useState } from "react";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

type Zone = { id: string; offset: string; minutes: number };

// "GMT+5:30" -> "UTC+05:30"
function offsetOf(tz: string, at: Date): Zone {
  const raw = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "shortOffset" })
    .formatToParts(at).find((p) => p.type === "timeZoneName")?.value || "GMT";
  const m = raw.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  if (!m) return { id: tz, offset: "UTC", minutes: 0 };
  const mins = (m[1] === "-" ? -1 : 1) * (parseInt(m[2], 10) * 60 + parseInt(m[3] || "0", 10));
  const abs = Math.abs(mins);
  return { id: tz, minutes: mins, offset: `UTC${mins < 0 ? "-" : "+"}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}` };
}

// Browsers list some zones under their legacy IANA names (Chrome has Asia/Calcutta, not Asia/Kolkata).
// Show the modern name people actually search for and hide the legacy duplicate.
const MODERN_NAMES: Record<string, string> = {
  "Asia/Calcutta": "Asia/Kolkata", "Asia/Katmandu": "Asia/Kathmandu", "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Asia/Rangoon": "Asia/Yangon", "Europe/Kiev": "Europe/Kyiv", "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "Atlantic/Faeroe": "Atlantic/Faroe", "Pacific/Enderbury": "Pacific/Kanton",
};
const valid = (tz: string) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } };

function allZones(): Zone[] {
  const now = new Date();
  const ids = (Intl as any).supportedValuesOf?.("timeZone") as string[] | undefined;
  const list = new Set<string>(ids?.length ? ids : ["Asia/Kolkata"]);
  list.add("UTC");
  for (const [legacy, modern] of Object.entries(MODERN_NAMES)) {
    if (list.has(legacy) && valid(modern)) { list.delete(legacy); list.add(modern); }
  }
  return [...list].sort().map((id) => offsetOf(id, now));
}

export function TimezoneSelect({ value, onChange }: { value: string; onChange: (tz: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const zones = useMemo(allZones, []);
  const current = zones.find((z) => z.id === value) || (value ? offsetOf(value, new Date()) : null);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/ /g, "_");
    return s ? zones.filter((z) => z.id.toLowerCase().includes(s) || z.offset.toLowerCase().includes(s)) : zones;
  }, [q, zones]);

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between font-normal">
          <span className="truncate">{current ? <>{current.id} <span className="text-muted-foreground">({current.offset})</span></> : "Select timezone"}</span>
          <ChevronsUpDown className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] min-w-72 p-0" align="start">
        <div className="relative border-b">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search city, region or UTC+05:30…"
            className="h-10 rounded-none border-0 pl-9 shadow-none focus-visible:ring-0" />
        </div>
        <div className="max-h-64 overflow-y-auto p-1" role="listbox">
          {shown.length === 0 && <div className="p-4 text-center text-sm text-muted-foreground">No timezone found.</div>}
          {shown.map((z) => (
            <button key={z.id} type="button" role="option" aria-selected={z.id === value}
              onClick={() => { onChange(z.id); setOpen(false); setQ(""); }}
              className={cn("flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground", z.id === value && "bg-accent")}>
              <Check className={cn("size-4 shrink-0", z.id === value ? "opacity-100" : "opacity-0")} />
              <span className="flex-1 truncate">{z.id.replace(/_/g, " ")}</span>
              <span className="text-xs text-muted-foreground">{z.offset}</span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
