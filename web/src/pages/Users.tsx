import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Link2, MoreVertical, Plus, Trash2, UserRoundCheck, UserRoundX } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { DataTableShell } from "@/components/ui/data-table-shell";
import { api, fmt } from "@/api";
import { PageHeader } from "@/components/layout/PageHeader";
import type { AuditRow, Me, Role, UserRow } from "@/types";

const ROLES: { id: Role; label: string; help: string }[] = [
  { id: "super_admin", label: "Super admin", help: "Everything, including this page" },
  { id: "admin", label: "Admin", help: "Channels, sources, settings, posting" },
  { id: "team_member", label: "Team member", help: "Compose, calendar, reports" },
];
const label = (r: Role) => ROLES.find((x) => x.id === r)?.label || (r === "user" ? "User" : r);

function UserActions({ user, canReset, canChange, onReset, onToggle, onRemove }: { user: UserRow; canReset: boolean; canChange: boolean; onReset: () => void; onToggle: () => void; onRemove: () => void }) {
  const [confirm, setConfirm] = useState(false);
  if (!canReset && !canChange) return <span className="text-muted-foreground">-</span>;
  return <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-foreground" aria-label={`Actions for ${user.email}`}><MoreVertical className="h-4 w-4" /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {canReset && <DropdownMenuItem onSelect={onReset}><Link2 />{user.hasPassword ? "Reset link" : "New link"}</DropdownMenuItem>}
        {canChange && <DropdownMenuItem onSelect={onToggle}>{user.status === "disabled" ? <><UserRoundCheck />Restore access</> : <><UserRoundX />Turn off access</>}</DropdownMenuItem>}
        {canChange && <><DropdownMenuSeparator /><DropdownMenuItem variant="destructive" onSelect={() => setConfirm(true)}><Trash2 />Remove user</DropdownMenuItem></>}
      </DropdownMenuContent>
    </DropdownMenu>
    <AlertDialog open={confirm} onOpenChange={setConfirm}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Remove {user.email}?</AlertDialogTitle><AlertDialogDescription>They lose access immediately. You can invite them again later.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={onRemove}>Remove</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}

