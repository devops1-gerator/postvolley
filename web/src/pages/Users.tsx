import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { api, fmt } from "@/api";
import type { AuditRow, Me, Role, UserRow } from "@/types";

const ROLES: { id: Role; label: string; help: string }[] = [
  { id: "super_admin", label: "Super admin", help: "Everything, including this page" },
  { id: "admin", label: "Admin", help: "Channels, sources, settings, posting" },
  { id: "team_member", label: "Team member", help: "Compose, calendar, reports" },
];
const label = (r: Role) => ROLES.find((x) => x.id === r)?.label || (r === "user" ? "User" : r);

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
      <Card>
        <CardHeader>
          <CardTitle>Invite someone</CardTitle>
          <CardDescription>You get a one-time link to give them (no email server needed). They open it and choose their own password. Nobody can sign themselves up. The owner can always sign in and can't be removed.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={invite} className="flex flex-wrap items-end gap-3">
            <div className="grid min-w-64 flex-1 gap-1.5">
              <label htmlFor="inv-email" className="text-sm font-medium">Email</label>
              <Input id="inv-email" type="email" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="grid w-48 gap-1.5">
              <label className="text-sm font-medium">Role</label>
              <Select value={role} onValueChange={(v) => setRole(v as Role)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{roleChoices.map((r) => <SelectItem key={r.id} value={r.id}>{r.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <Button type="submit" disabled={busy || !email.trim()}><Plus />Invite</Button>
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

      <Card>
        <CardHeader><CardTitle>People with access</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader><TableRow><TableHead>Email</TableHead><TableHead>Role</TableHead><TableHead>Status</TableHead><TableHead>Last sign-in</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {(users || []).map((u) => (
                <TableRow key={u.id} data-testid="user-row">
                  <TableCell><div className="font-medium">{u.email}</div>{u.name && <div className="text-xs text-muted-foreground">{u.name}</div>}</TableCell>
                  <TableCell>
                    {locked(u) ? <>{label(u.role)}{u.owner && <Badge variant="outline" className="ml-2" title="Set in .env or at first start: can always sign in">Owner</Badge>}</> : (
                      <Select value={u.role} onValueChange={(v) => patch(u, { role: v }, `${u.email} is now ${label(v as Role)}`)}>
                        <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                        <SelectContent>{roleChoices.map((r) => <SelectItem key={r.id} value={r.id}>{r.label}</SelectItem>)}</SelectContent>
                      </Select>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant={u.status === "active" ? "default" : u.status === "invited" ? "secondary" : "destructive"}>{u.status === "invited" ? "Invited, no password yet" : u.status}</Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{u.lastLoginAt ? fmt(u.lastLoginAt) : "never"}</TableCell>
                  <TableCell className="space-x-1 text-right">
                    {!isMe(u) && u.status !== "disabled" && (isSuper || !["admin", "super_admin"].includes(u.role)) && <Button size="sm" variant="outline" onClick={() => newLink(u)}>{u.hasPassword ? "Reset link" : "New link"}</Button>}
                    {!locked(u) && (u.status === "disabled"
                      ? <Button size="sm" variant="outline" onClick={() => patch(u, { status: "active" }, "Access restored")}>Restore</Button>
                      : <Button size="sm" variant="outline" onClick={() => patch(u, { status: "disabled" }, "Access turned off")}>Turn off</Button>)}
                    {!locked(u) && (
                      <AlertDialog>
                        <AlertDialogTrigger asChild><Button size="icon-sm" variant="ghost" aria-label={`Remove ${u.email}`}><Trash2 /></Button></AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Remove {u.email}?</AlertDialogTitle>
                            <AlertDialogDescription>They lose access immediately. You can invite them again later.</AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction onClick={() => act(() => api(`/users/${u.id}`, { method: "DELETE" }), "Removed")}>Remove</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {users && !users.length && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">Nobody yet.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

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
