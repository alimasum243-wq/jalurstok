import { useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useDialogAccessibility } from "./overlay";
export function Sheet({open,onOpenChange,title,side="right",children,className=""}:{open:boolean;onOpenChange:(open:boolean)=>void;title:string;side?:"left"|"right"|"bottom";children:ReactNode;className?:string}) {
 const ref=useRef<HTMLElement|null>(null);useDialogAccessibility(open,()=>onOpenChange(false),ref);if(!open||typeof document==="undefined")return null;
 const placement=side==="left"?"inset-y-0 left-0 w-[min(22rem,88vw)] rounded-r-2xl":side==="bottom"?"inset-x-0 bottom-0 max-h-[88dvh] w-full rounded-t-2xl":"inset-y-0 right-0 w-[min(22rem,88vw)] rounded-l-2xl";
 return createPortal(<div className="fixed inset-0 z-[85] bg-[#0B1F44]/50 backdrop-blur-[2px]" onMouseDown={e=>{if(e.target===e.currentTarget)onOpenChange(false);}}><section ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={"absolute flex max-h-[100dvh] flex-col overflow-y-auto bg-white p-4 shadow-2xl motion-safe:animate-in motion-safe:duration-200 "+placement+" "+className}><header className="mb-4 flex min-h-11 items-center justify-between gap-3 border-b border-slate-100 pb-3"><h2 className="text-lg font-bold text-slate-950">{title}</h2><button type="button" aria-label="Tutup" onClick={()=>onOpenChange(false)} className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-xl border border-slate-200"><X size={18}/></button></header>{side==="bottom"&&<div aria-hidden="true" className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-200"/>}{children}</section></div>,document.body);
}