export default function UsersPage({ me }: { me: Me }) {
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("team_member");
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ email: string; url: string } | null>(null); // a one-time set-password link, shown once
  const newLink = (u: UserRow) => act(async () => { const r = await api<{ setupLink: string }>(`/users/${u.id}/link`, { body: {} }); setLink({ email: u.email, url: r.setupLink }); }, "New link ready");
  const isSuper = me.role === "super_admin";
  const roleChoices = isSuper ? ROLES : ROLES.filter((r) => r.id === "team_member"); // admins only give the Team member role

  const load = useCallback(async () => {
    try {
      const [u, a] = await Promise.all([api<UserRow[]>("/users"), api<AuditRow[]>("/users/audit")]);
      setUsers(u); setAudit(a);
    } catch (e) { toast.error((e as Error).message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast.success(ok); await load(); } catch (e) { toast.error((e as Error).message); }
  };
  const invite = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    await act(async () => { const u = await api<UserRow>("/users", { body: { email: email.trim(), role } }); setEmail(""); if (u.setupLink) setLink({ email: u.email, url: u.setupLink }); }, "Invited. Give them the link below so they can choose a password.");
    setBusy(false);
  };
  const patch = (u: UserRow, body: object, ok: string) => act(() => api(`/users/${u.id}`, { method: "PATCH", body }), ok);
  const isMe = (u: UserRow) => u.id === me.id;
  const locked = (u: UserRow) => isMe(u) || u.owner || (!isSuper && u.role !== "team_member" && u.role !== "user"); // yourself and the .env owner can't be changed here

  return (
    <div className="grid gap-6">
      <PageHeader title="People & access" description="Invite teammates, set roles and review recent account changes." />
      <Card>
        <CardHeader>
          <CardTitle>Invite someone</CardTitle>
          <CardDescription>You get a one-time link to give them (no email server needed). They open it and choose their own password. Nobody can sign themselves up. The owner can always sign in and can't be removed.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={invite} className="flex flex-wrap items-end gap-3">
            <div className="grid min-w-64 flex-1 gap-1.5">
              <label htmlFor="inv-email" className="text-sm font-medium">Email</label>
              <Input id="inv-email" data-testid="invite-email-input" type="email" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="grid w-48 gap-1.5">
              <label className="text-sm font-medium">Role</label>
              <Select value={role} onValueChange={(v) => setRole(v as Role)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{roleChoices.map((r) => <SelectItem key={r.id} value={r.id}>{r.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <Button type="submit" className="rounded-md" disabled={busy || !email.trim()} data-testid="invite-submit-btn"><Plus />Invite</Button>
          </form>
          <p className="mt-2 text-xs text-muted-foreground">{ROLES.find((r) => r.id === role)?.help}</p>
        </CardContent>
      </Card>

      {link && (
        <Card data-testid="setup-link">
          <CardHeader>
            <CardTitle>Link for {link.email}</CardTitle>
            <CardDescription>Send it to them privately. It works once and expires in 72 hours. It is not shown again.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2">
            <Input readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} className="min-w-64 flex-1 font-mono text-xs" aria-label="Set-password link" />
            <Button type="button" variant="outline" onClick={() => navigator.clipboard.writeText(link.url).then(() => toast.success("Copied"), () => toast.error("Copy it by hand"))}>Copy</Button>
            <Button type="button" variant="ghost" onClick={() => setLink(null)}>Done</Button>
          </CardContent>
        </Card>
      )}

      <section className="space-y-3">
        <h2 className="text-base font-semibold">People with access</h2>
        <DataTableShell rows={users ?? []} loading={users === null}>
          {(pageUsers) => <Table>
            <TableHeader><TableRow><TableHead>User / subscriber</TableHead><TableHead>Email address</TableHead><TableHead>Role</TableHead><TableHead>Status</TableHead><TableHead>Created at</TableHead><TableHead>Last active</TableHead><TableHead className="w-12 text-right">Actions</TableHead></TableRow></TableHeader>
            <TableBody>
              {users === null && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">Loading users…</TableCell></TableRow>}
              {pageUsers.map((u) => (
                <TableRow key={u.id} data-testid="user-row">
                  <TableCell><div className="flex min-w-48 items-center gap-3.5"><span className="grid size-9 shrink-0 place-items-center rounded-full border border-border bg-muted text-xs font-medium text-muted-foreground">{(u.name || u.email).trim().charAt(0).toUpperCase()}</span><span className="min-w-0"><span className="block truncate text-sm font-medium leading-snug text-foreground">{u.name || u.email}</span><span className="mt-0.5 block truncate font-mono text-xs text-muted-foreground/80">#{u.id}</span></span></div></TableCell>
                  <TableCell className="font-mono text-xs">{u.email || "-"}</TableCell>
                  <TableCell>{locked(u) ? <>{label(u.role)}{u.owner && <Badge variant="outline" className="ml-2" title="Set in .env or at first start: can always sign in">Owner</Badge>}</> : <Select value={u.role} onValueChange={(v) => patch(u, { role: v }, `${u.email} is now ${label(v as Role)}`)}><SelectTrigger className="w-40"><SelectValue /></SelectTrigger><SelectContent>{roleChoices.map((r) => <SelectItem key={r.id} value={r.id}>{r.label}</SelectItem>)}</SelectContent></Select>}</TableCell>
                  <TableCell>
                    <Badge variant={u.status === "active" ? "default" : u.status === "invited" ? "secondary" : "destructive"}>{u.status === "invited" ? "Invited, no password yet" : u.status}</Badge>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{u.createdAt ? fmt(u.createdAt) : "-"}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{u.lastLoginAt ? fmt(u.lastLoginAt) : "-"}</TableCell>
                  <TableCell className="text-right"><UserActions user={u} canReset={!isMe(u) && u.status !== "disabled" && (isSuper || !["admin", "super_admin"].includes(u.role))} canChange={!locked(u)} onReset={() => newLink(u)} onToggle={() => patch(u, { status: u.status === "disabled" ? "active" : "disabled" }, u.status === "disabled" ? "Access restored" : "Access turned off")} onRemove={() => act(() => api(`/users/${u.id}`, { method: "DELETE" }), "Removed")} /></TableCell>
                </TableRow>
              ))}
              {users && !users.length && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">Nobody yet.</TableCell></TableRow>}
            </TableBody>
          </Table>}
        </DataTableShell>
      </section>

      <Card>
        <CardHeader><CardTitle>Recent changes</CardTitle></CardHeader>
        <CardContent className="grid gap-1 text-sm">
          {audit.length === 0 && <p className="text-muted-foreground">Nothing yet.</p>}
          {audit.map((a) => (
            <div key={a.id} className="flex flex-wrap gap-x-2">
              <span className="text-muted-foreground">{fmt(a.at)}</span>
              <span><b>{a.actor}</b> {a.action} {a.target_email} {a.detail && <span className="text-muted-foreground">({a.detail})</span>}</span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
