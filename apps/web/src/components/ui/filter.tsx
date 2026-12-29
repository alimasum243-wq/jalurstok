import type { ReactNode } from "react";

export interface FilterChip { key: string; label: string; onRemove: () => void; }
export function FilterToolbar({ search, filters, activeChips = [], onReset, hasActiveFilters = false }: { search?: ReactNode; filters?: ReactNode; activeChips?: FilterChip[]; onReset?: () => void; hasActiveFilters?: boolean }) {
  const showReset = activeChips.length > 0 || Boolean(onReset && hasActiveFilters);
  return <section className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-4">
    <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(220px,1.2fr)_minmax(0,2fr)]">{search && <div className="min-w-0">{search}</div>}{filters && <div className="grid min-w-0 gap-3 sm:grid-cols-2">{filters}</div>}</div>
    {(showReset || activeChips.length > 0) && <div className="flex flex-wrap items-center gap-2">{activeChips.map(chip => <button key={chip.key} type="button" onClick={chip.onRemove} className="inline-flex min-h-9 items-center gap-1 rounded-full border border-js-teal/25 bg-js-teal/10 px-3 text-xs font-semibold text-js-navy transition-colors hover:bg-js-teal/15 active:scale-[0.985]">{chip.label}<span aria-hidden="true">×</span></button>)}{showReset && <button type="button" onClick={onReset ?? (() => activeChips.forEach(chip => chip.onRemove()))} className="min-h-10 rounded-lg px-3 text-xs font-semibold text-js-navy transition-colors hover:bg-slate-100 active:scale-[0.985] underline-offset-2 hover:underline">Reset semua</button>}</div>}
  </section>;
}
