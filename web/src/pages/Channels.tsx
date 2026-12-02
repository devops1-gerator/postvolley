import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Plus, Send, ShieldCheck, Trash2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { PageHeader } from "@/components/layout/PageHeader";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { StatusBadge } from "@/components/StatusBadge";
import { PlatformIcon } from "@/components/PlatformIcon";
import { api, fmt } from "@/api";
import { TYPES, type Channel, type MetaPage, type Platform, type PlatformInfo, type PlatformSetup, type WaChannel } from "@/types";
import type { Ctx } from "@/App";

function ChannelCard({ c, tz, refresh }: { c: Channel; tz: string; refresh: () => Promise<void> }) {
  const [cap, setCap] = useState(String(c.dailyCap));
  const [gap, setGap] = useState(String(c.minGapMin));
  const [win, setWin] = useState(c.windows.join(", "));
  const [checking, setChecking] = useState(false);

  const patch = async (body: object, msg = "Saved") => {
    try { await api(`/channels/${c.id}`, { method: "PATCH", body }); toast.success(msg); await refresh(); }
    catch (e) { toast.error((e as Error).message); }
  };
  const test = async () => {
    try {
      const r = await api<{ checkedOnly?: boolean; detail?: string }>(`/channels/${c.id}/test`, { method: "POST" });
      toast.success(r.checkedOnly ? `Connection works. ${r.detail}` : "Test message sent");
    } catch (e) { toast.error((e as Error).message); }
    refresh();
  };
  const check = async () => {
    setChecking(true);
    try { const r = await api<{ ok: boolean; detail: string }>(`/channels/${c.id}/check`, { method: "POST" }); r.ok ? toast.success(r.detail) : toast.warning(r.detail); }
    catch (e) { toast.error((e as Error).message); } finally { setChecking(false); refresh(); }
  };
  const remove = async () => { await api(`/channels/${c.id}`, { method: "DELETE" }); toast.success("Channel removed"); refresh(); };
  const toggleType = (t: number) =>
    patch({ postTypes: c.postTypes.includes(t) ? c.postTypes.filter((x) => x !== t) : [...c.postTypes, t] });

  const tokenLine = c.platform === "telegram" ? null
    : c.tokenStatus === "needs_reauth" ? "Login no longer works. Connect this account again."
    : c.tokenExpiresAt ? `Login expires ${fmt(c.tokenExpiresAt)}` : c.tokenCheckedAt ? "Login does not expire (checked " + fmt(c.tokenCheckedAt) + ")" : null;

  return (
    <Card data-testid="channel-card" data-platform={c.platform} className="transition-colors hover:border-foreground/15">
      <CardHeader>
        <div className="flex flex-wrap items-center gap-3">
          <PlatformIcon platform={c.platform} className="size-6 text-xs" />
          <CardTitle>{c.name}</CardTitle>
          <span className="text-sm text-muted-foreground">{c.platformLabel} · {c.botUsername}</span>
          <StatusBadge status={c.enabled ? c.status.state : "disabled"} />
          {c.platform !== "telegram" && <StatusBadge status={c.tokenStatus} />}
          <div className="flex-1" />
          <Label className="flex items-center gap-2 font-normal">
            <Switch checked={c.enabled} onCheckedChange={(v) => patch({ enabled: v })} data-testid={`channel-enabled-switch-${c.id}`} />Enabled
          </Label>
          {c.platform === "telegram"
            ? <Button size="sm" variant="outline" onClick={test}><Send />Send test</Button>
            : <Button size="sm" variant="outline" disabled={checking} onClick={check}><ShieldCheck />{checking ? "Checking…" : "Check connection"}</Button>}
          <AlertDialog>
            <AlertDialogTrigger asChild><Button size="icon-sm" variant="ghost" aria-label="Remove"><Trash2 /></Button></AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Remove {c.name}?</AlertDialogTitle>
                <AlertDialogDescription>Its queued posts and post history are deleted too. Posts already published on {c.platformLabel} stay.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={remove}>Remove</AlertDialogAction></AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
        {tokenLine && <p className={c.tokenStatus === "ok" ? "text-xs text-muted-foreground" : "text-xs font-medium text-destructive"}>{tokenLine}</p>}
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="grid gap-1.5"><Label>Daily cap</Label>
            <Input type="number" min={0} value={cap} onChange={(e) => setCap(e.target.value)} onBlur={() => cap !== String(c.dailyCap) && patch({ dailyCap: cap })} /></div>
          <div className="grid gap-1.5"><Label>Min gap (minutes)</Label>
            <Input type="number" min={0} value={gap} onChange={(e) => setGap(e.target.value)} onBlur={() => gap !== String(c.minGapMin) && patch({ minGapMin: gap })} /></div>
          <div className="grid gap-1.5"><Label>Posting windows ({tz})</Label>
            <Input value={win} placeholder="09:00-13:00, 16:00-21:00 (empty = always)" onChange={(e) => setWin(e.target.value)}
              onBlur={() => win !== c.windows.join(", ") && patch({ windows: win.split(",").map((s) => s.trim()).filter(Boolean) })} /></div>
        </div>
        <div className="grid gap-1.5"><Label>Carries</Label>
          <div className="flex flex-wrap gap-2">
            {Object.entries(TYPES).filter(([id]) => +id !== 6).map(([id, name]) => ( // Articles come from Sources, which pick their own channels
              <Button key={id} size="sm" variant={c.postTypes.includes(+id) ? "secondary" : "outline"} className="rounded-md" onClick={() => toggleType(+id)}>{name}</Button>
            ))}
          </div>
        </div>
        {c.lastError && <p className="text-sm text-destructive">Last error: {c.lastError}</p>}
      </CardContent>
    </Card>
  );
}

