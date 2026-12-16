import { useState, useEffect } from "react";
import { apiFetch } from "../lib/api";
import { offlineDb, type CachedProduct } from "../lib/offlineDb";
import { openWhatsAppReceipt } from "../lib/whatsapp";

export interface Product extends CachedProduct {}
interface CartItem extends Product { qty: number; }

interface ApiResponse<T> {
  success?: boolean;
  message?: string;
  data?: T;
}

const formatRupiah = (value: number) => `Rp${value.toLocaleString("id-ID")}`;

export default function PosView({ businessName, readOnly }: { businessName: string; readOnly: boolean }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [q, setQ] = useState("");
  const [cart, setCart] = useState<CartItem[]>([]);
  const [pay, setPay] = useState<"CASH" | "TRANSFER" | "QRIS">("CASH");
  const [phone, setPhone] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [cashReceived, setCashReceived] = useState("");
  const [pendingCount, setPendingCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: "error" | "success" | "info"; text: string } | null>(null);

  const loadProducts = async () => {
    let catalog: Product[] | null = null;
    if (navigator.onLine) {
      try {
        const res = await apiFetch<ApiResponse<Product[]>>("/api/products");
        if (res.ok) {
          catalog = res.data.data ?? [];
          await offlineDb.products.bulkPut(catalog);
        } else if (res.status !== 0) {
          setMessage({ type: "error", text: res.data.message || "Gagal memuat katalog produk." });
        }
      } catch {
        catalog = null;
      }
    }
    if (!catalog) {
      catalog = await offlineDb.products.toArray();
      if (catalog.length) setMessage({ type: "info", text: "Koneksi tidak tersedia. Menggunakan katalog produk tersimpan." });
    }
    const term = q.trim().toLocaleLowerCase("id-ID");
    setProducts(term
      ? catalog.filter((p) => [p.name, p.sku].some((v) => v.toLocaleLowerCase("id-ID").includes(term)))
      : catalog);
    setPendingCount(await offlineDb.offlineTxs.where("status").equals("PENDING").count());
  };

  useEffect(() => { void loadProducts(); }, [q]);

  const priceOf = (p: CartItem) =>
    p.wholesale_price && p.wholesale_min_qty && p.qty >= p.wholesale_min_qty
      ? p.wholesale_price
      : p.retail_price;
  const total = cart.reduce((sum, item) => sum + priceOf(item) * item.qty, 0);
  const received = Number(cashReceived) || 0;
  const change = Math.max(0, received - total);

  const add = (product: Product) => {
    setMessage(null);
    const existing = cart.find((item) => item.id === product.id);
    const nextQty = (existing?.qty ?? 0) + 1;
    if (navigator.onLine && product.stock_qty !== null && nextQty > product.stock_qty) {
      setMessage({ type: "error", text: `Stok ${product.name} hanya tersedia ${product.stock_qty} ${product.base_unit}.` });
      return;
    }
    setCart((current) => existing
      ? current.map((item) => item.id === product.id ? { ...item, qty: nextQty } : item)
      : [...current, { ...product, qty: 1 }]);
  };

  const updateQty = (item: CartItem, qty: number) => {
    if (qty <= 0) {
      setCart((current) => current.filter((row) => row.id !== item.id));
      return;
    }
    if (navigator.onLine && item.stock_qty !== null && qty > item.stock_qty) {
      setMessage({ type: "error", text: `Stok ${item.name} hanya tersedia ${item.stock_qty} ${item.base_unit}.` });
      return;
    }
    setCart((current) => current.map((row) => row.id === item.id ? { ...row, qty } : row));
  };

  async function checkout() {
    if (!cart.length || readOnly || busy) return;
    if (pay === "CASH" && received < total) {
      setMessage({ type: "error", text: "Uang diterima belum mencukupi total belanja." });
      return;
    }

    setBusy(true);
    setMessage(null);
    const syncId = `OFF-${crypto.randomUUID()}`;
    const payload = {
      payment_method: pay,
      customer_name: customerName.trim() || null,
      customer_phone: phone.trim() || null,
      offline_sync_id: syncId,
      items: cart.map((item) => ({ product_id: item.id, qty: item.qty, selling_price: priceOf(item) }))
    };
    const receiptItems = cart.map((item) => ({ name: item.name, qty: item.qty, price: priceOf(item) }));
    const checkoutTotal = total;

    try {
      const res = await apiFetch<ApiResponse<{ invoice_number: string }>>(
        "/api/transactions/checkout",
        { method: "POST", body: JSON.stringify(payload) }
      );

      if (res.ok) {
        openWhatsAppReceipt({
          phone,
          invoice: res.data.data?.invoice_number || syncId,
          businessName,
          items: receiptItems,
          total: checkoutTotal,
          payment: pay
        });
        setCart([]);
        setPhone("");
        setCustomerName("");
        setCashReceived("");
        setMessage({ type: "success", text: "Transaksi berhasil disimpan." });
        await loadProducts();
        return;
      }

      if (res.status === 0 || !navigator.onLine) {
        await offlineDb.offlineTxs.add({
          offline_sync_id: syncId,
          payload,
          created_at: new Date().toISOString(),
          status: "PENDING"
        });
        openWhatsAppReceipt({
          phone,
          invoice: syncId,
          businessName,
          items: receiptItems,
          total: checkoutTotal,
          payment: pay,
          pendingSync: true
        });
        setCart([]);
        setPhone("");
        setCustomerName("");
        setCashReceived("");
        setMessage({ type: "info", text: "Transaksi disimpan di perangkat dan menunggu sinkronisasi saat koneksi pulih." });
        setPendingCount(await offlineDb.offlineTxs.where("status").equals("PENDING").count());
        return;
      }

      setMessage({
        type: "error",
        text: res.data.message || `Transaksi ditolak server (HTTP ${res.status}). Keranjang tidak diubah.`
      });
    } catch {
      if (!navigator.onLine) {
        await offlineDb.offlineTxs.add({
          offline_sync_id: syncId,
          payload,
          created_at: new Date().toISOString(),
          status: "PENDING"
        });
        openWhatsAppReceipt({
          phone,
          invoice: syncId,
          businessName,
          items: receiptItems,
          total: checkoutTotal,
          payment: pay,
          pendingSync: true
        });
        setCart([]);
        setPhone("");
        setCustomerName("");
        setCashReceived("");
        setMessage({ type: "info", text: "Transaksi disimpan di perangkat dan menunggu sinkronisasi saat koneksi pulih." });
        setPendingCount(await offlineDb.offlineTxs.where("status").equals("PENDING").count());
      } else {
        setMessage({ type: "error", text: "Koneksi bermasalah. Keranjang tetap tersimpan; silakan coba kembali." });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid md:grid-cols-2 gap-4">
      <div className="bg-white p-4 rounded-xl border space-y-3">
        <input aria-label="Cari produk" placeholder="Cari SKU / Nama Barang..." value={q} onChange={(e) => setQ(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />
        <div className="divide-y max-h-96 overflow-y-auto">
          {products.map((p) => (
            <button key={p.id} type="button" onClick={() => add(p)} disabled={navigator.onLine && p.stock_qty === 0} className="w-full py-2 text-left flex justify-between hover:bg-slate-50 px-1 disabled:opacity-50">
              <div><div className="font-medium text-sm">{p.name}</div><div className="text-xs text-slate-500">{p.sku} · Stok: {p.stock_qty ?? "-"} {p.base_unit}</div></div>
              <div className="text-sm font-semibold">{formatRupiah(p.retail_price)}</div>
            </button>
          ))}
          {!products.length && <p className="py-4 text-sm text-slate-500">Produk tidak ditemukan di katalog maupun cache.</p>}
        </div>
      </div>
      <div className="bg-white p-4 rounded-xl border space-y-3">
        <div className="flex justify-between items-center"><h2 className="font-bold text-sm">Keranjang Kasir</h2>{pendingCount > 0 && <span className="text-xs bg-amber-100 text-amber-800 px-2 py-0.5 rounded">{pendingCount} Antrean Offline</span>}</div>
        {cart.map((item) => (
          <div key={item.id} className="flex items-center justify-between gap-2 text-sm">
            <div className="min-w-0 flex-1"><div className="font-medium truncate">{item.name}</div><div className="text-xs text-slate-500">{formatRupiah(priceOf(item) * item.qty)}</div></div>
            <div className="flex items-center gap-1">
              <button type="button" aria-label={`Kurangi ${item.name}`} onClick={() => updateQty(item, item.qty - 1)} className="border rounded px-2 py-1">−</button>
              <span className="min-w-6 text-center">{item.qty}</span>
              <button type="button" aria-label={`Tambah ${item.name}`} onClick={() => updateQty(item, item.qty + 1)} className="border rounded px-2 py-1">+</button>
              <button type="button" aria-label={`Hapus ${item.name}`} onClick={() => updateQty(item, 0)} className="text-red-600 px-1">Hapus</button>
            </div>
          </div>
        ))}
        <input aria-label="Nama Pembeli" placeholder="Nama Pembeli (opsional)" value={customerName} onChange={(e) => setCustomerName(e.target.value)} className="w-full border rounded-lg px-3 py-1.5 text-sm" />
        <input aria-label="Nomor WhatsApp Pembeli" placeholder="No. WA Pembeli (opsional)" value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full border rounded-lg px-3 py-1.5 text-sm" />
        <div className="flex gap-2">{(["CASH", "TRANSFER", "QRIS"] as const).map((method) => <button type="button" key={method} onClick={() => setPay(method)} className={`flex-1 py-1.5 rounded text-xs font-medium border ${pay === method ? "bg-slate-900 text-white" : ""}`}>{method}</button>)}</div>
        <div className="font-bold flex justify-between pt-2 border-t"><span>Total</span><span>{formatRupiah(total)}</span></div>
        {pay === "CASH" && (
          <div className="rounded-lg bg-slate-50 p-3 space-y-2">
            <label className="block text-xs font-medium" htmlFor="cash-received">Uang Diterima</label>
            <input id="cash-received" type="number" min={0} step={1} value={cashReceived} onChange={(e) => setCashReceived(e.target.value)} placeholder="Masukkan nominal uang" className="w-full border rounded-lg px-3 py-2 text-sm" />
            <div className="flex justify-between text-sm"><span>Kembalian</span><strong>{formatRupiah(change)}</strong></div>
            {received > 0 && received < total && <p className="text-xs text-red-600">Uang diterima kurang {formatRupiah(total - received)}.</p>}
          </div>
        )}
        {message && <div role="status" aria-live="polite" className={`rounded-lg p-3 text-xs ${message.type === "error" ? "bg-red-50 text-red-700" : message.type === "success" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>{message.text}</div>}
        <button disabled={!cart.length || readOnly || busy || (pay === "CASH" && received < total)} onClick={checkout} className="w-full bg-emerald-600 disabled:bg-slate-300 text-white py-2.5 rounded-lg text-sm font-semibold">{busy ? "Memproses..." : "Bayar & Kirim Nota WA"}</button>
      </div>
    </div>
  );
}
