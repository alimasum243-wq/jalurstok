import { supabase } from "./supabase";

const isLocalhost = typeof window !== "undefined" && ["localhost", "127.0.0.1"].includes(window.location.hostname);
export const API_URL = (
  import.meta.env.VITE_API_URL ||
  (isLocalhost ? "http://localhost:8787" : "https://jalurstok-api.jalurstok.workers.dev")
).replace(/\/+$/, "");

export async function apiFetch<T = unknown>(path: string, opts: RequestInit = {}): Promise<{ ok: boolean; status: number; data: T }> {
  const { data: { session } } = await supabase.auth.getSession();
  const isFormData = typeof FormData !== "undefined" && opts.body instanceof FormData;
  const headers: Record<string, string> = { ...(isFormData ? {} : { "Content-Type": "application/json" }), ...(opts.headers as Record<string, string>) };
  if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;

  const res = await fetch(`${API_URL}${path}`, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}
