// Post type names and the brand name live in Settings; App copies them in here whenever the settings load, so every page can read them.
import { setTimeZone } from "@/api";

export const TYPES: Record<number, string> = {};
export const BRAND = { name: "Your brand" };
export function applySettings(s: Settings) {
  for (const k of Object.keys(TYPES)) delete TYPES[+k];
  for (const t of s.postTypes) TYPES[t.id] = t.label;
  BRAND.name = s.brandName;
  setTimeZone(s.timezone);
}

export type ChannelStatus = { state: string; sentToday: number; cap: number; gapLeftSec?: number };
export type Platform = "telegram" | "facebook" | "instagram" | "linkedin" | "whatsapp_channel" | "vk" | "x";
export type Channel = {
  id: number; platform: Platform; platformLabel: string; targetLabel: string; name: string; chatId: string; botUsername: string; postTypes: number[]; dailyCap: number; minGapMin: number;
  windows: string[]; enabled: boolean; lastError: string | null; status: ChannelStatus;
  tokenStatus: "ok" | "expiring" | "needs_reauth"; tokenExpiresAt: string | null; tokenCheckedAt: string | null; config: { demo?: boolean } & Record<string, unknown>;
};
export type PlatformInfo = {
  id: Platform; label: string; targetLabel: string; defaults: { dailyCap: number; minGapMin: number; windows: string[] };
  rules: { label: string; textLimit: number; seeMoreAt: number | null; needsImage: boolean; maxHashtags?: number; notes?: string[] } | null;
};
export type PlatformSetup = { metaApp: boolean; linkedinApp: boolean; publicBase: string | null; publicBaseIsHttps: boolean; graphVersion: string; linkedinVersion: string };
export type WaChannel = { id: string; name: string; role: string; subscribers: number | null; inviteCode: string | null };
export type MetaPage = { id: string; name: string; igUserId: string | null; igUsername: string | null; tasks: string[] };
export type Brand = { name: string; logo: string; custom: boolean };
export type Settings = {
  appName: string;
  accentColor: string;
  timezone: string; currency: string; paused: boolean; requireImage: boolean; maxQueueAgeHours: number;
  maxAttempts: number; claimsAction: string; hashtagsBase: string[];
  brandName: string; restrictedWords: string[]; postTypes: PostType[];
};
export type PostType = { id: number; label: string; budget?: boolean; imageOptional?: boolean };
export type AppState = {
  now: string; settings: Settings; counts: Record<string, number>; feedConfigured: boolean;
  lastSync: { at: string; ok: boolean; error?: string; count?: number } | null;
};
export const JOB_STATUSES = ["queued", "held", "sent", "failed", "skipped", "cancelled"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export type JobAction = "post-now" | "approve" | "retry" | "skip" | "hold" | "cancel";
export type Job = {
  id: number; status: JobStatus; reason: string | null; scheduledAt: string; plannedAt: string | null; pinned: boolean; sentAt: string | null; attempts: number;
  lastError: string | null; postUrl: string | null; channelId: number; channelName: string; channelPlatform: Platform; listingId: number;
  listing: { postType: number; title: string; url: string; imageUrl: string | null; businessName: string; status: number; sourceId: number | null };
};
export type Listing = { id: number; status: number; postType: number; title: string; url: string; imageUrl: string | null; businessName: string };
export type Template = { postType: number; label: string; body: string; isDefault: boolean };
export type ImageInfo = { width: number; height: number; ratio: number; format: string; bytes: number; converted: boolean; instagram: { ok: boolean; fix: string; reason: string }; error?: string };
export type Preview = {
  platform: Platform; text: string; image: ImageInfo | null; seeMoreAt: number | null; hashtags?: number;
  html: string; imageUrl: string | null; buttons: { text: string; url: string }[]; length: number; limit: number;
  warnings: string[]; blockers: string[]; hasImage: boolean;
};

export type CalItem = Job & { at: string; day: string; movedFrom: string | null };
export type CalUsage = { channelId: number; name: string; cap: number; sent: number; planned: number; pinned: number; remaining: number };
export type CalendarData = {
  timezone: string; today: string; from: string; to: string;
  days: { date: string; channels: CalUsage[] }[];
  items: CalItem[];
  unplanned: { held: number; noSlot: number };
};

export type Quota = { used: number; total: number; windowSec: number };
export type Limits = {
  tokenStatus?: "ok" | "expiring" | "needs_reauth"; tokenExpiresAt?: string | null; quota?: Quota | null;
  channelId: number; name: string; enabled: boolean; state: string; cap: number; sentToday: number; remaining: number;
  plannedToday: number; queued: number; nextPostAt: string | null; nextFreeSlot: string | null; resetsAt: string;
  windows: string[]; minGapMin: number; platform: string; hint: string;
};
export type DayStat = { date: string; sent: number; failed: number; held: number; skipped: number; cancelled: number; retries: number; clicks: number; uniqueClicks: number };
export type Report = {
  timezone: string; from: string; to: string; days: DayStat[];
  totals: { sent: number; failed: number; held: number; skipped: number; cancelled: number; retries: number; clicks: number; uniqueClicks: number };
  successRate: number | null;
  byChannel: { channelId: number | null; name: string; sent: number; failed: number; held: number; skipped: number; cancelled: number; retries: number; clicks: number; uniqueClicks: number }[];
  failureReasons: { reason: string; count: number; failed: number }[];
  topPosts: { code: string; jobId: number; listingId: number; channelName: string | null; title: string | null; postType: number | null; sentAt: string | null; postUrl: string | null; clicks: number; uniqueClicks: number }[];
};
export type Attempt = {
  id: number; at: string; jobId: number | null; channelId: number | null; channelName: string | null; listingId: number | null; title: string | null;
  postType: number | null; outcome: string; attemptNo: number; errorCode: number | null; message: string | null; latencyMs: number | null;
  messageId: string | null; postUrl: string | null; clicks: number; code: string | null;
};
export type ListingPosts = {
  listing: { id: number; title: string; url: string; imageUrl: string | null; postType: number; status: number };
  posts: { jobId: number; channelId: number; channelName: string; status: string; reason: string | null; plannedAt: string | null; sentAt: string | null; postUrl: string | null; attempts: number; lastError: string | null; pinned: boolean; code: string | null; clicks: number }[];
  history: Attempt[];
};
export type AlertsConfig = {
  enabled: boolean; botChannelId: number | null; chatId: string; onFailed: boolean; onAccess: boolean; onStuck: boolean; dailySummary: boolean; summaryHour: number;
};

export type Source = {
  id: number; name: string; feedUrl: string; siteUrl: string | null; channelIds: number[]; enabled: boolean; intervalMin: number; keywords: string[];
  lastCheckedAt: string | null; lastError: string | null; lastNewCount: number; createdAt: string; itemsSeen: number; queued: number; sent: number;
};
export type FeedPreview = { feedUrl: string; title: string; site: string; total: number; items: { title: string; url: string; imageUrl: string | null; publishedAt: string | null }[] };
export type Role = "super_admin" | "admin" | "team_member" | "user";
export type Me = { id: number; email: string; name?: string | null; role: Role };
export type UserRow = { hasPassword: boolean; setupLink?: string; owner: boolean; id: number; email: string; name: string | null; role: Role; status: "invited" | "active" | "disabled"; invitedBy: string | null; createdAt: string; lastLoginAt: string | null };
export type AuditRow = { id: number; at: string; actor: string; action: string; target_email: string | null; detail: string | null };
