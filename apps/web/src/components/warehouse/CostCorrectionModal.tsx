import { useState } from "react";
import { apiFetch } from "../../lib/api";
import { Modal, fieldClass as field } from "../ui";
import type { Product } from "../PosView";
import { formatWarehouseMoney as money } from "./formatters";

type CostHistory = { adjustments: Array<Record<string, unknown>>; movements: Array<Record<string, unknown>> };

// Remount per product (via `key`) so each opening starts with a fresh Idempotency-Key and empty inputs.
export default function CostCorrectionModal({ product, role, onClose, onSuccess }: { product: Product | null; role: string; onClose: () => void; onSuccess: (message: string) => void }) {
  const [costValue, setCostValue] = useState("");
  const [costReason, setCostReason] = useState("");
  const [costHistory, setCostHistory] = useState<CostHistory>({ adjustments: [], movements: [] });
  const [costBusy, setCostBusy] = useState(false);
  const [costError, setCostError] = useState("");
  const [costKey, setCostKey] = useState(() => crypto.randomUUID());
  const costProduct = role === "OWNER" ? product : null;

  return <Modal
    open={role === "OWNER" && Boolean(costProduct)}
    onClose={onClose}
    title="Koreksi HPP"
    className="max-w-2xl"
  >
    <div className="space-y-3">{costProduct&&<>
      <p className="text-sm font-semibold">{costProduct.name} · {costProduct.sku}</p>
      <form
        className="space-y-3"
        onSubmit={async event=>{event.preventDefault();
          if(costBusy||costReason.trim().length<5)return;
          setCostBusy(true);
          setCostError("");
          try{const result=await apiFetch<{message?:string}>("/api/inventory/cost-revaluation",{method:"POST",headers:{"Idempotency-Key":costKey},body:JSON.stringify({product_id:costProduct.id,new_cost:Number(costValue),reason:costReason.trim()})});
            if(!result.ok)throw new Error(result.data.message||"Koreksi HPP gagal.");
            setCostKey(crypto.randomUUID());
            setCostValue("");
            setCostReason("");
            onSuccess("Koreksi HPP berhasil disimpan.");
          }
          catch(error){setCostError(error instanceof Error?error.message:"Koreksi HPP gagal.");
          }
          finally{setCostBusy(false);
          }}}
      >
        <label className="block space-y-1 text-sm font-semibold">HPP baru<input required min="0" step="0.01" type="number" className={field} value={costValue} onChange={e=>setCostValue(e.target.value)}/></label>
        <label className="block space-y-1 text-sm font-semibold">Alasan koreksi<textarea required minLength={5} maxLength={500} className={field} value={costReason} onChange={e=>setCostReason(e.target.value)} placeholder="Minimal 5 karakter"/></label>
        <button
          type="submit"
          disabled={costBusy||Number(costValue)<0||costReason.trim().length<5}
          aria-busy={costBusy}
          className="min-h-11 rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white disabled:opacity-50"
        >{costBusy?"Menyimpan...":"Simpan Koreksi HPP"}</button>
      </form>
      <div className="border-t pt-3">
        <button
          type="button"
          onClick={async()=>{setCostError("");
            try{const response=await apiFetch<{data:{adjustments?:Array<Record<string,unknown>>;movements?:Array<Record<string,unknown>>};message?:string}>("/api/inventory/cost-history?product_id="+encodeURIComponent(costProduct.id));
              if(!response.ok)throw new Error(response.data.message||"Riwayat HPP gagal dimuat.");
              setCostHistory({adjustments:response.data.data.adjustments??[],movements:response.data.data.movements??[]});
            }
            catch(error){setCostError(error instanceof Error?error.message:"Riwayat HPP gagal dimuat.");
            }}}
          className="min-h-10 rounded-lg border px-3 text-xs"
        >Muat riwayat HPP</button>
        <div className="mt-2 max-h-56 space-y-2 overflow-y-auto text-xs">{costHistory.adjustments.map((row,index)=>
          <p key={"a"+index} className="rounded-lg bg-slate-50 p-2">Koreksi · {String(row.reason??"")} · {money(Number(row.new_cost_price??row.new_cost??0))}</p>)}{costHistory.movements.map((row,index)=>
          <p key={"m"+index} className="rounded-lg bg-slate-50 p-2">{String(row.reference_type??"Mutasi")} · HPP {money(Number(row.unit_cost_snapshot??0))} · Perubahan nilai {money(Number(row.value_change??0))}</p>)}</div>
      </div>{costError&&<p role="alert" className="text-sm text-rose-700">{costError}</p>}</>}</div>
  </Modal>;
}
