import { useCallback, useEffect, useRef, useState } from "react";
import { supabase, supabaseConfigError } from "./lib/supabase";
import { apiFetch } from "./lib/api";
import { offlineDb, type OfflineTx } from "./lib/offlineDb";
import AuthPage from "./pages/AuthPage";
import AdminPage from "./pages/AdminPage";
import PosView from "./components/PosView";
import WarehouseView from "./components/WarehouseView";

interface MeData {
  user: { name: string; role: string };
  tenant: { id: string; business_name: string };
  location: { name: string } | null;
  access: { read_only: boolean };
}

interface ApiResponse { message?: string; }

export default function App() {
  const isAdminPath = window.location.pathname === "/admin" || window.location.pathname.startsWith("/admin/");
  const [session, setSession] = useState<unknown>(null);
  const [me, setMe] = useState<MeData | null>(null);
  const [tab, setTab] = useState<"POS" | "WH">("POS");
  const [offlineRows, setOfflineRows] = useState<OfflineTx[]>([]);
  const [syncBusy, setSyncBusy] = useState(false);
  const syncingRef = useRef(false);

  const refreshOfflineRows = useCallback(async () => {
    setOfflineRows(await offlineDb.offlineTxs.orderBy("created_at").toArray());
  }, []);

  const syncOfflineQueue = useCallback(async () => {
    if (!session || !navigator.onLine || syncingRef.current) return;
    syncingRef.current = true;
    setSyncBusy(true);
    try {
      const pending = await offlineDb.offlineTxs.where("status").equals("PENDING").sortBy("created_at");
      for (const row of pending) {
        if (!row.id) continue;
        try {
          const res = await apiFetch<ApiResponse>("/api/transactions/checkout", {
            method: "POST",
            body: JSON.stringify(row.payload)
          });
          if (res.ok) {
            await offlineDb.offlineTxs.delete(row.id);
          } else if ([400, 403, 423].includes(res.status)) {
            await offlineDb.offlineTxs.update(row.id, {
              status: "FAILED",
              error_message: res.data.message || `Transaksi ditolak server (HTTP ${res.status}).`
            });
          } else if (res.status === 0) {
            break;
          }
        } catch {
          break;
        }
      }
    } finally {
      syncingRef.current = false;
      setSyncBusy(false);
      await refreshOfflineRows();
    }
  }, [session, refreshOfflineRows]);

  useEffect(() => {
    if (supabaseConfigError) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, currentSession) => setSession(currentSession));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session || isAdminPath) return;
    apiFetch<{ data: MeData }>("/api/me").then((response) => {
      if (response.ok) setMe(response.data.data);
    }).catch(() => undefined);
    void refreshOfflineRows();
    if (navigator.onLine) void syncOfflineQueue();
    const handleOnline = () => { void syncOfflineQueue(); };
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [session, isAdminPath, refreshOfflineRows, syncOfflineQueue]);

  if (supabaseConfigError) {
    return <main className="min-h-screen flex items-center justify-center p-6"><div role="alert" className="max-w-lg rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900">{supabaseConfigError}</div></main>;
  }
  if (isAdminPath) return <AdminPage />;
  if (!session) return <AuthPage />;

  const canWh = ["OWNER", "WAREHOUSE_ADMIN"].includes(me?.user.role || "");
  const pendingCount = offlineRows.filter((row) => row.status === "PENDING").length;
  const failedRows = offlineRows.filter((row) => row.status === "FAILED");

  return (
    <div className="min-h-screen max-w-5xl mx-auto p-4 space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-2 bg-white p-3 rounded-xl border">
        <div><div className="font-bold">JalurStok</div><div className="text-xs text-slate-500">{me?.user.name} ({me?.user.role}) · {me?.location?.name || "Pusat"}</div></div>
        <div className="flex gap-2">
          <button onClick={() => setTab("POS")} className={`px-3 py-1.5 rounded text-xs font-medium ${tab === "POS" ? "bg-slate-900 text-white" : "border"}`}>Kasir / Sales</button>
          {canWh && <button onClick={() => setTab("WH")} className={`px-3 py-1.5 rounded text-xs font-medium ${tab === "WH" ? "bg-slate-900 text-white" : "border"}`}>Gudang & Produk</button>}
          <button onClick={() => supabase.auth.signOut()} className="px-3 py-1.5 rounded text-xs text-red-600 border">Keluar</button>
        </div>
      </header>
      {me?.access.read_only && <div className="bg-red-50 border border-red-200 text-red-700 text-xs p-3 rounded-xl">Masa aktif habis — akun dalam mode Read-Only.</div>}
      {(pendingCount > 0 || failedRows.length > 0) && (
        <section className="rounded-xl border bg-white p-3 space-y-2" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-semibold">Antrean Sinkronisasi: {pendingCount} menunggu · {failedRows.length} gagal</div>
            <button type="button" onClick={() => void syncOfflineQueue()} disabled={syncBusy || !navigator.onLine || pendingCount === 0} className="rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{syncBusy ? "Menyinkronkan..." : "Sinkronkan Sekarang"}</button>
          </div>
          {failedRows.map((row) => (
            <div key={row.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg bg-red-50 p-2 text-xs text-red-800">
              <div><strong>{row.offline_sync_id}</strong><p>{row.error_message || "Transaksi ditolak server."}</p></div>
              <button type="button" onClick={async () => { if (row.id) await offlineDb.offlineTxs.delete(row.id); await refreshOfflineRows(); }} className="rounded border border-red-300 px-2 py-1">Hapus antrean</button>
            </div>
          ))}
        </section>
      )}
      {tab === "POS" ? <PosView businessName={me?.tenant?.business_name || "Usaha"} readOnly={Boolean(me?.access.read_only)} /> : <WarehouseView readOnly={Boolean(me?.access.read_only)} />}
    </div>
  );
}
