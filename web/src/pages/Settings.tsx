import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Check, Plus, Trash2, BellRing, ImagePlus, Palette, ShieldAlert, SlidersHorizontal, X, Info, LockKeyhole } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TimezoneSelect } from "@/components/TimezoneSelect";
import { AlertsCard } from "@/components/AlertsCard";
import { api, API_BASE, assetUrl } from "@/api";
import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent } from "react";
import type { Brand } from "@/types";
import type { Ctx } from "@/App";
import type { PostType } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { motion } from "framer-motion";
import { snappy } from "@/lib/motion";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DataTableShell } from "@/components/ui/data-table-shell";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const ACCENT_PRESETS = [
  { name: "Blue", color: "#2563EB" },
  { name: "Red", color: "#EF4444" },
  { name: "Green", color: "#16A34A" },
  { name: "Purple", color: "#A855F7" },
];

// Defined out here on purpose: a component declared inside SettingsPage is a new type on every render, which remounts the input and drops focus after each keystroke.
function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <div className="grid gap-1.5"><Label>{label}</Label>{children}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;
}

export default function SettingsPage({ state, channels, refresh, onAccentColorChange }: Ctx) {
  const s = state.settings;
  const [tab, setTab] = useState("appearance");
  const [wordDraft, setWordDraft] = useState("");
  const [hashtagDraft, setHashtagDraft] = useState("");
  const [f, setF] = useState({
    timezone: s.timezone, currency: s.currency, maxQueueAgeHours: String(s.maxQueueAgeHours), maxAttempts: String(s.maxAttempts),
    hashtagsBase: s.hashtagsBase.join(", "), requireImage: String(s.requireImage), claimsAction: s.claimsAction,
    appName: s.appName, brandName: s.brandName, accentColor: s.accentColor, restrictedWords: s.restrictedWords.join("\n"),
  });
  const [types, setTypes] = useState<PostType[]>(s.postTypes);
  const setType = (i: number, patch: Partial<PostType>) => setTypes((t) => t.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const set = (k: keyof typeof f) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  const chooseAccent = (color: string) => { set("accentColor")(color); onAccentColorChange(color); };
  const addWords = (value = wordDraft) => {
    const current = f.restrictedWords.split("\n").map((x) => x.trim()).filter(Boolean);
    const additions = value.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
    const merged = [...current];
    additions.forEach((term) => { if (!merged.some((x) => x.toLocaleLowerCase() === term.toLocaleLowerCase())) merged.push(term); });
    set("restrictedWords")(merged.join("\n")); setWordDraft("");
  };
  const removeWord = (word: string) => set("restrictedWords")(f.restrictedWords.split("\n").filter((x) => x.trim().toLocaleLowerCase() !== word.toLocaleLowerCase()).join("\n"));
  const tabItems = [
    { id: "appearance", label: "Appearance & Branding", icon: Palette },
    { id: "posting", label: "Posting Rules & Types", icon: SlidersHorizontal },
    { id: "moderation", label: "Content Moderation", icon: ShieldAlert },
    { id: "alerts", label: "Admin Alerts", icon: BellRing },
  ];

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api("/settings", { method: "PUT", body: {
        timezone: f.timezone, currency: f.currency, maxQueueAgeHours: +f.maxQueueAgeHours, maxAttempts: +f.maxAttempts,
        requireImage: f.requireImage === "true", claimsAction: f.claimsAction,
        hashtagsBase: f.hashtagsBase.split(",").map((x) => x.trim().replace(/^#/, "")).filter(Boolean),
        appName: f.appName, brandName: f.brandName, accentColor: f.accentColor, postTypes: types, restrictedWords: f.restrictedWords.split("\n").map((x) => x.trim()).filter(Boolean),
      } });
      toast.success("Settings saved"); refresh(); window.dispatchEvent(new Event("pv:brand"));
    } catch (err) { toast.error((err as Error).message); }
  };

  // Logo: uploaded straight away (not part of "Save settings"); the server shrinks it to a 256 px PNG.
  const [brand, setBrand] = useState<Brand | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { fetch(`${API_BASE}/auth/config`, { credentials: "include" }).then((r) => r.json()).then((c) => setBrand(c.brand)).catch(() => {}); }, []);
  const logoCall = async (method: "PUT" | "DELETE", body?: File) => {
    try {
      const res = await fetch(`${API_BASE}/branding/logo`, { method, body, credentials: "include", headers: body ? { "content-type": body.type || "application/octet-stream" } : {} });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "That didn't work.");
      setBrand(j); window.dispatchEvent(new Event("pv:brand")); toast.success(method === "PUT" ? "Logo changed" : "Original logo restored");
    } catch (err) { toast.error((err as Error).message); }
    if (fileRef.current) fileRef.current.value = "";
  };

  const wordPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text");
    if (/[\n,]/.test(text)) { e.preventDefault(); addWords(text); }
  };
  const wordKey = (e: KeyboardEvent<HTMLInputElement>) => { if (e.key === "Enter") { e.preventDefault(); addWords(); } };
  const hashtags = f.hashtagsBase.split(",").map((x) => x.trim().replace(/^#+/, "")).filter(Boolean);
  const addHashtag = () => {
    const additions = hashtagDraft.split(/[\n,]+/).map((x) => x.trim().replace(/^#+/, "")).filter(Boolean);
    const merged = [...hashtags];
    additions.forEach((tag) => { if (!merged.some((x) => x.toLocaleLowerCase() === tag.toLocaleLowerCase())) merged.push(tag); });
    set("hashtagsBase")(merged.map((x) => `#${x}`).join(", ")); setHashtagDraft("");
  };
  const hashtagKey = (e: KeyboardEvent<HTMLInputElement>) => { if (e.key === "Enter") { e.preventDefault(); addHashtag(); } };
  const removeHashtag = (tag: string) => set("hashtagsBase")(hashtags.filter((x) => x.toLocaleLowerCase() !== tag.toLocaleLowerCase()).map((x) => `#${x}`).join(", "));

  return (
    <div className="w-full space-y-6" data-testid="workspace-settings">
      <div><h1 className="text-xl font-semibold tracking-tight">Workspace settings</h1><p className="mt-1 text-sm text-muted-foreground">Branding, posting rules, moderation, and alerts for your workspace.</p></div>
      <Tabs value={tab} onValueChange={setTab} className="w-full">
        <div className="overflow-x-auto pb-0.5"><TabsList className="h-9 w-max gap-0.5 rounded-md bg-muted/70 p-1">
          {tabItems.map(({ id, label, icon: Icon }) => <TabsTrigger key={id} value={id} className="relative h-7 shrink-0 rounded-md border-0 px-3 text-xs text-muted-foreground shadow-none data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none">{tab === id && <motion.span layoutId="settings-tab-pill" transition={snappy} className="absolute inset-0 rounded-md border border-border bg-background" />}<span className="relative flex items-center gap-1.5"><Icon className="size-3.5" />{label}</span></TabsTrigger>)}
        </TabsList></div>

        <TabsContent value="appearance" className="mt-6">
          <form onSubmit={save} className="grid items-start gap-6 lg:grid-cols-12">
            <Card className="gap-5 rounded-xl border-border bg-card p-5 sm:p-6 lg:col-span-7" data-testid="appearance">
              <div><h2 className="text-base font-semibold">Appearance & Branding</h2><p className="mt-1 text-xs text-muted-foreground">The name and icon shown in the sidebar, sign-in page, browser tab, and post previews.</p></div>
              <div className="flex flex-wrap items-center gap-4 rounded-xl border border-dashed border-border bg-muted/30 p-4 transition-colors hover:border-primary/50">
                <div className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-xl border border-border bg-background">{brand?.logo ? <img src={assetUrl(brand.logo)} alt="Current logo" className="size-full object-contain p-1" data-testid="logo-preview" /> : <ImagePlus className="size-5 text-muted-foreground" />}</div>
                <div className="min-w-0 flex-1"><div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" onClick={() => fileRef.current?.click()}><ImagePlus />Upload new logo</Button>{brand?.custom && <Button type="button" size="sm" variant="ghost" onClick={() => logoCall("DELETE")}>Remove</Button>}</div><p className="mt-2 text-xs text-muted-foreground">PNG, JPG, or WebP up to 3 MB. Square aspect ratio recommended.</p></div>
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) logoCall("PUT", file); }} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2"><Field label="Dashboard name" hint="Shown in the sidebar, sign-in page, and browser tab."><Input maxLength={40} value={f.appName} onChange={(e) => set("appName")(e.target.value)} /></Field><Field label="Brand name" hint="Shown in post previews and links."><Input value={f.brandName} onChange={(e) => set("brandName")(e.target.value)} /></Field><Field label="Price currency label"><Input value={f.currency} onChange={(e) => set("currency")(e.target.value)} /></Field></div>
              <section className="space-y-3 rounded-xl border border-border bg-background p-4" aria-labelledby="accent-colors-title">
                <div><h3 id="accent-colors-title" className="text-sm font-medium">Accent colors</h3><p className="text-xs text-muted-foreground">Use a preset or choose a custom accent color.</p></div>
                <div className="flex flex-wrap items-center gap-3" role="group" aria-label="Accent color presets">
                  {ACCENT_PRESETS.map(({ name, color }) => <button key={color} type="button" aria-label={`${name} accent`} aria-pressed={f.accentColor.toUpperCase() === color} title={name} onClick={() => chooseAccent(color)} className={`grid size-9 place-items-center rounded-full border border-border transition-transform hover:scale-105 ${f.accentColor.toUpperCase() === color ? "ring-2 ring-primary ring-offset-2 ring-offset-background" : ""}`} style={{ backgroundColor: color }}>{f.accentColor.toUpperCase() === color && <Check className="size-4 text-white drop-shadow" />}</button>)}
                  <label className={`relative grid size-9 cursor-pointer place-items-center rounded-full border border-border bg-muted transition-transform hover:scale-105 ${!ACCENT_PRESETS.some((p) => p.color === f.accentColor.toUpperCase()) ? "ring-2 ring-primary ring-offset-2 ring-offset-background" : ""}`} title="Custom accent color">
                    <span className="size-6 rounded-full border border-foreground/10" style={{ backgroundColor: f.accentColor }} />
                    <input type="color" value={f.accentColor} onChange={(e) => chooseAccent(e.target.value)} aria-label="Choose custom accent color" className="absolute inset-0 size-full cursor-pointer opacity-0" />
                  </label>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <div><p className="text-xs font-medium">Custom color</p><p className="text-xs text-muted-foreground">Selection updates the interface immediately.</p></div>
                  <Input readOnly value={f.accentColor.toUpperCase()} aria-label="Selected accent hex color" className="h-8 w-28 bg-card text-center font-mono text-xs" />
                </div>
              </section>
              <div className="border-t border-border pt-4"><Button type="submit" data-testid="save-settings-btn">Save branding</Button></div>
            </Card>
            <Card className="gap-4 rounded-xl border-border bg-muted/20 p-5 sm:p-6 lg:col-span-5">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Live Preview</p>
              <div className="overflow-hidden rounded-xl border border-border bg-card"><div className="flex items-center gap-2 border-b border-border bg-muted/30 px-3 py-2"><span className="size-2 rounded-full bg-muted-foreground/40" /><span className="size-2 rounded-full bg-muted-foreground/40" /><span className="size-2 rounded-full bg-muted-foreground/40" /><span className="ml-2 flex min-w-0 items-center gap-2 truncate text-xs text-muted-foreground"><img src={assetUrl(brand?.logo || "/logo.svg")} alt="" className="size-4 object-contain" />{f.appName || "Dashboard"} · Dashboard</span></div><div className="flex items-center gap-3 p-4"><div className="grid size-9 place-items-center rounded-xl bg-primary text-primary-foreground"><img src={assetUrl(brand?.logo || "/logo.svg")} alt="" className="size-6 object-contain" /></div><div className="min-w-0"><p className="truncate text-sm font-semibold">{f.appName || "PostVolley"}</p><p className="text-xs text-muted-foreground">Social auto-poster</p></div></div></div>
              <div className="rounded-xl border border-border bg-card p-4"><p className="mb-3 text-xs text-muted-foreground">Post attribution preview</p><div className="flex items-center justify-between gap-3 rounded-lg bg-muted/30 p-3"><span className="truncate text-sm font-medium">{f.brandName || "Your brand"}</span><Badge variant="secondary">{f.currency || "USD"} 49.00</Badge></div></div>
            </Card>
          </form>
        </TabsContent>

        <TabsContent value="posting" className="mt-6">
          <form onSubmit={save} className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            <Card className="gap-5 rounded-xl border-border bg-card p-5 lg:col-span-5" data-testid="posting-rules">
              <div><h2 className="text-base font-semibold">Global queue & posting rules</h2><p className="mt-0.5 text-xs text-muted-foreground">Default behavior across all channels. Per-channel caps and windows are set in Channels.</p></div>
              <div className="space-y-4">
                <Field label="Timezone" hint="Posting windows and 'sent today' counters use this timezone."><TimezoneSelect value={f.timezone} onChange={set("timezone")} /></Field>
                <Field label="Require an image" hint="Types marked 'No image needed' on the right are exempt."><Select value={f.requireImage} onValueChange={set("requireImage")}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="true">Yes, skip listings without one</SelectItem><SelectItem value="false">No, post text only</SelectItem></SelectContent></Select></Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Queue expiry"><div className="relative"><Input className="pr-10" type="number" min="1" value={f.maxQueueAgeHours} onChange={(e) => set("maxQueueAgeHours")(e.target.value)} aria-label="Queue expiry in hours" /><span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">hrs</span></div></Field>
                  <Field label="Max send attempts"><div className="relative"><Input className="pr-12" type="number" min="1" value={f.maxAttempts} onChange={(e) => set("maxAttempts")(e.target.value)} aria-label="Max send attempts" /><span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">tries</span></div></Field>
                </div>
                <Field label="Base hashtags" hint="Automatically appended to generated posts.">
                  <div className="space-y-2 rounded-xl border border-border bg-background p-2.5 focus-within:ring-1 focus-within:ring-primary">
                    <div className="flex min-h-7 flex-wrap items-center gap-1.5">{hashtags.map((tag) => <Badge key={tag.toLocaleLowerCase()} variant="secondary" className="gap-1 font-mono text-xs">#{tag}<button type="button" aria-label={`Remove hashtag ${tag}`} onClick={() => removeHashtag(tag)} className="rounded-sm outline-none hover:text-foreground"><X className="size-3" /></button></Badge>)}
                      <Input value={hashtagDraft} onChange={(e) => setHashtagDraft(e.target.value)} onKeyDown={hashtagKey} onBlur={() => hashtagDraft.trim() && addHashtag()} placeholder="Add hashtag & press Enter..." className="h-7 min-w-32 flex-1 border-0 px-1 text-xs shadow-none focus-visible:ring-0" aria-label="Add base hashtag" />
                    </div>
                  </div>
                </Field>
              </div>
            </Card>
            <DataTableShell rows={types} testId="post-types" className="lg:col-span-7" header={<div className="flex items-start justify-between gap-4 border-b border-border p-5"><div><h2 className="text-base font-semibold">Post types</h2><p className="mt-0.5 text-xs text-muted-foreground">Map feed type IDs to formatting rules. ID #6 is reserved for RSS, Atom, and JSON feeds.</p></div><Button type="button" size="sm" variant="outline" className="shrink-0" onClick={() => setTypes((x) => [...x, { id: Math.max(0, ...x.map((y) => y.id)) + 1, label: "New type" }])}><Plus />Add type</Button></div>}>
              {(pageTypes) => <Table className="w-full">
                <TableHeader><TableRow className="hover:bg-transparent"><TableHead className="w-14">ID</TableHead><TableHead>Type name</TableHead><TableHead className="w-24 text-center"><span className="inline-flex items-center justify-center gap-1">No image<Tooltip><TooltipTrigger asChild><button type="button" aria-label="No image help" className="text-muted-foreground"><Info className="size-3" /></button></TooltipTrigger><TooltipContent>Allow posting even when Require an image is enabled</TooltipContent></Tooltip></span></TableHead><TableHead className="w-28 text-center"><span className="inline-flex items-center justify-center gap-1">Budget label<Tooltip><TooltipTrigger asChild><button type="button" aria-label="Budget label help" className="text-muted-foreground"><Info className="size-3" /></button></TooltipTrigger><TooltipContent>Drops price line when empty and uses 'Budget:' prefix</TooltipContent></Tooltip></span></TableHead><TableHead className="w-12 text-right">Actions</TableHead></TableRow></TableHeader>
                <TableBody>{pageTypes.map((t) => { const i = types.findIndex((item) => item.id === t.id); return <TableRow key={t.id}>
                  <TableCell><Badge variant="outline" className="bg-muted/40 font-mono text-xs">#{t.id}</Badge></TableCell>
                  <TableCell className="min-w-32"><Input className="h-8 border-transparent bg-transparent px-2 text-sm font-medium hover:border-border focus:border-primary focus:bg-background" value={t.label} aria-label={`Name of post type ${t.id}`} onChange={(e) => setType(i, { label: e.target.value })} /></TableCell>
                  <TableCell className="text-center"><div className="flex justify-center"><Switch checked={!!t.imageOptional || t.id === 6} disabled={t.id === 6} aria-label={`No image needed for type ${t.id}`} onCheckedChange={(v) => setType(i, { imageOptional: v })} /></div></TableCell>
                  <TableCell className="text-center"><div className="flex justify-center"><Switch checked={!!t.budget} aria-label={`Budget label for type ${t.id}`} onCheckedChange={(v) => setType(i, { budget: v })} /></div></TableCell>
                  <TableCell className="text-right">{t.id !== 6 ? <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-destructive" aria-label={`Remove post type ${t.id}`} onClick={() => setTypes((x) => x.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button> : <Tooltip><TooltipTrigger asChild><span className="inline-flex justify-center text-muted-foreground"><LockKeyhole className="size-4" /></span></TooltipTrigger><TooltipContent>Article is reserved for feed content and cannot be deleted.</TooltipContent></Tooltip>}</TableCell>
                </TableRow>; })}</TableBody>
              </Table>}
            </DataTableShell>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 lg:col-span-12"><p className="text-xs text-muted-foreground">Changes apply immediately to newly queued posts.</p><Button type="submit" className="bg-primary px-5 text-primary-foreground">Save posting rules</Button></div>
          </form>
        </TabsContent>

        <TabsContent value="moderation" className="mt-6">
          <form onSubmit={save} className="space-y-6"><Card className="gap-5 rounded-xl border-border bg-card p-5 sm:p-6"><div><h2 className="text-base font-semibold">Content moderation</h2><p className="mt-1 text-xs text-muted-foreground">Choose how to handle listings that contain restricted wording.</p></div>
            <Field label="When a post has restricted wording" hint="Choose whether flagged posts should wait for review or continue posting."><Select value={f.claimsAction} onValueChange={set("claimsAction")}><SelectTrigger className="w-full sm:max-w-sm"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="hold">Hold for my review</SelectItem><SelectItem value="off">Post anyway</SelectItem></SelectContent></Select></Field>
            <div className="space-y-3 rounded-xl border border-border bg-background p-3.5 focus-within:ring-1 focus-within:ring-primary"><div className="flex flex-col gap-2 sm:flex-row"><Input value={wordDraft} onChange={(e) => setWordDraft(e.target.value)} onKeyDown={wordKey} onPaste={wordPaste} placeholder="Type a restricted word or phrase and press Enter..." className="h-8 border-0 px-1 shadow-none focus-visible:ring-0" aria-label="Restricted word or phrase" /><Button type="button" size="sm" variant="secondary" onClick={() => addWords()}>Add</Button></div><div className="flex min-h-9 flex-wrap gap-2 pt-1">{f.restrictedWords.split("\n").map((w) => w.trim()).filter(Boolean).map((word) => <Badge key={word.toLocaleLowerCase()} variant="secondary" className="gap-1.5 border border-destructive/20 bg-destructive/10 px-2.5 py-1 text-xs font-medium text-destructive hover:bg-destructive/15"><span>{word}</span><button type="button" aria-label={`Remove ${word}`} onClick={() => removeWord(word)} className="rounded-full outline-none hover:bg-destructive/10"><X className="size-3" /></button></Badge>)}</div><div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-xs text-muted-foreground"><span>Case-insensitive whole-word matching. Leave empty to disable moderation.</span><span>{f.restrictedWords.split("\n").filter((x) => x.trim()).length} restricted terms</span></div></div>
            <div className="border-t border-border pt-4"><Button type="submit">Save moderation rules</Button></div>
          </Card></form>
        </TabsContent>

        <TabsContent value="alerts" className="mt-6"><AlertsCard channels={channels} /></TabsContent>
      </Tabs>
    </div>
  );
}
