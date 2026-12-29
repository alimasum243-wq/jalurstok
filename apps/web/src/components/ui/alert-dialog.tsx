import { useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDialogAccessibility } from "./overlay";
import { Button } from "./button";
export function AlertDialog({open,onOpenChange,title,description,confirmLabel="Lanjutkan",cancelLabel="Batal",onConfirm,destructive=true,children}:{open:boolean;onOpenChange:(open:boolean)=>void;title:string;description?:string;confirmLabel?:string;cancelLabel?:string;onConfirm:()=>void;destructive?:boolean;children?:ReactNode}) {
 const ref=useRef<HTMLElement|null>(null); useDialogAccessibility(open,()=>onOpenChange(false),ref);
 if(!open||typeof document==="undefined")return null;
 return createPortal(<div className="fixed inset-0 z-[90] grid place-items-center bg-[#0B1F44]/55 p-4 backdrop-blur-[2px]" onMouseDown={e=>{if(e.target===e.currentTarget)onOpenChange(false);}}><section ref={ref} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="alert-dialog-title" aria-describedby={description?"alert-dialog-description":undefined} className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"><h2 id="alert-dialog-title" className="text-lg font-bold text-slate-950">{title}</h2>{description&&<p id="alert-dialog-description" className="mt-2 text-sm leading-6 text-slate-600">{description}</p>}{children&&<div className="mt-3">{children}</div>}<div className="mt-6 flex justify-end gap-2"><Button variant="secondary" onClick={()=>onOpenChange(false)}>{cancelLabel}</Button><Button variant={destructive?"danger":"primary"} onClick={()=>{onConfirm();onOpenChange(false);}}>{confirmLabel}</Button></div></section></div>,document.body);
}