const DEFAULT_NAME: Record<Platform, string> = { telegram: "My Telegram channel", facebook: "My Facebook Page", instagram: "My Instagram", linkedin: "My LinkedIn", whatsapp_channel: "My WhatsApp Channel", vk: "My VK community", x: "My X account" };

const HELP: Record<Platform, string> = {
  telegram: "Create a bot with @BotFather and add it to the channel as an admin with \"Post messages\". The token is encrypted on this server and never shown again.",
  facebook: "Paste a Facebook access token for someone who manages the Page (Graph API Explorer works). It needs pages_show_list, pages_manage_posts and pages_read_engagement. The server swaps it for a Page token that does not expire.",
  instagram: "Use the same kind of Facebook token, with instagram_basic, instagram_content_publish and pages_show_list. The Instagram account must be Professional (Business or Creator) and linked to a Facebook Page.",
  whatsapp_channel: "Posts to your public WhatsApp Channel through Whapi.Cloud (an unofficial service). Create a Whapi channel, scan its QR code with the WhatsApp number that owns or administers your Channel, then paste the Whapi API token here.",
  vk: "In your VK community open Manage > Settings > API usage > Create key, tick Manage community, Photos and Wall access, and paste the key here with the community's numeric id. Community keys do not expire.",
  x: "Posts to your X account through X's paid API. In the X Developer Console create a project and app, set the app's permissions to Read and write, add credits, then generate the API key and secret and the Access token and secret (for your own account) and paste all four here.",
  linkedin: "Paste a LinkedIn access token with the w_member_social scope (posts as a person). To post as the company page you also need w_organization_social, an admin role on the page, and LinkedIn's Community Management API approved.",
};

const EMPTY_FORM = { name: "", chatId: "", botToken: "", userToken: "", pageId: "", accessToken: "", authorType: "person", organizationId: "", channelId: "", apiKey: "", apiSecret: "", accessSecret: "" };

