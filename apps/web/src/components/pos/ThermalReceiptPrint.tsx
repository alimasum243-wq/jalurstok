import type {ReceiptState} from "./types";
import {money} from "./types";
import {labelPayment} from "../../lib/labels";
export default function ThermalReceiptPrint({businessName,businessLogoUrl,receipt}:{businessName:string;businessLogoUrl:string|null;receipt:ReceiptState}){return <section className="receipt-print hidden text-black">
        <header className="mb-3 text-center">{businessLogoUrl&&<img src={businessLogoUrl} alt={`Logo ${businessName}`} className="mx-auto mb-2"/>}<h1 className="text-base font-bold">{businessName}</h1><p className="text-xs">Struk Pembelian</p></header>
        <div className="border-y border-dashed border-black py-2 text-xs"><p>No: {receipt.invoice}</p><p>Tanggal: {new Date(receipt.createdAt).toLocaleString("id-ID")}</p></div>
        <div className="space-y-1 py-2 text-xs">{receipt.items.map((item,index)=><div key={index}><div>{item.name}</div><div className="flex justify-between gap-2"><span className="tabular-nums">{item.qty.toLocaleString("id-ID")} × {money(item.price)}</span><span>{money(item.qty*item.price)}</span></div></div>)}</div>
        <div className="border-t border-dashed border-black py-2 text-xs"><div className="flex justify-between font-bold"><span>Total</span><span>{money(receipt.total)}</span></div><p className="mt-1">Pembayaran: {receipt.payment==="CREDIT"?"Kredit / Tempo":labelPayment(receipt.payment)}</p>{receipt.dueDate&&<p className="mt-1">Jatuh tempo: {new Date(receipt.dueDate+"T00:00:00").toLocaleDateString("id-ID")}</p>}</div>
        <footer className="mt-3 border-t border-dashed border-black pt-2 text-center text-xs text-slate-500">Dicatat rapi dengan JalurStok · jalurstok.my.id</footer>
      </section>;}