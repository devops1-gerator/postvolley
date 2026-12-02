import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { motion } from "framer-motion";
import { KpiGrid } from "@/components/dashboard/KpiGrid";
import { QueueTableCard } from "@/components/dashboard/QueueTableCard";
import { ChannelsWidget } from "@/components/dashboard/ChannelsWidget";
import { PausedBanner, QuickActionsCard } from "@/components/dashboard/QuickActions";
import { api } from "@/api";
import { rise, stagger } from "@/lib/motion";
import type { Channel, Job, JobAction, JobStatus, Limits } from "@/types";
import type { Ctx } from "@/App";

const DONE: Record<JobAction, string> = { "post-now": "Sent", approve: "Approved and queued", retry: "Queued for retry", skip: "Skipped", hold: "Held for review", cancel: "Cancelled" };

export default function Dashboard({ state, channels, refresh, go, togglePause, canPause }: Ctx) {
  const [status, setStatus] = useState<JobStatus>("queued");
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [limits, setLimits] = useState<Limits[]>([]);
  const [busy, setBusy] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);

  const load = useCallback(async () => {
    try { setJobs(await api<Job[]>(`/jobs?status=${status}&limit=200`)); } catch (e) { toast.error((e as Error).message); }
  }, [status]);
  useEffect(() => { load(); }, [load, state.counts]);
  useEffect(() => { api<{ channels: Limits[] }>("/limits").then((r) => setLimits(r.channels)).catch(() => {}); }, [state.counts, channels]);

  const act = async (j: Job, action: JobAction | "reschedule") => {
    if (action === "reschedule") return go("calendar");
    setBusy(j.id);
    try { await api(`/jobs/${j.id}/${action}`, { method: "POST" }); toast.success(DONE[action]); await Promise.all([load(), refresh()]); }
    catch (e) { toast.error((e as Error).message); }
    finally { setBusy(null); }
  };

  const toggleChannel = async (c: Channel, enabled: boolean) => {
    try { await api(`/channels/${c.id}`, { method: "PATCH", body: { enabled } }); toast.success(`${c.name} ${enabled ? "turned on" : "turned off"}`); await refresh(); }
    catch (e) { toast.error((e as Error).message); }
  };

  const sync = async () => {
    setSyncing(true);
    try { const r = await api<{ total?: number; error?: string }>("/ingest-now", { method: "POST" }); r.error ? toast.error("Sync failed: " + r.error) : toast.success(`Synced, ${r.total ?? 0} new posts queued`); await refresh(); }
    catch (e) { toast.error((e as Error).message); }
    finally { setSyncing(false); }
  };

  return (
    <div className="space-y-6" data-testid="dashboard">
      <PausedBanner paused={state.settings.paused} canPause={canPause} onResume={togglePause} />
      <KpiGrid state={state} channels={channels} limits={limits} onManageChannels={() => go("channels")} />
      <motion.div variants={stagger} initial="hidden" animate="show" className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <motion.div variants={rise} className="min-w-0 lg:col-span-8">
          <QueueTableCard status={status} onStatus={(s) => { setStatus(s); setJobs(null); }} counts={state.counts} jobs={jobs} busyId={busy} onAction={act} onCompose={() => go("compose")} />
        </motion.div>
        <motion.div variants={rise} className="min-w-0 space-y-6 lg:col-span-4">
          <ChannelsWidget channels={channels} canManage={canPause} onAdd={() => go("channels")} onToggle={toggleChannel} />
          <QuickActionsCard state={state} syncing={syncing} onCompose={() => go("compose")} onCalendar={() => go("calendar")} onSync={sync} />
        </motion.div>
      </motion.div>
    </div>
  );
}
