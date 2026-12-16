import { supabase } from "./supabase";

export const API_URL = import.meta.env.VITE_API_URL || "http://localhost:8788";

export async function apiFetch<T = unknown>(path: string, opts: RequestInit = {}): Promise<{ ok: boolean; status: number; data: T }> {
  const { data: { session } } = await supabase.auth.getSession();
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(opts.headers as Record<string, string>) };
  if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;

  const res = await fetch(`${API_URL}${path}`, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}
