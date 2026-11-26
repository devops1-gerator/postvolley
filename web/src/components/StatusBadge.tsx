import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const TONE: Record<string, string> = {
  sent: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  ready: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  queued: "border-primary/30 bg-primary/10 text-primary",
  sending: "border-primary/30 bg-primary/10 text-primary",
  held: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  cooling: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  outside_window: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  cap_reached: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  retry: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  rate_limited: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  needs_reauth: "border-destructive/40 bg-destructive/10 text-destructive",
  expiring: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  ok: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  failed: "border-destructive/40 bg-destructive/10 text-destructive",
};

export function StatusBadge({ status }: { status: string }) {
  return <Badge variant="outline" className={cn("capitalize", TONE[status] || "text-muted-foreground")}>{status === "needs_reauth" ? "reconnect" : status.replace("_", " ")}</Badge>;
}
