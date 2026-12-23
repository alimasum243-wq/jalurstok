type IntegrityAuditSummaryProps = {
  result: Record<string, unknown>;
  className?: string;
  itemClassName?: string;
};

const labels: Record<string, string> = {
  negative_stock_count: "Stok negatif",
  negative_cost_count: "HPP negatif",
  ledger_drift_count: "Selisih ledger vs lokasi",
  duplicate_active_barcodes_count: "Duplikat barcode",
  open_pos_over_7_days_count: "PO terbuka lebih dari 7 hari",
  legacy_zero_qty_damaged_ledger_count: "Barang rusak bernilai nol",
  ledger_drift_sample: "Contoh selisih ledger",
  duplicate_active_barcodes_sample: "Contoh barcode duplikat"
};

function formatValue(key: string, value: unknown): string {
  if (key === "checked_at" && value) {
    return new Date(String(value)).toLocaleString("id-ID", {
      dateStyle: "medium",
      timeStyle: "short"
    });
  }

  if (Array.isArray(value)) {
    return value.length ? `${value.length} temuan` : "Tidak ada";
  }

  if (value && typeof value === "object") {
    return JSON.stringify(value);
  }

  return String(value ?? "—");
}

export default function IntegrityAuditSummary({
  result,
  className = "grid gap-2 sm:grid-cols-2 lg:grid-cols-3",
  itemClassName = "rounded-lg bg-slate-50 p-2"
}: IntegrityAuditSummaryProps) {
  return (
    <div className={className}>
      {Object.entries(result).map(([key, value]) => (
        <article key={key} className={itemClassName}>
          <p className="text-xs text-slate-500">
            {labels[key] ?? key.replace(/_/g, " ")}
          </p>
          <p className="mt-1 break-words text-sm font-bold text-slate-900">
            {formatValue(key, value)}
          </p>
        </article>
      ))}
    </div>
  );
}
