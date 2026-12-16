import { useState, useEffect } from "react";
import { apiFetch } from "../lib/api";
import { offlineDb } from "../lib/offlineDb";
import { openWhatsAppReceipt } from "../lib/whatsapp";

export interface Product { id: string; sku: string; name: string; base_unit: string; retail_price: number; wholesale_price?: number; wholesale_min_qty?: number; stock_qty: number | null; }
interface CartItem extends Product { qty: number; }

export default function PosView({ businessName, readOnly }: { businessName: string; readOnly: boolean }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [q, setQ] = useState("");
  const [cart, setCart] = useState<CartItem[]>([]);
  const [pay, setPay] = useState<"CASH" | "TRANSFER" | "QRIS">("CASH");
  const [phone, setPhone] = useState("");
  const [pendingCount, setPendingCount] = useState(0);

  const load = async () => {
    const res = await apiFetch<{ data: Product[] }>(`/api/products?q=${encodeURIComponent(q)}`);
    if (res.ok) setProducts(res.data.data || []);
    setPendingCount(await offlineDb.offlineTxs.count());
  };
  useEffect(() => { load(); }, [q]);

  const priceOf = (p: CartItem) => (p.wholesale_price && p.wholesale_min_qty && p.qty >= p.wholesale_min_qty) ? p.wholesale_price : p.retail_price;
  const total = cart.reduce((s, i) => s + priceOf(i) * i.qty, 0);

  const add = (p: Product) => setCart((c) => c.some((x) => x.id === p.id) ? c.map((x) => x.id === p.id ? { ...x, qty: x.qty + 1 } : x) : [...c, { ...p, qty: 1 }]);

  async function checkout() {
    if (!cart.length || readOnly) return;
    const syncId = `OFF-${Date.now()}`;
    const payload = { payment_method: pay, customer_phone: phone || null, offline_sync_id: syncId, items: cart.map((i) => ({ product_id: i.id, qty: i.qty, selling_price: priceOf(i) })) };
    const res = await apiFetch<{ data: { invoice_number: string } }>("/api/transactions/checkout", { method: "POST", body: JSON.stringify(payload) }).catch(() => ({ ok: false, status: 0, data: null }));
    if (!res.ok && res.status === 0) { await offlineDb.offlineTxs.add({ offline_sync_id: syncId, payload, created_at: new Date().toISOString() }); }
    openWhatsAppReceipt({ phone, invoice: res.data?.data?.invoice_number || syncId, businessName, items: cart.map((i) => ({ name: i.name, qty: i.qty, price: priceOf(i) })), total, payment: pay });
    setCart([]); setPhone(""); load();
  }

  return (
    <div className="grid md:grid-cols-2 gap-4">
      <div className="bg-white p-4 rounded-xl border space-y-3">
        <input placeholder="Cari SKU / Nama Barang..." value={q} onChange={(e) => setQ(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />
        <div className="divide-y max-h-96 overflow-y-auto">
          {products.map((p) => (
            <button key={p.id} onClick={() => add(p)} className="w-full py-2 text-left flex justify-between hover:bg-slate-50 px-1">
              <div><div className="font-medium text-sm">{p.name}</div><div className="text-xs text-slate-500">{p.sku} · Stok: {p.stock_qty ?? "-"} {p.base_unit}</div></div>
              <div className="text-sm font-semibold">Rp{p.retail_price.toLocaleString("id-ID")}</div>
            </button>
          ))}
        </div>
      </div>
      <div className="bg-white p-4 rounded-xl border space-y-3">
        <div className="flex justify-between items-center"><h2 className="font-bold text-sm">Keranjang Kasir</h2>{pendingCount > 0 && <span className="text-xs bg-amber-100 text-amber-800 px-2 py-0.5 rounded">{pendingCount} Antrean Offline</span>}</div>
        {cart.map((i) => <div key={i.id} className="flex justify-between text-sm"><span>{i.name} x{i.qty}</span><span>Rp{(priceOf(i) * i.qty).toLocaleString("id-ID")}</span></div>)}
        <input placeholder="No. WA Pembeli (opsional)" value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full border rounded-lg px-3 py-1.5 text-sm" />
        <div className="flex gap-2">{(["CASH", "TRANSFER", "QRIS"] as const).map((m) => <button key={m} onClick={() => setPay(m)} className={`flex-1 py-1.5 rounded text-xs font-medium border ${pay === m ? "bg-slate-900 text-white" : ""}`}>{m}</button>)}</div>
        <div className="font-bold flex justify-between pt-2 border-t"><span>Total</span><span>Rp{total.toLocaleString("id-ID")}</span></div>
        <button disabled={!cart.length || readOnly} onClick={checkout} className="w-full bg-emerald-600 disabled:bg-slate-300 text-white py-2.5 rounded-lg text-sm font-semibold">Bayar & Kirim Nota WA</button>
      </div>
    </div>
  );
}
