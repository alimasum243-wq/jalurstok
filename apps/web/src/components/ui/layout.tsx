import type { HTMLAttributes, ReactNode } from "react";

export function Card({ children, className = "", ...props }: HTMLAttributes<HTMLElement>) { return <section {...props} className={`rounded-2xl border border-slate-200/80 bg-white shadow-[var(--shadow-js-card)] ${className}`}>{children}</section>; }
export function SegmentedTabs<T extends string>({ items, value, onChange, ariaLabel, className = "" }: { items: Array<{ value: T; label: string; mobileLabel?: string }>; value: T; onChange: (value: T) => void; ariaLabel: string; className?: string }) { return <nav aria-label={ariaLabel} className={`flex min-w-0 gap-2 overflow-x-auto rounded-2xl border border-slate-200/80 bg-slate-100/90 p-2 shadow-sm ${className}`}>{items.map(item => <button key={item.value} type="button" onClick={() => onChange(item.value)} aria-pressed={value === item.value} className={`min-h-11 shrink-0 rounded-xl border px-3 text-sm font-semibold transition-colors ${value === item.value ? "border-js-navy bg-js-navy text-white shadow-sm" : "border-transparent bg-white/60 text-slate-600 hover:bg-white hover:text-js-navy"}`}>{item.mobileLabel ? <><span className="sm:hidden">{item.mobileLabel}</span><span className="hidden sm:inline">{item.label}</span></> : item.label}</button>)}</nav>; }

export function PageHeader({eyebrow,title,description,actions,className=""}:{eyebrow?:string;title:string;description?:string;actions?:ReactNode;className?:string}) {
  return <div className={`flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between ${className}`}>
    <div className="min-w-0">{eyebrow&&<p className="text-xs font-bold uppercase tracking-wide text-js-teal-ink">{eyebrow}</p>}<h1 className="text-xl font-bold tracking-tight text-[#102b5c] sm:text-2xl">{title}</h1>{description&&<p className="mt-1 text-sm leading-6 text-slate-600">{description}</p>}</div>
    {actions&&<div className="flex min-w-0 flex-wrap items-center gap-2 sm:justify-end">{actions}</div>}
  </div>;
}
export function SkeletonBlock({className=""}:{className?:string}) {
  return <div role="status" aria-label="Memuat" className={`animate-pulse motion-reduce:animate-none rounded-xl bg-slate-100 ${className}`} />;
}
export function EmptyState({title,description,action,className=""}:{title:string;description?:string;action?:ReactNode;className?:string}) {
  return <div className={`rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-5 py-8 text-center ${className}`}><h3 className="text-sm font-bold text-slate-800">{title}</h3>{description&&<p className="mx-auto mt-1 max-w-md text-sm leading-6 text-slate-500">{description}</p>}{action&&<div className="mt-4 flex justify-center">{action}</div>}</div>;
}
