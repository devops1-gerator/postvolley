import { motion } from "framer-motion";
import { AnimatePresence } from "framer-motion";
import { ArrowUpRight, CalendarDays, PenSquare, RefreshCw, TriangleAlert, type LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { fmt } from "@/api";
import { cn } from "@/lib/utils";
import { EASE } from "@/lib/motion";
import type { AppState } from "@/types";

export function PausedBanner({ paused, canPause, onResume }: { paused: boolean; canPause: boolean; onResume: () => void }) {
  return (
    <AnimatePresence initial={false}>
      {paused && (
        <motion.div key="paused" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2, ease: EASE }} className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3" role="status" data-testid="paused-banner">
            <div className="flex items-center gap-2.5">
              <TriangleAlert className="size-4 shrink-0 text-warning" />
              <p className="text-sm font-medium text-foreground">Posting is paused — scheduled queue items are on hold.</p>
            </div>
            {canPause && (
              <motion.div whileTap={{ scale: 0.98 }}>
                <Button size="sm" className="bg-primary text-primary-foreground" onClick={onResume} data-testid="banner-resume-posting-btn">Resume posting</Button>
              </motion.div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

type ActionProps = { icon: LucideIcon; label: string; hint: string; onClick: () => void; spinning?: boolean; testId: string };

function QuickAction({ icon: Icon, label, hint, onClick, spinning, testId }: ActionProps) {
  return (
    <motion.button whileTap={{ scale: 0.98 }} onClick={onClick} data-testid={testId}
      className="group flex w-full items-center gap-3 rounded-lg border border-border bg-background px-3 py-2.5 text-left transition-colors duration-150 hover:border-primary/30 hover:bg-accent/40">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground transition-colors group-hover:bg-primary/10 group-hover:text-primary"><Icon className={cn("size-4", spinning && "animate-spin")} /></span>
      <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{label}</span><span className="block truncate text-xs text-muted-foreground">{hint}</span></span>
      <ArrowUpRight className="size-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
    </motion.button>
  );
}

type QuickProps = { state: AppState; syncing: boolean; onCompose: () => void; onCalendar: () => void; onSync: () => void };

export function QuickActionsCard({ state, syncing, onCompose, onCalendar, onSync }: QuickProps) {
  const last = state.lastSync;
  return (
    <Card className="gap-0 space-y-3 rounded-xl border-border bg-card p-5" data-testid="quick-actions-card">
      <div><h3 className="text-sm font-semibold">Quick actions</h3><p className="text-xs text-muted-foreground">Jump straight into the work.</p></div>
      <QuickAction icon={PenSquare} label="Compose & Preview" hint="Write and preview per platform" onClick={onCompose} testId="quick-compose-btn" />
      <QuickAction icon={CalendarDays} label="Open Calendar" hint="Drag posts to new slots" onClick={onCalendar} testId="quick-calendar-btn" />
      <QuickAction icon={RefreshCw} label="Sync RSS Sources" spinning={syncing} onClick={onSync} testId="quick-sync-btn"
        hint={last ? (last.ok ? `Last synced ${fmt(last.at)}` : `Last sync failed: ${last.error}`) : "Not synced yet"} />
    </Card>
  );
}
