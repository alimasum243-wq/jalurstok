import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

export type BadgeTone = "neutral" | "brand" | "success" | "warning" | "danger" | "info";
export function Badge({ children, tone = "neutral", className = "" }: { children: ReactNode; tone?: BadgeTone; className?: string }) {
  const tones: Record<BadgeTone, string> = {
    neutral: "bg-slate-100 text-slate-700",
    brand: "bg-[#102b5c]/10 text-[#102b5c]",
    success: "bg-emerald-50 text-emerald-700",
    warning: "bg-amber-50 text-amber-800",
    danger: "bg-rose-50 text-rose-700",
    info: "bg-sky-50 text-sky-700",
  };
  return <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold leading-4 ring-1 ring-inset ring-slate-900/5 ${tones[tone]} ${className}`}>{children}</span>;
}

export function StatCard({ label, value, badge, hint, onClick, className = "" }: { label: ReactNode; value: ReactNode; badge?: ReactNode; hint?: ReactNode; onClick?: () => void; className?: string }) {
  const content = <><div className="flex min-w-0 items-start justify-between gap-2"><p className="text-xs font-medium text-slate-500">{label}</p>{badge && <div className="shrink-0">{badge}</div>}</div><p className="mt-2 break-words text-[clamp(1.25rem,6cqw,1.85rem)] font-semibold tracking-tight tabular-nums text-slate-950">{value}</p>{hint && <div className="mt-2 text-xs leading-5 text-slate-500">{hint}</div>}</>;
  const classes = `@container min-w-0 rounded-2xl border border-slate-200/80 bg-white p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${className}`;
  return onClick ? <button type="button" onClick={onClick} className={`${classes} w-full transition-colors hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#102b5c]/30`}>{content}</button> : <section className={classes}>{content}</section>;
}
export type ToastVariant = "success" | "error" | "info" | "warning";
export interface ToastInput { title: string; message?: string; variant?: ToastVariant; duration?: number; }
interface ToastItem extends ToastInput { id: number; }
interface ToastContextValue { toast: (input: ToastInput) => void; dismissToast: (id: number) => void; }
const ToastContext = createContext<ToastContextValue | null>(null);
const toastStyles: Record<ToastVariant,string> = {success:"border-l-4 border-l-js-emerald border-y-emerald-200 border-r-emerald-200 bg-white text-emerald-950",error:"border-l-4 border-l-rose-500 border-y-rose-200 border-r-rose-200 bg-white text-rose-950",info:"border-l-4 border-l-sky-500 border-y-sky-200 border-r-sky-200 bg-white text-sky-950",warning:"border-l-4 border-l-amber-500 border-y-amber-200 border-r-amber-200 bg-white text-amber-950"};
export function ToastProvider({children}:{children:ReactNode}) {
 const [items,setItems]=useState<ToastItem[]>([]);
 const dismissToast=useCallback((id:number)=>setItems(current=>current.filter(item=>item.id!==id)),[]);
 const toast=useCallback((input:ToastInput)=>{const id=Date.now()+Math.floor(Math.random()*1000);setItems(current=>[...current,{...input,id,variant:input.variant??"info"}].slice(-5));},[]);
 useEffect(()=>{const timers=items.filter(item=>item.duration!==0).map(item=>window.setTimeout(()=>dismissToast(item.id),item.variant==="error"?Math.max(item.duration??8000,8000):item.duration??4500));return()=>timers.forEach(window.clearTimeout);},[items,dismissToast]);
 return <ToastContext.Provider value={{toast,dismissToast}}>{children}<div className="pointer-events-none fixed right-3 top-3 z-[100] flex w-[min(24rem,calc(100vw-1.5rem))] flex-col gap-2">{items.map(item=><section key={item.id} role={item.variant==="error"?"alert":"status"} className={"pointer-events-auto flex items-start gap-3 rounded-xl border p-3 shadow-[var(--shadow-js-float)] "+toastStyles[item.variant??"info"]}><div className="min-w-0 flex-1"><p className="text-sm font-bold">{item.title}</p>{item.message&&<p className="mt-1 text-xs leading-5 opacity-80">{item.message}</p>}</div><button type="button" aria-label="Tutup notifikasi" onClick={()=>dismissToast(item.id)} className="grid h-8 w-8 shrink-0 place-items-center rounded-lg hover:bg-black/5">×</button></section>)}</div></ToastContext.Provider>;
}
export function useToast():ToastContextValue {const context=useContext(ToastContext);if(!context)throw new Error("useToast harus digunakan di dalam ToastProvider.");return context;}
