import { BarChart3, CalendarDays, LayoutDashboard, PenSquare, Radio, Rss, Settings as Cog, Users, type LucideIcon } from "lucide-react";
import type { Role } from "@/types";

export type Tab = "dashboard" | "compose" | "calendar" | "reports" | "sources" | "channels" | "settings" | "users";
export type NavItem = { id: Tab; label: string; icon: LucideIcon; min: Role };

// `min` = lowest role that sees the page (the server enforces the same rules).
export const RANK: Record<Role, number> = { user: 0, team_member: 1, admin: 2, super_admin: 3 };
export const ROLE_LABEL: Record<Role, string> = { super_admin: "Super admin", admin: "Admin", team_member: "Team member", user: "User" };

export const ALL_NAV: NavItem[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, min: "team_member" },
  { id: "compose", label: "Compose & Preview", icon: PenSquare, min: "team_member" },
  { id: "calendar", label: "Calendar", icon: CalendarDays, min: "team_member" },
  { id: "reports", label: "Reports", icon: BarChart3, min: "team_member" },
  { id: "sources", label: "Sources", icon: Rss, min: "admin" },
  { id: "channels", label: "Channels", icon: Radio, min: "admin" },
  { id: "settings", label: "Settings", icon: Cog, min: "admin" },
  { id: "users", label: "Users", icon: Users, min: "admin" },
];
