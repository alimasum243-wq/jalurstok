import { useEffect } from "react";
import { CheckCircle2, X } from "lucide-react";

export default function ActionFeedback({ title, description, onClose }: { title: string; description: string; onClose: () => void }) {
  useEffect(() => {
    const timeout = window.setTimeout(onClose, 4000);
    return () => window.clearTimeout(timeout);
  }, [onClose]);
  return <div role="status" aria-live="polite" className="js-success-enter flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-emerald-950 shadow-sm">
    <CheckCircle2 size={21} className="js-check-pop mt-0.5 shrink-0 text-emerald-600" aria-hidden="true"/>
    <div className="min-w-0 flex-1"><p className="text-sm font-bold">{title}</p><p className="mt-0.5 text-xs leading-5 text-emerald-900">{description}</p></div>
    <button type="button" aria-label="Tutup pemberitahuan" onClick={onClose} className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-emerald-800 hover:bg-emerald-100"><X size={16}/></button>
  </div>;
}
