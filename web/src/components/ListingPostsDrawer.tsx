import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, ExternalLink, Send } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { StatusBadge } from "@/components/StatusBadge";
import { api, fmt } from "@/api";
import { TYPES, type ListingPosts } from "@/types";

/** "Where is this listing?": its status on every channel, tracked link and clicks, and every try so far. */
export function ListingPostsDrawer({ listingId, onClose }: { listingId: number | null; onClose: () => void }) {
  const [data, setData] = useState<ListingPosts | null>(null);
  const [base, setBase] = useState("");
  useEffect(() => {
    setData(null);
    if (!listingId) return;
    api<ListingPosts>(`/listings/${listingId}/posts`).then(setData).catch((e) => toast.error(e.message));
    api<{ base: string }>("/links/base").then((b) => setBase(b.base)).catch(() => {});
  }, [listingId]);
  const copy = (code: string) => navigator.clipboard.writeText(`${base}/r/${code}`).then(() => toast.success("Tracked link copied"));

  return (
    <Sheet open={!!listingId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle className="pr-6 leading-snug">{data?.listing.title ?? "Loading…"}</SheetTitle>
          {data && <SheetDescription>{TYPES[data.listing.postType]} · listing status {data.listing.status === 1 ? "published" : `#${data.listing.status}`}</SheetDescription>}
        </SheetHeader>
        {data && (
          <div className="space-y-5 px-4 pb-6">
            <div className="space-y-2" data-testid="listing-posts">
              <h3 className="text-sm font-semibold">Status on each channel</h3>
              {data.posts.length === 0 && <p className="text-sm text-muted-foreground">Not queued on any channel.</p>}
              {data.posts.map((p) => (
                <div key={p.jobId} className="rounded-lg border p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{p.channelName}</span><StatusBadge status={p.status} />
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {p.sentAt ? `Sent ${fmt(p.sentAt)}` : p.plannedAt ? `Planned ${fmt(p.plannedAt)}${p.pinned ? " (fixed)" : ""}` : p.reason ?? ""}
                    {p.attempts ? ` · ${p.attempts} attempt${p.attempts > 1 ? "s" : ""}` : ""}
                  </div>
                  {p.lastError && p.status !== "sent" && <div className="mt-1 text-xs text-destructive">{p.lastError}</div>}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {p.postUrl && <Button size="sm" variant="outline" asChild><a href={p.postUrl} target="_blank" rel="noreferrer"><Send />View in channel <ExternalLink /></a></Button>}
                    {p.code && <Button size="sm" variant="ghost" onClick={() => copy(p.code!)}><Copy />Copy tracked link</Button>}
                    {p.status === "sent" && <span className="text-xs text-muted-foreground">{p.clicks} click{p.clicks === 1 ? "" : "s"}</span>}
                  </div>
                </div>
              ))}
            </div>
            <Separator />
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Every try</h3>
              {data.history.length === 0 && <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>}
              <ol className="space-y-2">
                {data.history.map((a) => (
                  <li key={a.id} className="flex gap-2 text-xs">
                    <span className="w-28 shrink-0 text-muted-foreground">{fmt(a.at)}</span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5"><StatusBadge status={a.outcome} /><span>{a.channelName}</span>{a.attemptNo > 0 && <span className="text-muted-foreground">try {a.attemptNo}</span>}</div>
                      {a.message && <div className="mt-0.5 break-words text-muted-foreground">{a.errorCode ? `${a.errorCode}: ` : ""}{a.message}</div>}
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
