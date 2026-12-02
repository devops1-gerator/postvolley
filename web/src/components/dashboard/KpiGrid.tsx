import { motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, ListOrdered, Radio, SendHorizontal, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { PlatformIcon } from "@/components/PlatformIcon";
import { fmt } from "@/api";
import { cn } from "@/lib/utils";
import { rise, stagger } from "@/lib/motion";
import type { AppState, Channel, Limits, Platform } from "@/types";

export const PLATFORM_ORDER: Platform[] = ["telegram", "facebook", "instagram", "linkedin", "x", "whatsapp_channel", "vk"];

type KpiProps = { state: AppState; channels: Channel[]; limits: Limits[]; onManageChannels: () => void };

type MetricProps = { icon: LucideIcon; label: string; value: number | string; tone?: "default" | "danger" | "ok"; children?: ReactNode; testId: string };

function Metric({ icon: Icon, label, value, tone = "default", children, testId }: MetricProps) {
  return (
    <motion.div variants={rise}>
      <Card className="h-full gap-0 rounded-xl border-border bg-card p-5 transition-colors duration-200 hover:border-foreground/15" data-testid={testId}>
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">{label}</p>
            <p className={cn("text-2xl font-semibold tabular-nums tracking-tight", tone === "danger" && "text-destructive")} data-testid={`${testId}-value`}>{value}</p>
          </div>
          <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", tone === "danger" ? "bg-destructive/10 text-destructive" : tone === "ok" ? "bg-success/10 text-success" : "bg-primary/10 text-primary")}>
            <Icon className="size-4" />
          </span>
        </div>
        <div className="mt-4 text-xs text-muted-foreground">{children}</div>
      </Card>
    </motion.div>
  );
}

export function KpiGrid({ state, channels, limits, onManageChannels }: KpiProps) {
  const queued = state.counts.queued || 0;
  const next = limits.map((l) => l.nextPostAt).filter((x): x is string => !!x).sort()[0];
  const sent = channels.reduce((n, c) => n + c.status.sentToday, 0);
  const cap = channels.filter((c) => c.enabled).reduce((n, c) => n + c.status.cap, 0);
  const active = channels.filter((c) => c.enabled);
  const attention = (state.counts.failed || 0) + (state.counts.held || 0);
  const connected = new Set(active.map((c) => c.platform));

  return (
    <motion.div variants={stagger} initial="hidden" animate="show" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" data-testid="kpi-grid">
      <Metric icon={ListOrdered} label="Queued posts" value={queued} testId="kpi-queued">
        {queued ? (next ? <>Next slot: <span className="font-medium text-foreground">{fmt(next)}</span></> : "Waiting for a free slot") : "Queue empty"}
      </Metric>
      <Metric icon={SendHorizontal} label="Sent today" value={sent} testId="kpi-sent">
        <div className="space-y-2">
          <Progress value={cap ? (sent / cap) * 100 : 0} indicatorClassName={cap && sent >= cap ? "bg-warning" : undefined} />
          <p><span className="tabular-nums text-foreground">{sent} / {cap}</span> daily cap</p>
        </div>
      </Metric>
      <Metric icon={Radio} label="Connected channels" value={active.length} testId="kpi-channels">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5" aria-label="Platform status">
            {PLATFORM_ORDER.map((p) => (
              <span key={p} title={p} className={cn("transition-opacity", connected.has(p) ? "opacity-100" : "opacity-25 grayscale")}><PlatformIcon platform={p} className="size-4 rounded text-[8px]" /></span>
            ))}
          </div>
          <button onClick={onManageChannels} className="font-medium text-primary underline-offset-4 hover:underline" data-testid="kpi-manage-channels-link">Manage</button>
        </div>
      </Metric>
      <Metric icon={attention ? AlertTriangle : CheckCircle2} label="Failed / held" value={attention} tone={attention ? "danger" : "ok"} testId="kpi-attention">
        {attention ? <span className="text-destructive">{state.counts.failed || 0} failed · {state.counts.held || 0} held for review</span> : "All systems healthy"}
      </Metric>
    </motion.div>
  );
}
