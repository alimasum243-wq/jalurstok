import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";
import { apiFetch } from "./lib/api";
import { offlineDb } from "./lib/offlineDb";
import AuthPage from "./pages/AuthPage";
import AdminPage from "./pages/AdminPage";
import PosView from "./components/PosView";
import WarehouseView from "./components/WarehouseView";

interface MeData { user: { name: string; role: string }; location: { name: string } | null; access: { read_only: boolean }; }

export default function App() {
  const isAdminPath = window.location.pathname === "/admin" || window.location.pathname.startsWith("/admin/");
  const [session, setSession] = useState<unknown>(null);
  const [me, setMe] = useState<MeData | null>(null);
  const [tab, setTab] = useState<"POS" | "WH">("POS");

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session || isAdminPath) return;
    apiFetch<{ data: MeData }>("/api/me").then((r) => { if (r.ok) setMe(r.data.data); });
    offlineDb.offlineTxs.toArray().then(async (rows) => {
      for (const r of rows) {
        const res = await apiFetch("/api/transactions/checkout", { method: "POST", body: JSON.stringify(r.payload) });
        if (res.ok && r.id) await offlineDb.offlineTxs.delete(r.id);
      }
    });
  }, [session, isAdminPath]);

  if (isAdminPath) return <AdminPage />;
  if (!session) return <AuthPage />;

  const canWh = ["OWNER", "WAREHOUSE_ADMIN"].includes(me?.user.role || "");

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
      {tab === "POS" ? <PosView businessName="JalurStok" readOnly={Boolean(me?.access.read_only)} /> : <WarehouseView readOnly={Boolean(me?.access.read_only)} />}
    </div>
  );
}
