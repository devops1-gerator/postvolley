import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Plus, Trash2 } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TimezoneSelect } from "@/components/TimezoneSelect";
import { AlertsCard } from "@/components/AlertsCard";
import { api } from "@/api";
import { useEffect, useRef } from "react";
import type { Brand } from "@/types";
import type { Ctx } from "@/App";
import type { PostType } from "@/types";

// Defined out here on purpose: a component declared inside SettingsPage is a new type on every render, which remounts the input and drops focus after each keystroke.
function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <div className="grid gap-1.5"><Label>{label}</Label>{children}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;
}

export default function SettingsPage({ state, channels, refresh }: Ctx) {
  const s = state.settings;
  const [f, setF] = useState({
    timezone: s.timezone, currency: s.currency, maxQueueAgeHours: String(s.maxQueueAgeHours), maxAttempts: String(s.maxAttempts),
    hashtagsBase: s.hashtagsBase.join(", "), requireImage: String(s.requireImage), claimsAction: s.claimsAction,
    appName: s.appName, brandName: s.brandName, restrictedWords: s.restrictedWords.join("\n"),
  });
  const [types, setTypes] = useState<PostType[]>(s.postTypes);
  const setType = (i: number, patch: Partial<PostType>) => setTypes((t) => t.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const set = (k: keyof typeof f) => (v: string) => setF((p) => ({ ...p, [k]: v }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api("/settings", { method: "PUT", body: {
        timezone: f.timezone, currency: f.currency, maxQueueAgeHours: +f.maxQueueAgeHours, maxAttempts: +f.maxAttempts,
        requireImage: f.requireImage === "true", claimsAction: f.claimsAction,
        hashtagsBase: f.hashtagsBase.split(",").map((x) => x.trim().replace(/^#/, "")).filter(Boolean),
        appName: f.appName, brandName: f.brandName, postTypes: types, restrictedWords: f.restrictedWords.split("\n").map((x) => x.trim()).filter(Boolean),
      } });
      toast.success("Settings saved"); refresh(); window.dispatchEvent(new Event("pv:brand"));
    } catch (err) { toast.error((err as Error).message); }
  };

  // Logo: uploaded straight away (not part of "Save settings"); the server shrinks it to a 256 px PNG.
  const [brand, setBrand] = useState<Brand | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { fetch("/api/auth/config").then((r) => r.json()).then((c) => setBrand(c.brand)).catch(() => {}); }, []);
  const logoCall = async (method: "PUT" | "DELETE", body?: File) => {
    try {
      const res = await fetch("/api/branding/logo", { method, body, headers: body ? { "content-type": body.type || "application/octet-stream" } : {} });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "That didn't work.");
      setBrand(j); window.dispatchEvent(new Event("pv:brand")); toast.success(method === "PUT" ? "Logo changed" : "Original logo restored");
    } catch (err) { toast.error((err as Error).message); }
    if (fileRef.current) fileRef.current.value = "";
  };

  return (
    <>
    <form onSubmit={save} className="max-w-3xl">
      <Card>
        <CardHeader><CardTitle>Posting rules</CardTitle><CardDescription>Apply to every channel. Per-channel caps, gaps and windows are in Channels.</CardDescription></CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <Field label="Timezone" hint="Posting windows and “sent today” use this."><TimezoneSelect value={f.timezone} onChange={set("timezone")} /></Field>
          <div className="grid gap-4 rounded-lg border p-4 sm:col-span-2" data-testid="appearance">
            <div>
              <Label className="text-base">Appearance</Label>
              <p className="text-xs text-muted-foreground">The name and icon of this dashboard: the sidebar, the sign-in page and the browser tab.</p>
            </div>
            <div className="flex flex-wrap items-end gap-6">
              <Field label="Dashboard name"><Input className="w-64" maxLength={40} value={f.appName} onChange={(e) => set("appName")(e.target.value)} /></Field>
              <div className="grid gap-1.5">
                <Label>Logo</Label>
                <div className="flex items-center gap-3">
                  <img src={brand?.logo || "/logo.png"} alt="Current logo" className="size-12 rounded-lg border bg-muted/40 object-contain p-1" data-testid="logo-preview" />
                  <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) logoCall("PUT", file); }} />
                  <Button type="button" size="sm" variant="outline" onClick={() => fileRef.current?.click()}>Upload new logo</Button>
                  {brand?.custom && <Button type="button" size="sm" variant="ghost" onClick={() => logoCall("DELETE")}>Use original</Button>}
                </div>
                <p className="text-xs text-muted-foreground">PNG, JPG or WebP, up to 3 MB. A square picture works best.</p>
              </div>
            </div>
          </div>
          <Field label="Brand name" hint="What your posts say: shown in previews and on the “View on …” button."><Input value={f.brandName} onChange={(e) => set("brandName")(e.target.value)} /></Field>
          <Field label="Price currency label"><Input value={f.currency} onChange={(e) => set("currency")(e.target.value)} /></Field>
          <Field label="Drop queued posts older than (hours)"><Input type="number" value={f.maxQueueAgeHours} onChange={(e) => set("maxQueueAgeHours")(e.target.value)} /></Field>
          <Field label="Max send attempts"><Input type="number" value={f.maxAttempts} onChange={(e) => set("maxAttempts")(e.target.value)} /></Field>
          <Field label="Base hashtags" hint="Comma separated."><Input value={f.hashtagsBase} onChange={(e) => set("hashtagsBase")(e.target.value)} /></Field>
          <Field label="Require an image" hint="Post types marked “no image needed” below are exempt.">
            <Select value={f.requireImage} onValueChange={set("requireImage")}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="true">Yes, skip listings without one</SelectItem><SelectItem value="false">No, post text only</SelectItem></SelectContent>
            </Select>
          </Field>
          <Field label="When a post has restricted wording" hint="Posts that contain a word from the list below.">
            <Select value={f.claimsAction} onValueChange={set("claimsAction")}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="hold">Hold for my review</SelectItem><SelectItem value="off">Post anyway</SelectItem></SelectContent>
            </Select>
          </Field>
          <div className="sm:col-span-2">
            <Field label="Restricted words and phrases" hint="One per line. Whole words, any letter case. Words that can get a post or page restricted, like “guaranteed” or “100%”. Leave empty to check nothing.">
              <Textarea rows={5} value={f.restrictedWords} onChange={(e) => set("restrictedWords")(e.target.value)} data-testid="restricted-words" />
            </Field>
          </div>
          <div className="grid gap-2 sm:col-span-2" data-testid="post-types">
            <Label>Post types</Label>
            <p className="text-xs text-muted-foreground">What a feed item can be. The id is the number your feed sends as <code>postType</code>; id 6 is where RSS, Atom and JSON Feed items land. “Budget” drops the price line when empty and says “Budget:”.</p>
            {types.map((t, i) => (
              <div key={t.id} className="flex flex-wrap items-center gap-3">
                <span className="w-8 text-sm text-muted-foreground">#{t.id}</span>
                <Input className="w-48" value={t.label} aria-label={`Name of post type ${t.id}`} onChange={(e) => setType(i, { label: e.target.value })} />
                <label className="flex items-center gap-1.5 text-sm"><Checkbox checked={!!t.imageOptional || t.id === 6} disabled={t.id === 6} onCheckedChange={(v) => setType(i, { imageOptional: !!v })} />no image needed</label>
                <label className="flex items-center gap-1.5 text-sm"><Checkbox checked={!!t.budget} onCheckedChange={(v) => setType(i, { budget: !!v })} />budget</label>
                {t.id !== 6 && <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove post type ${t.id}`} onClick={() => setTypes((x) => x.filter((_, j) => j !== i))}><Trash2 /></Button>}
              </div>
            ))}
            <div><Button type="button" size="sm" variant="outline" onClick={() => setTypes((x) => [...x, { id: Math.max(0, ...x.map((y) => y.id)) + 1, label: "New type" }])}><Plus />Add a type</Button></div>
          </div>
        </CardContent>
        <CardFooter><Button type="submit">Save settings</Button></CardFooter>
      </Card>
    </form>
    <AlertsCard channels={channels} />
    </>
  );
}
