export class AuthError extends Error {}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch("/api" + path, {
    method: opts.method || (opts.body ? "POST" : "GET"),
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
export const fmt = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString([], { dateStyle: "short", timeStyle: "short" }) : "";

/** Download a CSV (or any file) from an authenticated API path. */
export async function download(path: string, filename: string) {
  const res = await fetch("/api" + path);
  if (res.status === 401) { window.dispatchEvent(new CustomEvent("gs:auth", { detail: { reason: "unauthorized" } })); throw new AuthError("Sign in required"); }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}
