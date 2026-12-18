import { supabase } from "./supabase";

const isLocalhost = typeof window !== "undefined" && ["localhost", "127.0.0.1"].includes(window.location.hostname);
export const API_URL = (
  import.meta.env.VITE_API_URL ||
  (isLocalhost ? "http://localhost:8787" : "https://jalurstok-api.jalurstok.workers.dev")
).replace(/\/+$/, "");

const API_TIMEOUT_MS = 20_000;

export async function apiFetch<T = unknown>(path: string, opts: RequestInit = {}): Promise<{ ok: boolean; status: number; data: T }> {
  const { data: { session } } = await supabase.auth.getSession();
  const isFormData = typeof FormData !== "undefined" && opts.body instanceof FormData;
  const headers: Record<string, string> = { ...(isFormData ? {} : { "Content-Type": "application/json" }), ...(opts.headers as Record<string, string>) };
  if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(new Error("API_TIMEOUT")), API_TIMEOUT_MS);
  const forwardAbort = () => controller.abort(opts.signal?.reason);
  if (opts.signal?.aborted) forwardAbort();
  else opts.signal?.addEventListener("abort", forwardAbort, { once: true });

  try {
    const res = await fetch(`${API_URL}${path}`, { ...opts, headers, signal: controller.signal });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch (error) {
    if (controller.signal.reason instanceof Error && controller.signal.reason.message === "API_TIMEOUT") {
      throw new Error("Server terlalu lama merespons (lebih dari 20 detik). Periksa koneksi atau layanan API, lalu coba muat ulang data.");
    }
    if (error instanceof DOMException && error.name === "AbortError") throw new Error("Permintaan dibatalkan.");
    throw error;
  } finally {
    window.clearTimeout(timeout);
    opts.signal?.removeEventListener("abort", forwardAbort);
  }
}
