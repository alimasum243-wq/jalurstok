import { useState, useEffect } from "react";
import { apiFetch } from "../lib/api";
import type { Product } from "./PosView";

export default function WarehouseView({ readOnly }: { readOnly: boolean }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [locs, setLocs] = useState<{ id: string; name: string; type: string; is_locked: boolean }[]>([]);
  const [sku, setSku] = useState(""); const [name, setName] = useState("");
  const [cost, setCost] = useState(""); const [price, setPrice] = useState("");
  const [inProd, setInProd] = useState(""); const [inLoc, setInLoc] = useState(""); const [inQty, setInQty] = useState("1");

  const load = async () => {
    const [p, l] = await Promise.all([apiFetch<{ data: Product[] }>("/api/products"), apiFetch<{ data: typeof locs }>("/api/locations")]);
    if (p.ok) setProducts(p.data.data || []);
    if (l.ok) { setLocs(l.data.data || []); if (!inLoc && l.data.data?.[0]) setInLoc(l.data.data[0].id); }
  };
  useEffect(() => { load(); }, []);

  async function addProduct(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly) return;
    await apiFetch("/api/products", { method: "POST", body: JSON.stringify({ sku, name, cost_price: Number(cost), retail_price: Number(price) }) });
    setSku(""); setName(""); setCost(""); setPrice(""); load();
  }

  async function addInbound(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly || !inProd || !inLoc) return;
    await apiFetch("/api/inventory/inbound", { method: "POST", body: JSON.stringify({ location_id: inLoc, product_id: inProd, qty_input: Number(inQty) }) });
    setInQty("1"); load();
  }

  return (
    <div className="grid md:grid-cols-2 gap-4">
      <form onSubmit={addProduct} className="bg-white p-4 rounded-xl border space-y-2">
        <h2 className="font-bold text-sm">Tambah Produk (Teks)</h2>
        <input required placeholder="SKU" value={sku} onChange={(e) => setSku(e.target.value)} className="w-full border rounded px-3 py-1.5 text-sm" />
        <input required placeholder="Nama Barang" value={name} onChange={(e) => setName(e.target.value)} className="w-full border rounded px-3 py-1.5 text-sm" />
        <div className="grid grid-cols-2 gap-2">
          <input required type="number" placeholder="HPP Modal" value={cost} onChange={(e) => setCost(e.target.value)} className="border rounded px-3 py-1.5 text-sm" />
          <input required type="number" placeholder="Harga Ecer" value={price} onChange={(e) => setPrice(e.target.value)} className="border rounded px-3 py-1.5 text-sm" />
        </div>
        <button disabled={readOnly} className="w-full bg-slate-900 text-white py-2 rounded text-sm">Simpan Produk</button>
      </form>
      <form onSubmit={addInbound} className="bg-white p-4 rounded-xl border space-y-2">
        <h2 className="font-bold text-sm">Stok Masuk Gudang</h2>
        <select value={inLoc} onChange={(e) => setInLoc(e.target.value)} className="w-full border rounded px-3 py-1.5 text-sm">{locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
        <select required value={inProd} onChange={(e) => setInProd(e.target.value)} className="w-full border rounded px-3 py-1.5 text-sm"><option value="">Pilih Produk...</option>{products.map((p) => <option key={p.id} value={p.id}>{p.sku} - {p.name} (Stok: {p.stock_qty ?? 0})</option>)}</select>
        <input required type="number" min={1} value={inQty} onChange={(e) => setInQty(e.target.value)} className="w-full border rounded px-3 py-1.5 text-sm" />
        <button disabled={readOnly} className="w-full bg-blue-600 text-white py-2 rounded text-sm">Tambah Stok</button>
      </form>
    </div>
  );
}
