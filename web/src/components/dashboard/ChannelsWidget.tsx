import { Plus } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Progress } from "@/components/ui/progress";
import { StatusBadge } from "@/components/StatusBadge";
import { PlatformIcon } from "@/components/PlatformIcon";
import { PLATFORM_ORDER } from "@/components/dashboard/KpiGrid";
import type { Channel } from "@/types";

type Props = { channels: Channel[]; canManage: boolean; onAdd: () => void; onToggle: (c: Channel, enabled: boolean) => void };

function EmptyChannels({ canManage, onAdd }: Pick<Props, "canManage" | "onAdd">) {
  return (
    <div className="space-y-4 rounded-lg border border-dashed border-border p-5 text-center" data-testid="channels-empty-state">
      <div className="flex justify-center -space-x-1.5">
        {PLATFORM_ORDER.slice(0, 5).map((p) => <PlatformIcon key={p} platform={p} className="size-7 rounded-lg text-[10px] ring-2 ring-card" />)}
      </div>
      <p className="text-xs text-muted-foreground">Connect Telegram, X, LinkedIn, or Instagram to start auto-posting</p>
      {canManage && <Button size="sm" className="w-full rounded-md" onClick={onAdd} data-testid="connect-first-channel-btn">Connect your first channel</Button>}
    </div>
  );
}

function ChannelRow({ c, canManage, onToggle }: { c: Channel; canManage: boolean; onToggle: Props["onToggle"] }) {
  const pct = c.status.cap ? (c.status.sentToday / c.status.cap) * 100 : 0;
  return (
    <li className="space-y-2.5 py-3 first:pt-0 last:pb-0" data-testid={`channel-widget-row-${c.id}`}>
      <div className="flex items-center gap-3">
        <PlatformIcon platform={c.platform} className="size-7 rounded-lg text-[10px]" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{c.name}</p>
          <p className="truncate text-xs text-muted-foreground">{c.platformLabel}{c.config.demo ? " · demo" : ""}</p>
        </div>
        <Switch checked={c.enabled} disabled={!canManage} onCheckedChange={(v) => onToggle(c, v)} aria-label={`Turn ${c.name} ${c.enabled ? "off" : "on"}`} data-testid={`channel-toggle-${c.id}`} />
      </div>
      <div className="flex items-center gap-3">
        <Progress value={pct} className="h-1" indicatorClassName={pct >= 100 ? "bg-warning" : undefined} />
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{c.status.sentToday}/{c.status.cap}</span>
        <StatusBadge status={c.enabled ? c.status.state : "disabled"} />
      </div>
    </li>
  );
}

export function ChannelsWidget({ channels, canManage, onAdd, onToggle }: Props) {
  return (
    <Card className="gap-0 space-y-4 rounded-xl border-border bg-card p-5" data-testid="channels-widget">
      <div className="flex items-center justify-between gap-2">
        <div><h3 className="text-sm font-semibold">Channels</h3><p className="text-xs text-muted-foreground">Round-robin with daily caps.</p></div>
        {canManage && <Button size="sm" variant="ghost" className="h-8 rounded-md px-3 text-primary hover:text-primary" onClick={onAdd} data-testid="channels-widget-add-btn"><Plus />Add channel</Button>}
      </div>
      {channels.length === 0 ? <EmptyChannels canManage={canManage} onAdd={onAdd} /> : (
        <ul className="divide-y divide-border">{channels.map((c) => <ChannelRow key={c.id} c={c} canManage={canManage} onToggle={onToggle} />)}</ul>
      )}
    </Card>
  );
}
