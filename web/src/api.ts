export class AuthError extends Error {}

export const API_BASE = `${process.env.REACT_APP_BACKEND_URL}/api`;

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(API_BASE + path, {
    method: opts.method || (opts.body ? "POST" : "GET"),
    credentials: "include",
    headers: { "content-type": "application/json" }, // signed-in state is the session cookie the server set
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401) {
    window.dispatchEvent(new CustomEvent("gs:auth", { detail: { reason: "unauthorized" } })); // session ended: back to the sign-in screen
    throw new AuthError("Sign in required");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data as T;
}
// Times show in the workspace timezone from Settings (set by applySettings), matching Calendar and Reports.
const TZ: { value?: string } = {};
export const setTimeZone = (tz: string) => { TZ.value = tz; };
export const fmt = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString([], { dateStyle: "short", timeStyle: "short", timeZone: TZ.value }) : "";

/** Download a CSV (or any file) from an authenticated API path. */
export async function download(path: string, filename: string) {
  const res = await fetch(API_BASE + path, { credentials: "include" });
  if (res.status === 401) { window.dispatchEvent(new CustomEvent("gs:auth", { detail: { reason: "unauthorized" } })); throw new AuthError("Sign in required"); }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}

/** Resolve a brand logo path from the server ("/api/..." lives on the backend host). */
export const assetUrl = (p: string) => (p.startsWith("/api/") ? `${process.env.REACT_APP_BACKEND_URL}${p}` : p);
