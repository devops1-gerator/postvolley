import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Send, TriangleAlert, OctagonX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TelegramPreview } from "@/components/TelegramPreview";
import { ExpandToggle, FacebookPreview, InstagramPreview, LinkedInPreview, VKPreview, WhatsAppChannelPreview, XPreview } from "@/components/PlatformPreviews";
import { PlatformIcon } from "@/components/PlatformIcon";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/api";
import { cn } from "@/lib/utils";
import { TYPES, type Listing, type Platform, type Preview, type Template } from "@/types";

const PLATFORMS: { id: Platform; label: string }[] = [{ id: "telegram", label: "Telegram" }, { id: "facebook", label: "Facebook" }, { id: "instagram", label: "Instagram" }, { id: "linkedin", label: "LinkedIn" }, { id: "whatsapp_channel", label: "WhatsApp Channel" }, { id: "vk", label: "VK" }, { id: "x", label: "X" }];
import type { Ctx } from "@/App";

export default function Compose({ state, channels, refresh, go }: Ctx) {
  const [q, setQ] = useState("");
  const [listings, setListings] = useState<Listing[]>([]);
  const [sel, setSel] = useState<Listing | null>(null);
  const [templates, setTemplates] = useState<Record<number, Template>>({});
  const [body, setBody] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [to, setTo] = useState<Set<number>>(new Set());
  const [at, setAt] = useState("");
  const [platform, setPlatform] = useState<Platform>("telegram");
  const [expanded, setExpanded] = useState(false);
  const timer = useRef<number>();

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

  const pick = (l: Listing) => { setSel(l); setBody(templates[l.postType]?.body ?? ""); };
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

  const tpl = sel ? templates[sel.postType] : null;
  const issues = preview ? [...preview.blockers.map((b) => ({ block: true, text: "Will NOT post: " + b.replace(/_/g, " ") })), ...preview.warnings.map((w) => ({ block: false, text: w }))] : [];

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-6">
        <Card>
          <CardHeader><CardTitle>Listing</CardTitle><CardDescription>Published items synced from your sources.</CardDescription></CardHeader>
          <CardContent className="space-y-3">
            <Input placeholder="Search listings…" value={q} onChange={(e) => setQ(e.target.value)} />
            <ScrollArea className="h-56 rounded-md border">
              {listings.length === 0 && <div className="p-4 text-sm text-muted-foreground">No published listings found.</div>}
              {listings.map((l) => (
                <button key={l.id} onClick={() => pick(l)}
                  className={cn("block w-full border-b px-3 py-2 text-left text-sm last:border-b-0 hover:bg-accent", sel?.id === l.id && "bg-primary text-primary-foreground hover:bg-primary")}>
                  <span className="line-clamp-2">{l.title}</span>
                  <span className={cn("text-xs", sel?.id === l.id ? "text-primary-foreground/80" : "text-muted-foreground")}>{TYPES[l.postType]} · {l.businessName}</span>
                </button>
              ))}
            </ScrollArea>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><PlatformIcon platform={platform} />Template {tpl && <span className="text-sm font-normal text-muted-foreground">· {tpl.label} ({tpl.isDefault ? "default" : "customised"})</span>}</CardTitle>
            <CardDescription>
              Variables: {"{title} {category} {oem} {condition} {price} {location} {business} {summary} {hashtags} {link} {type}"}. A line with an empty variable is dropped.{" "}
              {platform === "telegram" ? <>Allowed tags: &lt;b&gt; &lt;i&gt; &lt;u&gt; &lt;s&gt; &lt;code&gt; &lt;a href&gt;.</> : <>Plain text only. Each platform keeps its own template.</>}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Textarea rows={13} spellCheck={false} className="font-mono text-[13px]" disabled={!sel} value={body} onChange={(e) => setBody(e.target.value)} />
            <div className="flex gap-2">
              <Button variant="outline" disabled={!sel} onClick={saveTpl}>Save for this type</Button>
              <Button variant="ghost" disabled={!sel} onClick={resetTpl}>Reset to default</Button>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><PlatformIcon platform={platform} />{PLATFORMS.find((x) => x.id === platform)?.label} preview</CardTitle>
            <CardDescription>
              {preview ? `${preview.length}/${preview.limit} characters${platform === "telegram" ? ` (${preview.hasImage ? "photo caption" : "text message"} limit)` : ""}${platform === "instagram" && preview.hashtags != null ? ` · ${preview.hashtags}/30 hashtags` : ""}` : "Rendered by the same code that sends."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Tabs value={platform} onValueChange={(v) => { setPlatform(v as Platform); setPreview(null); }}>
              <TabsList className="h-auto flex-wrap">
                {PLATFORMS.map((x) => <TabsTrigger key={x.id} value={x.id} className="gap-1.5"><PlatformIcon platform={x.id} className="size-4 text-[9px]" />{x.label}</TabsTrigger>)}
              </TabsList>
            </Tabs>
            <div className="flex flex-col items-center gap-2">
              {platform === "telegram" && <div className="w-full"><TelegramPreview data={preview} /></div>}
              {platform !== "telegram" && !preview && <div className="grid min-h-48 w-full place-items-center rounded-xl bg-muted text-sm text-muted-foreground">Pick a listing to preview</div>}
              {platform === "facebook" && preview && <FacebookPreview p={preview} expanded={expanded} />}
              {platform === "instagram" && preview && <InstagramPreview p={preview} expanded={expanded} />}
              {platform === "linkedin" && preview && <LinkedInPreview p={preview} expanded={expanded} />}
              {platform === "whatsapp_channel" && preview && <WhatsAppChannelPreview p={preview} />}
              {platform === "vk" && preview && <VKPreview p={preview} />}
              {platform === "x" && preview && <XPreview p={preview} />}
              <ExpandToggle expanded={expanded} onChange={setExpanded} show={!!preview && !!preview.seeMoreAt && preview.text.length > preview.seeMoreAt} />
            </div>
            {preview?.image && !preview.image.error && platform !== "telegram" && (
              <p className="text-xs text-muted-foreground" data-testid="image-note">
                Picture: {preview.image.width}×{preview.image.height} {preview.image.format.toUpperCase()}
                {preview.image.converted ? " → will be converted to JPEG" : ""}
                {platform === "instagram" && preview.image.instagram.fix !== "none" ? `. Instagram: ${preview.image.instagram.reason}.` : ""}
              </p>
            )}
            {preview?.image?.error && <p className="text-xs text-destructive">Picture problem: {preview.image.error}</p>}
            {issues.map((i, n) => (
              <Alert key={n} variant={i.block ? "destructive" : "default"} className={i.block ? "" : "border-amber-500/40 text-amber-800 dark:text-amber-300"}>
                {i.block ? <OctagonX /> : <TriangleAlert />}
                <AlertDescription className="text-inherit">{i.text}</AlertDescription>
              </Alert>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Send</CardTitle>
            <CardDescription>Leave the time empty to queue it for the next free slot (respects the window, cap and gap). Each channel posts with its own platform's template.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {channels.length === 0 && <p className="text-sm text-muted-foreground">No channels yet.</p>}
            <div className="flex flex-wrap gap-4">
              {channels.map((c) => (
                <Label key={c.id} className="flex items-center gap-2 font-normal">
                  <Checkbox checked={to.has(c.id)} onCheckedChange={(v) => setTo((p) => { const n = new Set(p); v ? n.add(c.id) : n.delete(c.id); return n; })} />
                  <PlatformIcon platform={c.platform} />{c.name}
                </Label>
              ))}
            </div>
            <div className="flex gap-2">
              <Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
              <Button onClick={send}><Send />{at ? "Schedule" : "Queue post"}</Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
