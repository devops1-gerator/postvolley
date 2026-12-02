import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const TONE: Record<string, string> = {
  sent: "border-success/30 bg-success/10 text-success",
  ready: "border-success/30 bg-success/10 text-success",
  queued: "border-primary/30 bg-primary/10 text-primary",
  sending: "border-primary/30 bg-primary/10 text-primary",
  held: "border-warning/30 bg-warning/10 text-warning",
  cooling: "border-warning/30 bg-warning/10 text-warning",
  outside_window: "border-warning/30 bg-warning/10 text-warning",
  cap_reached: "border-warning/30 bg-warning/10 text-warning",
  retry: "border-warning/30 bg-warning/10 text-warning",
  rate_limited: "border-warning/30 bg-warning/10 text-warning",
  needs_reauth: "border-destructive/40 bg-destructive/10 text-destructive",
  expiring: "border-warning/30 bg-warning/10 text-warning",
  ok: "border-success/30 bg-success/10 text-success",
  failed: "border-destructive/40 bg-destructive/10 text-destructive",
};

export function StatusBadge({ status }: { status: string }) {
  return <Badge variant="outline" className={cn("capitalize", TONE[status] || "text-muted-foreground")}>{status === "needs_reauth" ? "reconnect" : status.replace("_", " ")}</Badge>;
}
