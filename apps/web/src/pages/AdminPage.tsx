import { Fragment, FormEvent, useCallback, useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { supabase } from "../lib/supabase";
import { apiFetch } from "../lib/api";
import { labelPlan, labelSubscription } from "../lib/labels";
import AdminInsights from "./AdminInsights";

interface AdminProfile {
  id: string;
  name: string;
  email: string;
  role: "PLATFORM_ADMIN";
}

interface TenantSubscription {
  id: string;
  plan_id: string;
  status: string;
  current_period_end: string;
  billing_cycle?: string;
  created_at?: string;
}

interface AdminTenant {
  id: string;
  business_name: string;
  phone: string | null;
  address: string | null;
  is_suspended: boolean;
  created_at: string;
  tenant_subscriptions: TenantSubscription[];
  owner: { id: string; name: string; email: string; phone: string | null } | null;
  users_count: number;
  active_users_count: number;
}

interface AdminTenantUser { id: string; name: string; email: string; role: string; is_active: boolean; }

interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
  error?: string;
}

const dateFormatter = new Intl.DateTimeFormat("id-ID", {
  dateStyle: "medium",
  timeStyle: "short"
});

export default function AdminPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword,setShowPassword]=useState(false);
  const [forgot,setForgot]=useState(false);
  const [notice,setNotice]=useState("");
  const [admin, setAdmin] = useState<AdminProfile | null>(null);
  const [tenants, setTenants] = useState<AdminTenant[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(true);
  const [tenantQuery,setTenantQuery]=useState("");
  const [expandedTenant,setExpandedTenant]=useState<string|null>(null);
  const [tenantUsers,setTenantUsers]=useState<Record<string,AdminTenantUser[]>>({});
  const [usersLoading,setUsersLoading]=useState<string|null>(null);
  const [subscriptionDrafts,setSubscriptionDrafts]=useState<Record<string,{plan_id:string;status:string;billing_cycle:string;end_date:string}>>({});
  const [subscriptionDrafts,setSubscriptionDrafts]=useState<Record<string,{plan_id:string;status:string;billing_cycle:string;end_date:string}>>({});

  const loadTenants = useCallback(async () => {
    const result = await apiFetch<ApiResponse<AdminTenant[]>>("/api/superadmin/tenants");
    if (!result.ok) {
      throw new Error(result.data?.error || result.data?.message || `Gagal memuat daftar usaha (HTTP ${result.status}).`);
    }
    setTenants(result.data.data ?? []);
  }, []);

  const verifyAdmin = useCallback(async () => {
    const result = await apiFetch<ApiResponse<AdminProfile>>("/api/superadmin/me");
    if (!result.ok) {
      await supabase.auth.signOut();
      throw new Error(result.data?.error || result.data?.message || `Gagal memeriksa hak akses Superadmin (HTTP ${result.status}).`);
    }
    setAdmin(result.data.data);
    await loadTenants();
  }, [loadTenants]);

  useEffect(() => {
    let active = true;

    async function initialize() {
      try {
        const { data } = await supabase.auth.getSession();
        if (!active) return;
        if (data.session) {
          await verifyAdmin();
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Gagal memeriksa sesi.");
      } finally {
        if (active) setChecking(false);
      }
    }

    void initialize();
    return () => {
      active = false;
    };
  }, [verifyAdmin]);

  async function handleResetRequest() {
    setLoading(true);setError("");setNotice("");
    try {const {error}=await supabase.auth.resetPasswordForEmail(email.trim(),{redirectTo:`${window.location.origin}/admin`});if(error)throw error;setNotice("Jika email terdaftar, tautan reset kata sandi akan dikirim. Periksa kotak masuk dan folder spam.");}
    catch(err){setError(err instanceof Error?`Gagal mengirim tautan reset: ${err.message}`:"Gagal mengirim tautan reset.");}
    finally{setLoading(false);}
  }

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");

    try {
      const { error: loginError } = await supabase.auth.signInWithPassword({ email, password });
      if (loginError) throw new Error("Email atau kata sandi tidak valid.");

      await verifyAdmin();
    } catch (err) {
      setAdmin(null);
      setTenants([]);
      setError(err instanceof Error ? err.message : "Login Superadmin gagal.");
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    await supabase.auth.signOut();
    setAdmin(null);
    setTenants([]);
    setPassword("");
    setError("");
  }

  async function toggleTenantUsers(tenantId: string) {
    if (expandedTenant === tenantId) { setExpandedTenant(null); return; }
    setExpandedTenant(tenantId);
    if (tenantUsers[tenantId]) return;
    setUsersLoading(tenantId);
    try {
      const result = await apiFetch<ApiResponse<AdminTenantUser[]>>(`/api/superadmin/tenants/${tenantId}/users`);
      if (!result.ok) throw new Error(result.data?.message || "Gagal memuat akun staf.");
      setTenantUsers(current => ({ ...current, [tenantId]: result.data.data ?? [] }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat akun staf.");
    } finally { setUsersLoading(null); }
  }

  async function sendPasswordReset(tenant: AdminTenant) {
    setLoading(true);setError("");
    try {
      const result = await apiFetch<ApiResponse<unknown>>(`/api/superadmin/tenants/${tenant.id}/password-reset`, { method: "POST" });
      if (!result.ok) throw new Error(result.data?.message || "Gagal meminta reset kata sandi.");
      setNotice("Permintaan reset kata sandi telah diproses untuk email pemilik usaha.");
    } catch (err) { setError(err instanceof Error ? err.message : "Gagal meminta reset kata sandi."); }
    finally { setLoading(false); }
  }

  async function toggleSuspend(tenant: AdminTenant) {
    setLoading(true);
    setError("");

    try {
      const result = await apiFetch<ApiResponse<Pick<AdminTenant, "id" | "business_name" | "is_suspended">>>(
        `/api/superadmin/tenants/${tenant.id}/suspend`,
        {
          method: "PATCH",
          body: JSON.stringify({ is_suspended: !tenant.is_suspended })
        }
      );

      if (!result.ok) throw new Error(result.data?.message || "Gagal mengubah status usaha.");

      setTenants((current) => current.map((item) =>
        item.id === tenant.id ? { ...item, is_suspended: result.data.data.is_suspended } : item
      ));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengubah status usaha.");
    } finally {
      setLoading(false);
    }
  }

  async function saveSubscription(tenant: AdminTenant, extra: { extend_days?: number; current_period_end?: string } = {}) {
    const subscription = tenant.tenant_subscriptions?.[0];
    const draft = subscriptionDrafts[tenant.id] ?? {
      plan_id: subscription?.plan_id ?? "STARTER",
      status: subscription?.status ?? "TRIALING",
      billing_cycle: subscription?.billing_cycle ?? "MONTHLY",
      end_date: subscription?.current_period_end ? new Date(subscription.current_period_end).toISOString().slice(0,10) : ""
    };
    setLoading(true); setError(""); setNotice("");
    try {
      const result = await apiFetch<ApiResponse<TenantSubscription>>(`/api/superadmin/tenants/${tenant.id}/subscription`, {
        method: "PATCH",
        body: JSON.stringify({ plan_id: draft.plan_id, status: draft.status, billing_cycle: draft.billing_cycle, ...extra })
      });
      if (!result.ok) throw new Error(result.data?.message || "Gagal memperbarui langganan.");
      setTenants(current => current.map(item => item.id === tenant.id ? { ...item, tenant_subscriptions: [result.data.data] } : item));
      setNotice("Paket dan masa aktif " + tenant.business_name + " berhasil diperbarui.");
    } catch (err) { setError(err instanceof Error ? err.message : "Gagal memperbarui langganan."); }
    finally { setLoading(false); }
  }

  async function saveSubscription(tenant: AdminTenant, extra: { extend_days?: number; current_period_end?: string } = {}) {
    const subscription = tenant.tenant_subscriptions?.[0];
    const draft = subscriptionDrafts[tenant.id] ?? {
      plan_id: subscription?.plan_id ?? "STARTER",
      status: subscription?.status ?? "TRIALING",
      billing_cycle: subscription?.billing_cycle ?? "MONTHLY",
      end_date: subscription?.current_period_end ? new Date(subscription.current_period_end).toISOString().slice(0,10) : ""
    };
    setLoading(true); setError(""); setNotice("");
    try {
      const result = await apiFetch<ApiResponse<TenantSubscription>>(`/api/superadmin/tenants/${tenant.id}/subscription`, {
        method: "PATCH",
        body: JSON.stringify({ plan_id: draft.plan_id, status: draft.status, billing_cycle: draft.billing_cycle, ...extra })
      });
      if (!result.ok) throw new Error(result.data?.message || "Gagal memperbarui langganan.");
      setTenants(current => current.map(item => item.id === tenant.id ? { ...item, tenant_subscriptions: [result.data.data] } : item));
      setNotice("Paket dan masa aktif " + tenant.business_name + " berhasil diperbarui.");
    } catch (err) { setError(err instanceof Error ? err.message : "Gagal memperbarui langganan."); }
    finally { setLoading(false); }
  }

  if (checking) {
    return <main className="min-h-screen grid place-items-center bg-slate-100 p-4"><p className="text-sm text-slate-600">Memeriksa sesi Superadmin...</p></main>;
  }

  if (!admin) {
    return (
      <main className="min-h-screen grid place-items-center bg-slate-100 p-4">
        <form onSubmit={handleLogin} className="w-full max-w-sm space-y-4 rounded-2xl border bg-white p-6 shadow-sm">
          <div>
            <img src="/logo/jalurstok-logo-tagline.svg" alt="JalurStok — Satu Aplikasi untuk Usaha Anda" className="mb-4 h-auto w-full max-w-[260px]"/>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-700">JalurStok Control Panel</p>
            <h1 className="mt-2 text-2xl font-bold text-slate-900">Login Superadmin</h1>
            <p className="mt-1 text-sm text-slate-500">Gunakan akun administrator platform yang telah didaftarkan.</p>
          </div>
          <label className="block space-y-1">
            <span className="text-sm font-medium text-slate-700">Email</span>
            <input
              autoComplete="username"
              required
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="w-full rounded-lg border px-3 py-2.5 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
              placeholder="admin@jalurstok.my.id"
            />
          </label>
          {!forgot&&<label className="block space-y-1">
            <span className="text-sm font-medium text-slate-700">Kata sandi</span>
            <span className="relative block"><input autoComplete="current-password" required minLength={6} type={showPassword?"text":"password"} value={password} onChange={(event)=>setPassword(event.target.value)} className="w-full rounded-lg border px-3 py-2.5 pr-12 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100" placeholder="Kata sandi akun"/><button type="button" aria-label={showPassword?"Sembunyikan kata sandi":"Tampilkan kata sandi"} onClick={()=>setShowPassword(v=>!v)} className="absolute inset-y-0 right-3 text-slate-500">{showPassword?<EyeOff size={18}/>:<Eye size={18}/>}</button></span>
          </label>}
          {!forgot&&<button type="button" onClick={()=>{setForgot(true);setError("");}} className="text-sm font-semibold text-blue-800 underline">Lupa kata sandi?</button>}
          {forgot&&<button type="button" disabled={loading||!email.trim()} onClick={()=>void handleResetRequest()} className="w-full rounded-lg border border-blue-200 py-2.5 text-sm font-semibold text-blue-800 disabled:opacity-50">{loading?"Mengirim...":"Kirim tautan reset kata sandi"}</button>}
          {notice&&<p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p>}
          {forgot&&<button type="button" onClick={()=>{setForgot(false);setNotice("");setError("");}} className="w-full text-xs text-slate-600 underline">Kembali ke login Superadmin</button>}
          {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          {!forgot&&<button disabled={loading} className="w-full rounded-lg bg-slate-900 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60">{loading ? "Memeriksa akses..." : "Masuk sebagai Superadmin"}</button>}
          <a href="/" className="block text-center text-xs text-slate-500 underline">Kembali ke aplikasi usaha</a>
        </form>
      </main>
    );
  }

  const activeCount = tenants.filter((tenant) => !tenant.is_suspended).length;
  const suspendedCount = tenants.length - activeCount;
  const visibleTenants=tenants.filter((tenant)=>tenant.business_name.toLocaleLowerCase("id-ID").includes(tenantQuery.toLocaleLowerCase("id-ID")));

  return (
    <main className="min-h-screen bg-slate-100">
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-700">JalurStok</p>
            <h1 className="text-xl font-bold text-slate-900">Control Panel</h1>
            <p className="text-xs text-slate-500">{admin.name} · {admin.email}</p>
          </div>
          <button onClick={handleLogout} className="rounded-lg border px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Keluar</button>
        </div>
      </header>

      <section className="mx-auto max-w-6xl space-y-5 px-4 py-6">
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

        <div className="grid gap-3 sm:grid-cols-3">
          <article className="rounded-xl border bg-white p-4">
            <p className="text-sm text-slate-500">Total usaha</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">{tenants.length}</p>
          </article>
          <article className="rounded-xl border bg-white p-4">
            <p className="text-sm text-slate-500">Usaha aktif</p>
            <p className="mt-1 text-2xl font-bold text-emerald-700">{activeCount}</p>
          </article>
          <article className="rounded-xl border bg-white p-4">
            <p className="text-sm text-slate-500">Usaha ditangguhkan</p>
            <p className="mt-1 text-2xl font-bold text-red-700">{suspendedCount}</p>
          </article>
        </div>

        <AdminInsights/>

        <section className="overflow-hidden rounded-xl border bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <div>
              <h2 className="font-semibold text-slate-900">Manajemen usaha</h2>
              <p className="text-xs text-slate-500">Daftar tenant dan status langganan.</p>
            </div>
            <button disabled={loading} onClick={() => void loadTenants().catch((err) => setError(err.message))} className="rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-50">Muat ulang</button>
          </div>
          <div className="border-b p-4"><label className="block space-y-1"><span className="text-xs font-semibold text-slate-600">Cari nama usaha</span><input value={tenantQuery} onChange={e=>setTenantQuery(e.target.value)} className="w-full max-w-md rounded-lg border px-3 py-2 text-sm"/></label></div>
          {visibleTenants.length === 0 ? (
            <p className="p-6 text-center text-sm text-slate-500">Belum ada usaha terdaftar.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1250px] text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Nama usaha</th>
                    <th className="px-4 py-3 font-semibold">Kontak pemilik</th>
                    <th className="px-4 py-3 font-semibold">Paket</th>
                    <th className="px-4 py-3 font-semibold">Status langganan</th>
                    <th className="px-4 py-3 font-semibold">Berakhir</th>
                    <th className="px-4 py-3 font-semibold">Pengguna</th>
                    <th className="px-4 py-3 font-semibold">Akses</th>
                    <th className="px-4 py-3 font-semibold">Kelola Langganan</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {visibleTenants.map((tenant) => {
                    const subscription = tenant.tenant_subscriptions?.[0];
                    const draft = subscriptionDrafts[tenant.id] ?? { plan_id: subscription?.plan_id ?? "STARTER", status: subscription?.status ?? "TRIALING", billing_cycle: subscription?.billing_cycle ?? "MONTHLY", end_date: subscription?.current_period_end ? new Date(subscription.current_period_end).toISOString().slice(0,10) : "" };
                    return (
                      <Fragment key={tenant.id}>
                      <tr>
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-900">{tenant.business_name}</p>
                          <p className="text-xs text-slate-500">{tenant.phone || "Nomor telepon belum diisi"}</p>
                          
                        </td>
                        <td className="px-4 py-3 text-slate-700">{tenant.owner?.name || "-"}<br/><span className="text-xs text-slate-500">{tenant.owner?.email || "Email pemilik belum tersedia"}</span><br/><button disabled={loading || !tenant.owner?.email} onClick={() => void sendPasswordReset(tenant)} className="mt-1 text-xs font-semibold text-blue-800 underline disabled:opacity-40">Kirim reset kata sandi</button></td>
                        <td className="px-4 py-3 text-slate-700">{labelPlan(subscription?.plan_id)}</td>
                        <td className="px-4 py-3 text-slate-700">{subscription?.status ? labelSubscription(subscription.status) : "Belum ada langganan"}</td>
                        <td className="px-4 py-3 text-slate-600">
                          {subscription?.current_period_end ? dateFormatter.format(new Date(subscription.current_period_end)) : "-"}
                        </td>
                        <td className="px-4 py-3 text-slate-700"><p>{tenant.users_count} total · {tenant.active_users_count} aktif</p><button onClick={() => void toggleTenantUsers(tenant.id)} className="mt-1 text-xs font-semibold text-blue-800 underline">{expandedTenant === tenant.id ? "Tutup daftar akun" : "Lihat akun staf"}</button></td>
                        <td className="px-4 py-3">
                          <button
                            disabled={loading}
                            onClick={() => void toggleSuspend(tenant)}
                            className={`rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-50 ${tenant.is_suspended ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}
                          >
                            {tenant.is_suspended ? "Aktifkan" : "Tangguhkan"}
                          </button>
                        </td>
                      
                        <td className="min-w-[340px] space-y-2 px-4 py-3">
                          <div className="grid grid-cols-2 gap-2">
                            <label className="space-y-1 text-[11px] font-semibold text-slate-600">Paket<select value={draft.plan_id} onChange={e=>setSubscriptionDrafts(v=>({...v,[tenant.id]:{...draft,plan_id:e.target.value}}))} className="min-h-11 w-full rounded-xl border px-2 text-xs"><option value="STARTER">Starter</option><option value="SALES_PRO">Sales Pro</option><option value="WHOLESALE">Wholesale</option></select></label>
                            <label className="space-y-1 text-[11px] font-semibold text-slate-600">Status<select value={draft.status} onChange={e=>setSubscriptionDrafts(v=>({...v,[tenant.id]:{...draft,status:e.target.value}}))} className="min-h-11 w-full rounded-xl border px-2 text-xs"><option value="TRIALING">Trial</option><option value="ACTIVE">Aktif</option><option value="PAST_DUE">Tertunggak</option><option value="CANCELED">Dibatalkan</option></select></label>
                          </div>
                          <label className="block space-y-1 text-[11px] font-semibold text-slate-600">Siklus tagihan<select value={draft.billing_cycle} onChange={e=>setSubscriptionDrafts(v=>({...v,[tenant.id]:{...draft,billing_cycle:e.target.value}}))} className="min-h-11 w-full rounded-xl border px-2 text-xs"><option value="MONTHLY">Bulanan</option><option value="YEARLY">Tahunan</option></select></label>
                          <button type="button" disabled={loading} onClick={()=>void saveSubscription(tenant)} className="min-h-11 w-full rounded-xl bg-[#102b5c] px-3 text-xs font-semibold text-white disabled:opacity-50">Simpan Paket & Status</button>
                          <div className="grid grid-cols-3 gap-1"><button type="button" disabled={loading} onClick={()=>void saveSubscription(tenant,{extend_days:14})} className="min-h-10 rounded-lg border px-2 text-[11px] font-semibold">+14 hari</button><button type="button" disabled={loading} onClick={()=>void saveSubscription(tenant,{extend_days:30})} className="min-h-10 rounded-lg border px-2 text-[11px] font-semibold">+30 hari</button><button type="button" disabled={loading} onClick={()=>void saveSubscription(tenant,{extend_days:365})} className="min-h-10 rounded-lg border px-2 text-[11px] font-semibold">+365 hari</button></div>
                          <div className="flex gap-1"><input aria-label={"Tanggal berakhir "+tenant.business_name} type="date" value={draft.end_date} onChange={e=>setSubscriptionDrafts(v=>({...v,[tenant.id]:{...draft,end_date:e.target.value}}))} className="min-h-11 min-w-0 flex-1 rounded-xl border px-2 text-xs"/><button type="button" disabled={loading||!draft.end_date} onClick={()=>void saveSubscription(tenant,{current_period_end:new Date(draft.end_date+"T23:59:59.999Z").toISOString()})} className="min-h-11 rounded-xl border px-3 text-xs font-semibold disabled:opacity-40">Atur</button></div>
                        </td>
                      </tr>
                      {expandedTenant === tenant.id && <tr><td colSpan={8} className="bg-slate-50 px-4 py-3">{usersLoading === tenant.id ? <p className="text-xs text-slate-500">Memuat akun...</p> : <div className="grid gap-2 sm:grid-cols-2">{(tenantUsers[tenant.id] ?? []).map(account => <div key={account.id} className="rounded-lg border bg-white p-3"><p className="text-sm font-semibold">{account.name}</p><p className="text-xs text-slate-600">{account.email}</p><p className="text-xs text-slate-500">{account.role} · {account.is_active ? "Aktif" : "Nonaktif"}</p></div>)}</div>}</td></tr>}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </section>
    </main>
  );
}
