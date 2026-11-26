import { useState } from "react";
import { Bookmark, Heart, MessageCircle, Send, ThumbsUp, Repeat2, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { BRAND, type Preview } from "@/types";

// Simple look-alikes of each feed so you can judge length, the "see more" cut and the picture shape.
// They are not pixel copies and use no logos.

function Text({ text, cutAt, expanded, className }: { text: string; cutAt: number | null; expanded: boolean; className?: string }) {
  const cut = !expanded && cutAt && text.length > cutAt;
  return (
    <p className={cn("whitespace-pre-wrap break-words", className)}>
      {cut ? text.slice(0, cutAt).trimEnd() : text}
      {cut && <span className="text-muted-foreground">… <b>see more</b></span>}
    </p>
  );
}

function Picture({ p, ratio, className }: { p: Preview; ratio?: number; className?: string }) {
  const [ok, setOk] = useState(true);
  if (!p.imageUrl || !ok) return null;
  return (
    <div className={cn("w-full overflow-hidden bg-white", className)} style={ratio ? { aspectRatio: String(ratio) } : undefined}>
      <img src={p.imageUrl} alt="" onError={() => setOk(false)} className="size-full object-contain" />
    </div>
  );
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function FacebookPreview({ p, expanded }: { p: Preview; expanded: boolean }) {
  return (
    <div className="w-full max-w-[420px] overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm" data-testid="preview-facebook">
      <div className="flex items-center gap-2 p-3"><div className="grid size-9 place-items-center rounded-full bg-primary text-sm font-bold text-primary-foreground">{BRAND.name[0]?.toUpperCase()}</div>
        <div className="leading-tight"><div className="text-sm font-semibold">{BRAND.name}</div><div className="text-xs text-muted-foreground">Just now · Public</div></div></div>
      <Text text={p.text} cutAt={p.seeMoreAt} expanded={expanded} className="px-3 pb-3 text-sm" />
      <Picture p={p} ratio={p.image ? clamp(p.image.ratio, 0.6, 2) : 1.2} />
      <div className="flex justify-around border-t py-2 text-xs text-muted-foreground"><span className="flex items-center gap-1"><ThumbsUp className="size-3.5" />Like</span><span className="flex items-center gap-1"><MessageCircle className="size-3.5" />Comment</span><span className="flex items-center gap-1"><Share2 className="size-3.5" />Share</span></div>
    </div>
  );
}

export function InstagramPreview({ p, expanded }: { p: Preview; expanded: boolean }) {
  // Instagram shows 4:5 to 1.91:1. Our pipeline pads anything outside that with white, so mirror it here.
  const ratio = p.image ? clamp(p.image.ratio, 0.8, 1.91) : 1;
  const cut = p.seeMoreAt ?? 125;
  const long = !expanded && p.text.length > cut;
  return (
    <div className="w-full max-w-[380px] overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm" data-testid="preview-instagram">
      <div className="flex items-center gap-2 p-3"><div className="grid size-8 place-items-center rounded-full bg-gradient-to-br from-[#833AB4] via-[#E1306C] to-[#F77737] text-xs font-bold text-white">{BRAND.name[0]?.toUpperCase()}</div><span className="text-sm font-semibold">{BRAND.name.toLowerCase().replace(/\s+/g, "")}</span></div>
      <Picture p={p} ratio={ratio} />
      <div className="flex items-center gap-3 px-3 pt-2.5"><Heart className="size-5" /><MessageCircle className="size-5" /><Send className="size-5" /><Bookmark className="ml-auto size-5" /></div>
      <p className="whitespace-pre-wrap break-words px-3 pb-3 pt-2 text-sm"><b>{BRAND.name.toLowerCase().replace(/\s+/g, "")} </b>{long ? p.text.slice(0, cut).trimEnd() : p.text}{long && <span className="text-muted-foreground">… more</span>}</p>
    </div>
  );
}

export function LinkedInPreview({ p, expanded }: { p: Preview; expanded: boolean }) {
  return (
    <div className="w-full max-w-[440px] overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm" data-testid="preview-linkedin">
      <div className="flex items-center gap-2 p-3"><div className="grid size-10 place-items-center rounded-sm bg-primary text-sm font-bold text-primary-foreground">{BRAND.name[0]?.toUpperCase()}</div>
        <div className="leading-tight"><div className="text-sm font-semibold">{BRAND.name}</div><div className="text-xs text-muted-foreground">Company · now · Public</div></div></div>
      <Text text={p.text} cutAt={p.seeMoreAt} expanded={expanded} className="px-3 pb-3 text-sm" />
      <Picture p={p} ratio={1200 / 630} />
      <div className="flex justify-around border-t py-2 text-xs text-muted-foreground"><span className="flex items-center gap-1"><ThumbsUp className="size-3.5" />Like</span><span className="flex items-center gap-1"><MessageCircle className="size-3.5" />Comment</span><span className="flex items-center gap-1"><Repeat2 className="size-3.5" />Repost</span><span className="flex items-center gap-1"><Send className="size-3.5" />Send</span></div>
    </div>
  );
}

// WhatsApp writes *bold* between asterisks.
function waNodes(text: string) {
  return text.split(/(\*[^*\n]+\*)/g).map((part, i) => (/^\*[^*\n]+\*$/.test(part) ? <strong key={i}>{part.slice(1, -1)}</strong> : <span key={i}>{part}</span>));
}

export function WhatsAppChannelPreview({ p }: { p: Preview }) {
  return (
    <div className="w-full max-w-[440px] overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm" data-testid="preview-whatsapp_channel">
      <div className="flex items-center gap-2 border-b bg-muted/40 p-3"><div className="grid size-9 place-items-center rounded-full bg-[#25D366] text-xs font-bold text-white">G</div>
        <div className="leading-tight"><div className="text-sm font-semibold">{BRAND.name}</div><div className="text-xs text-muted-foreground">Channel · followers can react, not reply</div></div></div>
      <div className="m-3 overflow-hidden rounded-lg bg-[#DCF8C6] text-[#111B21] shadow-sm dark:bg-[#005C4B] dark:text-white">
        <Picture p={p} />
        <div className="whitespace-pre-wrap px-3 py-2 text-sm">{waNodes(p.text)}</div>
        <div className="px-3 pb-1.5 text-right text-[10px] opacity-60">now</div>
      </div>
    </div>
  );
}

// VK wall post from a community: links are clickable, no bold, the picture sits under the text.
export function VKPreview({ p }: { p: Preview }) {
  return (
    <div className="w-full max-w-[440px] overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm" data-testid="preview-vk">
      <div className="flex items-center gap-2 p-3"><div className="grid size-10 place-items-center rounded-full bg-[#0077FF] text-sm font-bold text-white">G</div>
        <div className="leading-tight"><div className="text-sm font-semibold">{BRAND.name}</div><div className="text-xs text-muted-foreground">now</div></div></div>
      <Text text={p.text} cutAt={null} expanded className="px-3 pb-3 text-sm" />
      <Picture p={p} />
      <div className="flex gap-4 border-t px-3 py-2 text-xs text-muted-foreground"><span className="flex items-center gap-1"><Heart className="size-3.5" />Like</span><span className="flex items-center gap-1"><MessageCircle className="size-3.5" />Comment</span><span className="flex items-center gap-1"><Share2 className="size-3.5" />Share</span></div>
    </div>
  );
}

// X post: 280 "weighted" characters (a link counts 23). The counter turns red when the limit is passed.
export function XPreview({ p }: { p: Preview }) {
  const over = p.length > p.limit;
  return (
    <div className="w-full max-w-[440px] overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm" data-testid="preview-x">
      <div className="flex items-start gap-2 p-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-full bg-[#14171A] text-sm font-bold text-white">G</div>
        <div className="min-w-0 flex-1">
          <div className="text-sm leading-tight"><b>{BRAND.name}</b> <span className="text-muted-foreground">· now</span></div>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm">{p.text}</p>
          {p.imageUrl && <div className="mt-2 overflow-hidden rounded-2xl border"><Picture p={p} ratio={16 / 9} className="bg-muted" /></div>}
          <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
            <span className="flex items-center gap-3"><MessageCircle className="size-3.5" /><Repeat2 className="size-3.5" /><Heart className="size-3.5" /></span>
            <span className={cn(over && "font-semibold text-destructive")} data-testid="x-count">{p.length}/{p.limit}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ExpandToggle({ expanded, onChange, show }: { expanded: boolean; onChange: (v: boolean) => void; show: boolean }) {
  if (!show) return null;
  return <Button type="button" size="sm" variant="ghost" onClick={() => onChange(!expanded)}>{expanded ? "Collapse to the feed view" : "Show the full text"}</Button>;
}