function AddChannel({ refresh }: { refresh: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [platforms, setPlatforms] = useState<PlatformInfo[]>([]);
  const [setup, setSetup] = useState<PlatformSetup | null>(null);
  const [platform, setPlatform] = useState<Platform>("telegram");
  const [f, setF] = useState(EMPTY_FORM);
  const [waChannels, setWaChannels] = useState<WaChannel[] | null>(null);
  const [waHint, setWaHint] = useState("");
  const [pages, setPages] = useState<MetaPage[] | null>(null);
  const [hint, setHint] = useState("");
  const [manualPage, setManualPage] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF((p) => ({ ...p, [k]: v }));

  useEffect(() => { if (open && !platforms.length) api<{ platforms: PlatformInfo[]; setup: PlatformSetup }>("/platforms").then((r) => { setPlatforms(r.platforms); setSetup(r.setup); }).catch(() => {}); }, [open]); // eslint-disable-line
  const meta = platform === "facebook" || platform === "instagram";

  const lookup = async () => {
    setBusy(true);
    try {
      const r = await api<{ pages: MetaPage[]; exchanged: boolean; hint?: string }>("/integrations/meta/pages", { body: { userToken: f.userToken, pageId: manualPage.trim() } });
      setPages(r.pages); setHint(r.hint || "");
      if (!r.pages.length) toast.warning("That login can't manage any Page. See the note under the token.");
      else if (r.pages.length === 1) pick(r.pages[0]);
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const lookupWa = async () => {
    setBusy(true);
    try {
      const r = await api<{ channels: WaChannel[]; hint?: string }>("/integrations/whapi/channels", { body: { accessToken: f.accessToken } });
      setWaChannels(r.channels); setWaHint(r.hint || "");
      if (r.channels.length === 1) setF((x) => ({ ...x, channelId: r.channels[0].id, name: x.name || DEFAULT_NAME[platform] }));
      else if (!r.channels.length) toast.warning(r.hint || "No Channel found for this token.");
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const pick = (p: MetaPage) => setF((x) => ({ ...x, pageId: p.id, name: x.name || DEFAULT_NAME[platform] }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    const body: Record<string, string> = { platform, name: f.name };
    if (platform === "telegram") Object.assign(body, { chatId: f.chatId, botToken: f.botToken });
    else if (meta) Object.assign(body, { userToken: f.userToken, pageId: f.pageId });
    else if (platform === "whatsapp_channel") Object.assign(body, { accessToken: f.accessToken, channelId: f.channelId });
    else if (platform === "vk") Object.assign(body, { accessToken: f.accessToken, groupId: f.channelId });
    else if (platform === "x") Object.assign(body, { apiKey: f.apiKey, apiSecret: f.apiSecret, accessToken: f.accessToken, accessSecret: f.accessSecret });
    else Object.assign(body, { accessToken: f.accessToken, authorType: f.authorType, ...(f.authorType === "organization" ? { organizationId: f.organizationId } : {}) });
    try { await api("/channels", { body }); toast.success("Channel connected"); setOpen(false); setPages(null); setWaChannels(null); setF(EMPTY_FORM); await refresh(); }
    catch (err) { toast.error((err as Error).message); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) setF((x) => (x.name === "" ? { ...x, name: DEFAULT_NAME[platform] } : x)); }}>
      <DialogTrigger asChild><Button className="rounded-md" data-testid="add-channel-btn"><Plus />Add channel</Button></DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Add channel</DialogTitle>
            <DialogDescription>{HELP[platform]}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5"><Label>Platform</Label>
            <Select value={platform} onValueChange={(v) => {
              setPlatform(v as Platform); setPages(null);
              // suggest a name, but never overwrite one the admin typed
              setF((x) => (x.name === "" || Object.values(DEFAULT_NAME).includes(x.name) ? { ...x, name: DEFAULT_NAME[v as Platform] } : x));
            }}>
              <SelectTrigger className="w-full" aria-label="Platform"><SelectValue /></SelectTrigger>
              <SelectContent>
                {(platforms.length ? platforms : [{ id: "telegram", label: "Telegram" }, { id: "facebook", label: "Facebook Page" }, { id: "instagram", label: "Instagram" }, { id: "linkedin", label: "LinkedIn" }] as { id: Platform; label: string }[]).map((p) => (
                  <SelectItem key={p.id} value={p.id}><span className="flex items-center gap-2"><PlatformIcon platform={p.id} className="size-4 text-[9px]" />{p.label}</span></SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {platform === "instagram" && setup && !setup.publicBaseIsHttps && (
            <Alert className="border-warning/30 bg-warning/10 text-warning"><TriangleAlert />
              <AlertDescription className="text-inherit">Instagram fetches pictures from a public https address. Set PUBLIC_BASE_URL on the server to its public address before posting, or posts will fail with a setup error.</AlertDescription></Alert>
          )}
          {meta && setup && !setup.metaApp && (
            <p className="text-xs text-muted-foreground">Tip: set META_APP_ID and META_APP_SECRET on the server so the login can be made long-lived and its expiry shown.</p>
          )}

          <div className="grid gap-1.5"><Label>Name</Label><Input required value={f.name} placeholder={DEFAULT_NAME[platform]} onChange={(e) => set("name")(e.target.value)} /></div>

          {platform === "telegram" && (<>
            <div className="grid gap-1.5"><Label>Chat ID</Label><Input required value={f.chatId} placeholder="@mychannel or -100123…" onChange={(e) => set("chatId")(e.target.value)} /></div>
            <div className="grid gap-1.5"><Label>Bot token</Label><Input required type="password" autoComplete="off" value={f.botToken} placeholder="123456:ABC…" onChange={(e) => set("botToken")(e.target.value)} /></div>
          </>)}

          {meta && (<>
            <div className="grid gap-1.5"><Label>Facebook access token</Label>
              <div className="flex gap-2"><Input required type="password" autoComplete="off" value={f.userToken} placeholder="EAAB…" onChange={(e) => { set("userToken")(e.target.value); setPages(null); }} />
                <Button type="button" variant="outline" disabled={busy || !f.userToken} onClick={lookup}>Find pages</Button></div></div>
            {pages && pages.length === 0 && (
              <div className="grid gap-1.5 rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-warning" data-testid="meta-nopages">
                <p>{hint || "No Pages found for this token."}</p>
                <Label>Page ID (optional)</Label>
                <Input value={manualPage} inputMode="numeric" placeholder="e.g. 104787992333235" onChange={(e) => setManualPage(e.target.value)} />
                <p className="text-xs opacity-80">Facebook Page → About → Page transparency shows the ID. Press Find pages again after typing it.</p>
              </div>
            )}
            {pages && pages.length > 0 && (
              <div className="grid gap-1.5" data-testid="meta-pages"><Label>{platform === "instagram" ? "Page with the Instagram account" : "Page"}</Label>
                <div className="grid gap-1.5">
                  {pages.map((p) => {
                    const disabled = platform === "instagram" && !p.igUserId;
                    return (
                      <Button key={p.id} type="button" variant={f.pageId === p.id ? "default" : "outline"} disabled={disabled} className="h-auto justify-start py-2 text-left" onClick={() => pick(p)}>
                        <span><span className="block">{p.name}</span><span className="block text-xs font-normal opacity-80">{p.id}{p.igUsername ? ` · Instagram @${p.igUsername}` : platform === "instagram" ? " · no Instagram linked" : ""}</span></span>
                      </Button>
                    );
                  })}
                </div>
              </div>
            )}
          </>)}

          {platform === "linkedin" && (<>
            <div className="grid gap-1.5"><Label>LinkedIn access token</Label><Input required type="password" autoComplete="off" value={f.accessToken} placeholder="AQV…" onChange={(e) => set("accessToken")(e.target.value)} /></div>
            <div className="grid gap-1.5"><Label>Post as</Label>
              <Select value={f.authorType} onValueChange={set("authorType")}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="person">The person who owns the token</SelectItem><SelectItem value="organization">A company page</SelectItem></SelectContent>
              </Select></div>
            {f.authorType === "organization" && <div className="grid gap-1.5"><Label>Company page id</Label><Input required value={f.organizationId} inputMode="numeric" placeholder="e.g. 5515715" onChange={(e) => set("organizationId")(e.target.value)} /></div>}
          </>)}

          {platform === "whatsapp_channel" && (<>
            <Alert variant="destructive" data-testid="wa-risk"><TriangleAlert /><AlertDescription>Unofficial route: WhatsApp has no posting API for Channels, so this drives a real WhatsApp number through Whapi.Cloud. WhatsApp can ban that number. Use a dedicated number that is only an admin of your Channel, and keep the daily cap low.</AlertDescription></Alert>
            <div className="grid gap-1.5"><Label>Whapi API token</Label>
              <div className="flex gap-2"><Input required type="password" autoComplete="off" value={f.accessToken} placeholder="Token from the Whapi dashboard" onChange={(e) => { set("accessToken")(e.target.value); setWaChannels(null); setF((x) => ({ ...x, channelId: "" })); }} />
                <Button type="button" variant="outline" disabled={busy || !f.accessToken} onClick={lookupWa}>Find channels</Button></div></div>
            {waChannels && waChannels.length > 0 && (
              <div className="grid gap-1.5" data-testid="wa-channels"><Label>Channel to post to</Label>
                {waChannels.map((c) => (
                  <Button key={c.id} type="button" variant={f.channelId === c.id ? "default" : "outline"} className="h-auto justify-start py-2 text-left" onClick={() => setF((x) => ({ ...x, channelId: c.id, name: x.name || DEFAULT_NAME[platform] }))}>
                    <span><span className="block">{c.name}</span><span className="block text-xs font-normal opacity-80">{c.role}{c.subscribers != null ? ` · ${c.subscribers} followers` : ""}</span></span>
                  </Button>
                ))}
              </div>
            )}
            {waChannels && waChannels.length === 0 && waHint && <p className="rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-warning" data-testid="wa-hint">{waHint}</p>}
          </>)}

          {platform === "vk" && (<>
            <div className="grid gap-1.5"><Label>Community access key</Label><Input required type="password" autoComplete="off" value={f.accessToken} placeholder="Key from Manage > API usage" onChange={(e) => set("accessToken")(e.target.value)} /></div>
            <div className="grid gap-1.5"><Label>Community ID</Label><Input required value={f.channelId} placeholder="e.g. 123456789 (the number in vk.com/club123456789)" onChange={(e) => set("channelId")(e.target.value)} />
              <p className="text-xs text-muted-foreground">Only the number. Posts go out as the community, with the picture attached.</p></div>
          </>)}

          {platform === "x" && (<>
            <Alert className="border-warning/30 bg-warning/10 text-warning" data-testid="x-cost"><TriangleAlert />
              <AlertDescription className="text-inherit">X charges for every post: about $0.20 when the post contains a link (all of ours do), about $0.015 without. Six posts a day is roughly $36 a month. The daily cap starts at 6; raise it only on purpose, and set a spending limit in the X Developer Console.</AlertDescription></Alert>
            <div className="grid gap-1.5"><Label>API key</Label><Input required type="password" autoComplete="off" value={f.apiKey} onChange={(e) => set("apiKey")(e.target.value)} /></div>
            <div className="grid gap-1.5"><Label>API key secret</Label><Input required type="password" autoComplete="off" value={f.apiSecret} onChange={(e) => set("apiSecret")(e.target.value)} /></div>
            <div className="grid gap-1.5"><Label>Access token</Label><Input required type="password" autoComplete="off" value={f.accessToken} onChange={(e) => set("accessToken")(e.target.value)} /></div>
            <div className="grid gap-1.5"><Label>Access token secret</Label><Input required type="password" autoComplete="off" value={f.accessSecret} onChange={(e) => set("accessSecret")(e.target.value)} />
              <p className="text-xs text-muted-foreground">These four values do not expire. Generate the Access token after setting the app to Read and write, or X will refuse to post.</p></div>
          </>)}

          <DialogFooter><Button type="submit" disabled={busy || (meta && !f.pageId) || (platform === "whatsapp_channel" && !f.channelId)}>{busy ? "Connecting…" : "Connect"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function Channels({ state, channels, refresh }: Ctx) {
  return (
    <div className="space-y-6">
      <PageHeader title="Connected channels" description="Where your posts go. Each channel has its own cap, spacing and posting hours." actions={<AddChannel refresh={refresh} />} />
      {channels.length === 0 && <Card className="border-dashed"><CardContent className="py-10 text-center text-sm text-muted-foreground" data-testid="channels-page-empty">No channels yet. Add Telegram, X, LinkedIn or Instagram to start auto-posting.</CardContent></Card>}
      {channels.map((c) => <ChannelCard key={c.id + ":" + c.dailyCap + c.minGapMin + c.windows.join()} c={c} tz={state.settings.timezone} refresh={refresh} />)}
    </div>
  );
}
