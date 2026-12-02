import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { toast } from "sonner";
import { Send, TriangleAlert, OctagonX, Check, Info, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TelegramPreview } from "@/components/TelegramPreview";
import { ExpandToggle, FacebookPreview, InstagramPreview, LinkedInPreview, VKPreview, WhatsAppChannelPreview, XPreview } from "@/components/PlatformPreviews";
import { PlatformIcon } from "@/components/PlatformIcon";
import { api } from "@/api";
import { cn } from "@/lib/utils";
import { TYPES, type Listing, type Platform, type Preview, type Template } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { Ctx } from "@/App";

const PLATFORMS: { id: Platform; label: string }[] = [{ id: "telegram", label: "Telegram" }, { id: "facebook", label: "Facebook" }, { id: "instagram", label: "Instagram" }, { id: "linkedin", label: "LinkedIn" }, { id: "whatsapp_channel", label: "WhatsApp Channel" }, { id: "vk", label: "VK" }, { id: "x", label: "X" }];
const VARIABLES = ["title", "category", "oem", "condition", "price", "location", "business", "summary", "hashtags", "link", "type"];

export default function Compose({ state, channels, refresh, go }: Ctx) {
  const [q, setQ] = useState("");
  const [listings, setListings] = useState<Listing[]>([]);
  const [sel, setSel] = useState<Listing | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [templates, setTemplates] = useState<Record<number, Template>>({});
  const [body, setBody] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [to, setTo] = useState<Set<number>>(new Set());
  const [at, setAt] = useState("");
  const [platform, setPlatform] = useState<Platform>("telegram");
  const [expanded, setExpanded] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  const activeLabel = PLATFORMS.find((x) => x.id === platform)?.label;

  const loadTemplates = useCallback(async () => {
    const t = await api<Template[]>(`/templates?platform=${platform}`);
    setTemplates(Object.fromEntries(t.map((x) => [x.postType, x])));
    return t;
  }, [platform]);
  // each platform has its own templates: load them, and put the right one in the editor
  useEffect(() => { loadTemplates().then((t) => { if (sel) setBody(t.find((x) => x.postType === sel.postType)?.body ?? ""); }); }, [loadTemplates]); // eslint-disable-line

  useEffect(() => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      try { setListings(await api<Listing[]>(`/listings?published=1&q=${encodeURIComponent(q)}`)); } catch (e) { toast.error((e as Error).message); }
    }, 200);
  }, [q]);

  const pick = (l: Listing) => { setSel(l); setBody(templates[l.postType]?.body ?? ""); setPickerOpen(false); };
  useEffect(() => { if (sel && templates[sel.postType] && !body) setBody(templates[sel.postType].body); }, [templates]); // eslint-disable-line

  // live preview, debounced
  useEffect(() => {
    if (!sel) return;
    const t = setTimeout(async () => {
      try { setPreview(await api<Preview>("/preview", { body: { listingId: sel.id, template: body, platform } })); } catch (e) { toast.error((e as Error).message); }
    }, 200);
    return () => clearTimeout(t);
  }, [sel, body, platform]);

  const saveTpl = async () => { if (!sel) return; await api(`/templates/${sel.postType}`, { method: "PUT", body: { body, platform } }); await loadTemplates(); toast.success("Template saved"); };
  const resetTpl = async () => {
    if (!sel) return;
    await api(`/templates/${sel.postType}`, { method: "PUT", body: { reset: true, platform } });
    const t = await loadTemplates(); setBody(t.find((x) => x.postType === sel.postType)?.body ?? ""); toast.success("Reset to default");
  };
  const send = async () => {
    if (!sel) return toast.error("Pick a listing first");
    if (!to.size) return toast.error("Pick at least one channel");
    try {
      await api(`/listings/${sel.id}/schedule`, { body: { channelIds: [...to], scheduledAt: at ? new Date(at).toISOString() : null } });
      state.settings.paused ? toast.warning("Queued, but posting is PAUSED. Resume to send.") : toast.success(at ? "Scheduled" : "Queued");
      await refresh(); go("dashboard");
    } catch (e) { toast.error((e as Error).message); }
  };

  const insertVariable = (variable: string) => {
    const editor = editorRef.current;
    if (!editor) { setBody((current) => current + variable); return; }
    const start = editor.selectionStart, end = editor.selectionEnd;
    setBody(body.slice(0, start) + variable + body.slice(end));
    requestAnimationFrame(() => { editor.focus(); editor.setSelectionRange(start + variable.length, start + variable.length); });
  };

  const tpl = sel ? templates[sel.postType] : null;
  const issues = preview ? [...preview.blockers.map((b) => ({ block: true, text: "Will NOT post: " + b.replace(/_/g, " ") })), ...preview.warnings.map((w) => ({ block: false, text: w }))] : [];

  return (
    <div className="grid w-full grid-cols-1 items-stretch gap-6 lg:h-[calc(100vh-4rem)] lg:grid-cols-12">
      {/* LEFT: listing bar + template editor */}
      <section className="flex min-h-0 flex-col gap-4 lg:col-span-7">
        <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
          <div className="min-w-0">
            {sel ? (
              <>
                <p className="truncate text-sm font-medium">{sel.title}</p>
                <p className="truncate text-xs text-muted-foreground">{TYPES[sel.postType]} · {sel.businessName}</p>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">No listing selected</p>
            )}
          </div>
          <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
            <PopoverTrigger asChild>
              <Button size="sm" variant={sel ? "outline" : "secondary"} className="shrink-0" data-testid="compose-listing-trigger">{sel ? "Change" : "Select listing..."}</Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-[min(28rem,90vw)] p-0">
              <div className="border-b border-border p-2">
                <Input data-testid="compose-listing-search" placeholder="Search listings..." value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
              </div>
              <div className="max-h-72 overflow-y-auto p-1">
                {listings.length === 0 ? <p className="px-3 py-6 text-center text-sm text-muted-foreground">No published listings found.</p> : listings.map((l) => (
                  <Button key={l.id} type="button" variant="ghost" data-testid={`compose-listing-${l.id}`} onClick={() => pick(l)} className="h-auto w-full justify-between gap-3 whitespace-normal px-3 py-2 text-left">
                    <span className="min-w-0"><span className="block truncate text-sm font-medium">{l.title}</span><span className="block truncate text-xs text-muted-foreground">{TYPES[l.postType]} · {l.businessName}</span></span>
                    {sel?.id === l.id && <Check className="size-4 shrink-0 text-primary" />}
                  </Button>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        </div>

        <Card className="min-h-0 flex-1 gap-3 rounded-xl border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <PlatformIcon platform={platform} />
              <h2 className="text-sm font-semibold">Message Template</h2>
              {tpl && <Badge variant="secondary">{tpl.label} ({tpl.isDefault ? "default" : "custom"})</Badge>}
            </div>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button size="icon-sm" variant="ghost" aria-label={platform === "telegram" ? "Allowed HTML tags" : "Plain text only"}><Info /></Button>
                </TooltipTrigger>
                <TooltipContent>{platform === "telegram" ? "Allowed tags: <b> <i> <u> <s> <code> <a href>. Each platform has its own template." : "Plain text only: HTML tags are not supported for this platform. Each platform has its own template."}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {VARIABLES.map((v) => <Badge key={v} variant="outline" onClick={() => insertVariable(`{${v}}`)} className="cursor-pointer px-2 py-0.5 font-mono text-[11px] hover:bg-accent">{`{${v}}`}</Badge>)}
          </div>
          <Textarea ref={editorRef} spellCheck={false} className="min-h-[210px] flex-1 resize-none rounded-lg border-border bg-background p-3.5 font-mono text-sm leading-relaxed focus-visible:ring-primary" disabled={!sel} value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="flex gap-2">
            <Button size="sm" disabled={!sel} onClick={saveTpl}>Save for this type</Button>
            <Button size="sm" variant="ghost" disabled={!sel} onClick={resetTpl}>Reset to default</Button>
          </div>
        </Card>
      </section>

      {/* RIGHT: channel dock, preview, queue bar */}
      <aside className="flex min-h-0 flex-col gap-4 lg:col-span-5">
        <TooltipProvider delayDuration={150}>
          <div className="flex w-full items-center gap-1.5 rounded-xl border border-border bg-muted/40 p-1.5" role="tablist" aria-label="Platform">
            {PLATFORMS.map((x) => {
              const active = x.id === platform;
              const choose = () => { if (!active) { setPlatform(x.id); setPreview(null); } };
              return active ? (
                <motion.button key={x.id} layout type="button" role="tab" aria-selected data-testid={`compose-platform-${x.id}`} onClick={choose}
                  transition={{ type: "spring", stiffness: 500, damping: 38 }}
                  className="flex h-8 min-w-0 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground shadow-2xs">
                  <PlatformIcon platform={x.id} className="size-4 shrink-0 text-[9px]" />
                  <motion.span layout="position" className="truncate whitespace-nowrap">{x.label}</motion.span>
                </motion.button>
              ) : (
                <Tooltip key={x.id}>
                  <TooltipTrigger asChild>
                    <motion.button layout type="button" role="tab" aria-selected={false} aria-label={x.label} data-testid={`compose-platform-${x.id}`} onClick={choose}
                      transition={{ type: "spring", stiffness: 500, damping: 38 }}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-background hover:text-foreground">
                      <PlatformIcon platform={x.id} className="size-4 text-[9px]" />
                    </motion.button>
                  </TooltipTrigger>
                  <TooltipContent>{x.label}</TooltipContent>
                </Tooltip>
              );
            })}
          </div>
        </TooltipProvider>

        <div className="flex min-h-[300px] flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border bg-muted/20 px-4 py-2.5">
            <span className="text-xs font-medium text-muted-foreground">Preview · {activeLabel}</span>
            {preview && (
              <span className="text-[11px] font-mono text-muted-foreground">
                {preview.length}/{preview.limit}
                {platform === "telegram" ? ` · ${preview.hasImage ? "photo caption" : "text"}` : ""}
                {platform === "instagram" && preview.hashtags != null ? ` · ${preview.hashtags}/30 tags` : ""}
              </span>
            )}
          </div>
          <div className="flex min-h-0 flex-1 flex-col items-center gap-3 overflow-y-auto bg-muted/10 p-5">
            {preview ? (
              <div className="my-auto flex w-full flex-col items-center gap-3">
                <div className="flex w-full flex-col items-center gap-2">
                  {platform === "telegram" && <div className="w-full"><TelegramPreview data={preview} /></div>}
                  {platform === "facebook" && <FacebookPreview p={preview} expanded={expanded} />}
                  {platform === "instagram" && <InstagramPreview p={preview} expanded={expanded} />}
                  {platform === "linkedin" && <LinkedInPreview p={preview} expanded={expanded} />}
                  {platform === "whatsapp_channel" && <WhatsAppChannelPreview p={preview} />}
                  {platform === "vk" && <VKPreview p={preview} />}
                  {platform === "x" && <XPreview p={preview} />}
                  <ExpandToggle expanded={expanded} onChange={setExpanded} show={!!preview.seeMoreAt && preview.text.length > preview.seeMoreAt} />
                </div>
                {preview.image && !preview.image.error && platform !== "telegram" && (
                  <p className="text-center text-xs text-muted-foreground" data-testid="image-note">
                    Picture: {preview.image.width}×{preview.image.height} {preview.image.format.toUpperCase()}
                    {preview.image.converted ? " → will be converted to JPEG" : ""}
                    {platform === "instagram" && preview.image.instagram.fix !== "none" ? `. Instagram: ${preview.image.instagram.reason}.` : ""}
                  </p>
                )}
                {preview.image?.error && <p className="text-xs text-destructive">Picture problem: {preview.image.error}</p>}
                {issues.map((i, n) => (
                  <Alert key={n} variant={i.block ? "destructive" : "default"} className={i.block ? "" : "border-warning/30 bg-warning/10 text-warning"}>
                    {i.block ? <OctagonX /> : <TriangleAlert />}
                    <AlertDescription className="text-inherit">{i.text}</AlertDescription>
                  </Alert>
                ))}
              </div>
            ) : (
              <div className="my-auto max-w-xs text-center">
                <FileText className="mx-auto mb-2 size-6 text-muted-foreground" />
                <p className="text-sm text-muted-foreground">Select a listing to preview your {activeLabel} post</p>
              </div>
            )}
          </div>
        </div>

        <Card className="gap-3 rounded-xl border-border bg-card p-4">
          <div className="flex items-center justify-between text-xs">
            {channels.length === 0 ? (
              <span className="text-muted-foreground">No channels connected · <button className="font-medium text-primary underline-offset-4 hover:underline" onClick={() => go("channels")}>Connect a channel</button></span>
            ) : (
              <span className="text-muted-foreground">{to.size} of {channels.length} channels selected</span>
            )}
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild><Button size="icon-sm" variant="ghost" aria-label="Queue information"><Info /></Button></TooltipTrigger>
                <TooltipContent>Leave the time empty to use the next free slot. Auto-queue respects each channel's posting window, cap and gap.</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
          {channels.length > 0 && (
            <div className="flex max-h-14 flex-wrap gap-x-4 gap-y-2 overflow-y-auto">
              {channels.map((c) => (
                <Label key={c.id} className="flex items-center gap-2 text-xs font-normal">
                  <Checkbox data-testid={`compose-channel-${c.id}`} checked={to.has(c.id)} onCheckedChange={(v) => setTo((p) => { const n = new Set(p); v ? n.add(c.id) : n.delete(c.id); return n; })} />
                  <PlatformIcon platform={c.platform} className="size-4 text-[8px]" />{c.name}
                </Label>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2">
            <Input className="h-9 min-w-0 flex-1 rounded-lg" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
            <Button className="h-9 shrink-0 bg-primary px-4 text-primary-foreground" onClick={send} data-testid="compose-queue-btn"><Send />{at ? "Schedule" : "Queue post"}</Button>
          </div>
        </Card>
      </aside>
    </div>
  );
}
