import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";

type Row = {
  product_id: string;
  name: string;
  sku: string;
  net_qty_sold: number;
  net_revenue: number;
  net_cogs: number;
  gross_profit: number;
  margin_percent: number;
};

type Slow = {
  product_id: string;
  name: string;
  sku: string;
  total_stock: number;
  net_qty_sold: number;
  capital_locked: number;
};

type Payload = {
  days: number;
  top_margin: Row[];
  top_revenue: Row[];
  slow_stock: Slow[];
  sales_performance: Array<{ user_id: string; name: string; net_revenue: number }>;
  store_performance: Array<{ location_id: string; name: string; net_revenue: number }>;
};

type Api<T> = { message?: string; data?: T };

const money = (value: number) =>
  "Rp" + Number(value || 0).toLocaleString("id-ID", { maximumFractionDigits: 0 });

export default function OwnerAnalyticsView() {
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");

    void apiFetch<Api<Payload>>("/api/operations/owner/insights?days=" + days)
      .then((r) => {
        if (!active) return;
        if (!r.ok || !r.data.data) {
          throw new Error(r.data.message || "Gagal memuat analisis bisnis.");
        }
        setData(r.data.data);
      })
      .catch((e) => {
        if (active) {
          setError(e instanceof Error ? e.message : "Gagal memuat analisis bisnis.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [days]);

  const section = "rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5";

  const table = (rows: Row[], valueKey: "gross_profit" | "net_revenue") => (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-slate-500">
            <th className="py-2">Produk</th>
            <th className="py-2 text-right">Qty bersih</th>
            <th className="py-2 text-right">Omzet bersih</th>
            <th className="py-2 text-right">
              {valueKey === "gross_profit" ? "Laba kotor" : "Nilai omzet"}
            </th>
            <th className="py-2 text-right">Margin</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.product_id} className="border-b last:border-0">
              <td className="py-3">
                <b>{row.name}</b>
                <p className="text-xs text-slate-500">{row.sku}</p>
              </td>
              <td className="py-3 text-right tabular-nums">{row.net_qty_sold}</td>
              <td className="py-3 text-right tabular-nums">{money(row.net_revenue)}</td>
              <td className="py-3 text-right tabular-nums font-semibold">
                {money(row[valueKey])}
              </td>
              <td className="py-3 text-right tabular-nums">
                {row.margin_percent.toLocaleString("id-ID")}%
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <section className="space-y-4">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wide text-teal-700">
          Khusus Owner
        </p>
        <h1 className="text-2xl font-bold text-slate-950">Analisis Bisnis</h1>
        <p className="text-sm text-slate-600">
          Ringkasan produk, margin, dan modal stok lambat berdasarkan transaksi aktual.
        </p>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        {([7, 30, 90] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setDays(value)}
            aria-pressed={days === value}
            className={
              "min-h-10 rounded-xl border px-4 text-sm font-semibold " +
              (days === value
                ? "border-[#102b5c] bg-[#102b5c] text-white"
                : "border-slate-300 bg-white text-slate-700")
            }
          >
            {value} hari
          </button>
        ))}
      </div>

      {loading && (
        <p role="status" className="text-sm text-slate-500">
          Memuat analisis...
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">
          {error}
        </p>
      )}

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <article className={section}>
              <p className="text-xs font-semibold text-slate-500">
                Produk margin tertinggi
              </p>
              <p className="mt-1 text-lg font-bold">
                {data.top_margin[0]?.name ?? "Belum ada penjualan"}
              </p>
              <p className="mt-1 text-sm tabular-nums text-emerald-700">
                {data.top_margin[0]
                  ? money(data.top_margin[0].gross_profit) + " laba kotor"
                  : "Data belum tersedia"}
              </p>
            </article>

            <article className={section}>
              <p className="text-xs font-semibold text-slate-500">
                Modal tertahan di stok lambat
              </p>
              <p className="mt-1 text-xl font-bold tabular-nums">
                {money(
                  data.slow_stock.reduce(
                    (sum, row) => sum + Number(row.capital_locked),
                    0
                  )
                )}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {data.slow_stock.length} produk tanpa / sangat sedikit penjualan
              </p>
            </article>
          </div>

          <section className={section}>
            <h2 className="mb-3 font-bold">Top Margin Produk</h2>
            {data.top_margin.length === 0 ? (
              <p className="text-sm text-slate-500">
                Belum ada data penjualan untuk menghitung margin.
              </p>
            ) : (
              table(data.top_margin, "gross_profit")
            )}
          </section>

          <section className={section}>
            <h2 className="mb-3 font-bold">Top Omzet Produk</h2>
            {data.top_revenue.length === 0 ? (
              <p className="text-sm text-slate-500">
                Belum ada data omzet pada periode ini.
              </p>
            ) : (
              table(data.top_revenue, "net_revenue")
            )}
          </section>

          <section className={section}>
            <h2 className="mb-3 font-bold">Stok Lambat / Dead Stock</h2>
            {data.slow_stock.length === 0 ? (
              <p className="text-sm text-slate-500">
                Tidak ada stok lambat pada periode ini.
              </p>
            ) : (
              <div className="divide-y">
                {data.slow_stock.map((row) => (
                  <div
                    key={row.product_id}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                  >
                    <div>
                      <b>{row.name}</b>
                      <p className="text-xs text-slate-500">
                        {row.sku} · Stok {row.total_stock} · Terjual {row.net_qty_sold}
                      </p>
                    </div>
                    <strong className="tabular-nums text-amber-800">
                      {money(row.capital_locked)}
                    </strong>
                  </div>
                ))}
              </div>
            )}
          </section>

          {data.store_performance.length > 0 && (
            <section className={section}>
              <h2 className="mb-3 font-bold">Kinerja Toko</h2>
              {data.store_performance.map((row) => (
                <div
                  key={row.location_id}
                  className="flex justify-between gap-3 border-b py-2 text-sm"
                >
                  <span>{row.name}</span>
                  <b className="tabular-nums">{money(row.net_revenue)}</b>
                </div>
              ))}
            </section>
          )}

          {data.sales_performance.length > 0 && (
            <section className={section}>
              <h2 className="mb-3 font-bold">Kinerja Sales</h2>
              {data.sales_performance.map((row) => (
                <div
                  key={row.user_id}
                  className="flex justify-between gap-3 border-b py-2 text-sm"
                >
                  <span>{row.name}</span>
                  <b className="tabular-nums">{money(row.net_revenue)}</b>
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </section>
  );
}
