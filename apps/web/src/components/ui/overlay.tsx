import { useEffect, useRef, type RefObject, type ReactNode } from "react";
import { createPortal } from "react-dom";

const dialogFocusableSelector = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
export function useDialogAccessibility(open: boolean, onClose: () => void, dialogRef: RefObject<HTMLElement | null>) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusable = () => Array.from(dialog?.querySelectorAll<HTMLElement>(dialogFocusableSelector) ?? []).filter(element => element.getAttribute("aria-hidden") !== "true" && element.offsetParent !== null);
    (focusable()[0] ?? dialog)?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { onCloseRef.current(); return; }
      if (event.key !== "Tab") return;
      const elements = focusable();
      if (!elements.length) { event.preventDefault(); dialog?.focus(); return; }
      const first = elements[0], last = elements[elements.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog?.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !dialog?.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open, dialogRef]);
}

export function Modal({ open, onClose, title, children, className = "", zIndex = "z-[70]" }: { open: boolean; onClose: () => void; title: string; children: ReactNode; className?: string; zIndex?: string }) {
  const dialogRef = useRef<HTMLElement | null>(null);
  useDialogAccessibility(open, onClose, dialogRef);
  if (!open || typeof document === "undefined") return null;
  return createPortal(<div className={`fixed inset-0 ${zIndex} flex items-end justify-center bg-[#0B1F44]/45 backdrop-blur-[2px] p-0 sm:items-center sm:p-4`} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-4 shadow-2xl js-sheet-enter sm:rounded-2xl sm:p-6 ${className}`}>
      <div aria-hidden="true" className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-200 sm:hidden" /><header className="mb-4 flex items-center justify-between gap-3 border-b border-slate-100 pb-3"><h2 className="min-w-0 text-lg font-bold text-slate-900">{title}</h2><button type="button" aria-label="Tutup" onClick={onClose} className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-js-navy/30">×</button></header>{children}
    </section>
  </div>, document.body);
}
export function Drawer({open,onClose,title,children,className=""}:{open:boolean;onClose:()=>void;title:string;children:ReactNode;className?:string}) {
 const dialogRef = useRef<HTMLElement | null>(null);
 useDialogAccessibility(open,onClose,dialogRef);
 if(!open||typeof document==="undefined")return null;
 return createPortal(<div className="fixed inset-0 z-[75] bg-[#0B1F44]/45 backdrop-blur-[2px]" onMouseDown={event=>{if(event.target===event.currentTarget)onClose();}}><section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={"absolute inset-x-0 bottom-0 max-h-[90dvh] overflow-y-auto rounded-t-2xl bg-white p-4 shadow-2xl js-sheet-enter sm:inset-y-0 sm:left-auto sm:right-0 sm:max-h-none sm:w-[min(32rem,92vw)] sm:rounded-none sm:rounded-l-2xl sm:p-6 "+className}><div aria-hidden="true" className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-200 sm:hidden" /><header className="mb-4 flex items-center justify-between gap-3 border-b border-slate-100 pb-3"><h2 className="text-lg font-bold text-slate-900">{title}</h2><button type="button" aria-label="Tutup" onClick={onClose} className="grid min-h-11 min-w-11 place-items-center rounded-xl border border-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#102b5c]/30">×</button></header>{children}</section></div>,document.body);
}
