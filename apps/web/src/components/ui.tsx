import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type RefObject, type ButtonHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { createPortal } from "react-dom";
export const fieldClass = "w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-base sm:text-sm text-slate-900 focus:border-[#102b5c] focus:outline-none focus:ring-2 focus:ring-[#102b5c]/15 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-60";
export function Button({ variant = "primary", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "accent" | "secondary" | "danger" | "ghost" }) { const variants = { primary: "bg-[#102b5c] text-white hover:bg-[#183c78]", accent: "bg-teal-700 text-white hover:bg-teal-800", secondary: "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50", danger: "bg-rose-600 text-white hover:bg-rose-700", ghost: "bg-transparent text-slate-700 hover:bg-slate-100" }; return <button {...props} className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]} ${className}`} />; }
export function Field({ label, hint, children, className = "" }: { label?: string; hint?: string; children: ReactNode; className?: string }) { return <label className={`block min-w-0 space-y-1.5 ${className}`}>{label && <span className="block text-sm font-semibold text-slate-700">{label}</span>}{children}{hint && <span className="block text-xs leading-5 text-slate-500">{hint}</span>}</label>; }
export function Input(props: InputHTMLAttributes<HTMLInputElement>) { return <input {...props} className={`${fieldClass} ${props.className ?? ""}`} />; }
export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) { return <select {...props} className={`${fieldClass} ${props.className ?? ""}`} />; }
export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) { return <textarea {...props} className={`${fieldClass} min-h-24 ${props.className ?? ""}`} />; }
export function Card({ children, className = "", ...props }: HTMLAttributes<HTMLElement>) { return <section {...props} className={`rounded-2xl border border-slate-200 bg-white shadow-sm ${className}`}>{children}</section>; }

const dialogFocusableSelector = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
function useDialogAccessibility(open: boolean, onClose: () => void, dialogRef: RefObject<HTMLElement | null>) {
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
  return createPortal(<div className={`fixed inset-0 ${zIndex} flex items-end justify-center bg-slate-950/50 p-0 sm:items-center sm:p-4`} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-4 shadow-2xl sm:rounded-2xl sm:p-6 ${className}`}>
      <header className="mb-4 flex items-center justify-between gap-3"><h2 className="min-w-0 text-lg font-bold text-slate-900">{title}</h2><button type="button" aria-label="Tutup" onClick={onClose} className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#102b5c]/30">×</button></header>{children}
    </section>
  </div>, document.body);
}


export function SegmentedTabs<T extends string>({ items, value, onChange, ariaLabel, className = "" }: { items: Array<{ value: T; label: string; mobileLabel?: string }>; value: T; onChange: (value: T) => void; ariaLabel: string; className?: string }) { return <nav aria-label={ariaLabel} className={`flex min-w-0 gap-2 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-2 shadow-sm ${className}`}>{items.map(item => <button key={item.value} type="button" onClick={() => onChange(item.value)} aria-pressed={value === item.value} className={`min-h-11 shrink-0 rounded-xl border px-3 text-sm font-semibold transition-colors ${value === item.value ? "border-[#102b5c] bg-[#102b5c] text-white" : "border-transparent bg-slate-50 text-slate-600 hover:bg-slate-100"}`}>{item.mobileLabel ? <><span className="sm:hidden">{item.mobileLabel}</span><span className="hidden sm:inline">{item.label}</span></> : item.label}</button>)}</nav>; }

export function PageHeader({eyebrow,title,description,actions,className=""}:{eyebrow?:string;title:string;description?:string;actions?:ReactNode;className?:string}) {
  return <div className={`flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between ${className}`}>
    <div className="min-w-0">{eyebrow&&<p className="text-xs font-bold uppercase tracking-wide text-teal-700">{eyebrow}</p>}<h1 className="text-xl font-bold tracking-tight text-[#102b5c] sm:text-2xl">{title}</h1>{description&&<p className="mt-1 text-sm leading-6 text-slate-600">{description}</p>}</div>
    {actions&&<div className="flex min-w-0 flex-wrap items-center gap-2 sm:justify-end">{actions}</div>}
  </div>;
}
export function SkeletonBlock({className=""}:{className?:string}) {
  return <div role="status" aria-label="Memuat" className={`animate-pulse motion-reduce:animate-none rounded-xl bg-slate-100 ${className}`} />;
}
export function EmptyState({title,description,action,className=""}:{title:string;description?:string;action?:ReactNode;className?:string}) {
  return <div className={`rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-7 text-center ${className}`}><h3 className="text-sm font-bold text-slate-800">{title}</h3>{description&&<p className="mx-auto mt-1 max-w-md text-sm leading-6 text-slate-500">{description}</p>}{action&&<div className="mt-4 flex justify-center">{action}</div>}</div>;
}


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
  return <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold leading-4 ${tones[tone]} ${className}`}>{children}</span>;
}

export function StatCard({ label, value, badge, hint, onClick, className = "" }: { label: ReactNode; value: ReactNode; badge?: ReactNode; hint?: ReactNode; onClick?: () => void; className?: string }) {
  const content = <><div className="flex min-w-0 items-start justify-between gap-2"><p className="text-xs font-medium text-slate-500">{label}</p>{badge && <div className="shrink-0">{badge}</div>}</div><p className="mt-2 break-words text-[clamp(1.25rem,6cqw,1.85rem)] font-semibold tracking-tight tabular-nums text-slate-950">{value}</p>{hint && <div className="mt-2 text-xs leading-5 text-slate-500">{hint}</div>}</>;
  const classes = `@container min-w-0 rounded-2xl border border-slate-200/80 bg-white p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${className}`;
  return onClick ? <button type="button" onClick={onClick} className={`${classes} w-full transition-colors hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#102b5c]/30`}>{content}</button> : <section className={classes}>{content}</section>;
}

export interface FilterChip { key: string; label: string; onRemove: () => void; }
export function FilterToolbar({ search, filters, activeChips = [], onReset, hasActiveFilters = false }: { search?: ReactNode; filters?: ReactNode; activeChips?: FilterChip[]; onReset?: () => void; hasActiveFilters?: boolean }) {
  const showReset = activeChips.length > 0 || Boolean(onReset && hasActiveFilters);
  return <section className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-4">
    <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(220px,1.2fr)_minmax(0,2fr)]">{search && <div className="min-w-0">{search}</div>}{filters && <div className="grid min-w-0 gap-3 sm:grid-cols-2">{filters}</div>}</div>
    {(showReset || activeChips.length > 0) && <div className="flex flex-wrap items-center gap-2">{activeChips.map(chip => <button key={chip.key} type="button" onClick={chip.onRemove} className="inline-flex min-h-8 items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100">{chip.label}<span aria-hidden="true">×</span></button>)}{showReset && <button type="button" onClick={onReset ?? (() => activeChips.forEach(chip => chip.onRemove()))} className="min-h-9 rounded-lg px-2 text-xs font-semibold text-[#102b5c] underline-offset-2 hover:underline">Reset semua</button>}</div>}
  </section>;
}

export interface DataTableColumn<T> {
  key: string;
  label: string;
  align?: "left" | "center" | "right";
  sortValue?: (row: T) => string | number | null | undefined;
  render: (row: T) => ReactNode;
  hideable?: boolean;
  defaultHidden?: boolean;
}
export function DataTable<T>({ rows, columns, rowKey, empty = "Belum ada data.", pageSizeOptions = [10, 15, 30], defaultPageSize = 15, renderMobileCard, defaultSort, loading = false, searchable = false, searchPlaceholder = "Cari data..." }: {
  rows: T[];
  columns: DataTableColumn<T>[];
  rowKey: (row: T) => string;
  empty?: ReactNode;
  pageSizeOptions?: number[];
  defaultPageSize?: number;
  renderMobileCard?: (row: T) => ReactNode;
  defaultSort?: { key: string; direction?: "asc" | "desc" };
  loading?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
}) {
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(defaultPageSize);
  const [sort, setSort] = useState<{ key: string; direction: "asc" | "desc" } | null>(defaultSort ? { key: defaultSort.key, direction: defaultSort.direction ?? "asc" } : null);
  const [hidden, setHidden] = useState<string[]>(() => columns.filter(column => column.hideable && column.defaultHidden).map(column => column.key));
  const [searchText,setSearchText]=useState("");
  const [debouncedSearch,setDebouncedSearch]=useState("");
  useEffect(()=>{const timer=window.setTimeout(()=>setDebouncedSearch(searchText.trim().toLocaleLowerCase("id-ID")),250);return()=>window.clearTimeout(timer);},[searchText]);
  const filteredRows=useMemo(()=>!debouncedSearch?rows:rows.filter(row=>columns.filter(column=>!hidden.includes(column.key)).some(column=>{const value=column.sortValue?column.sortValue(row):(row as unknown as Record<string,unknown>)[column.key];return (typeof value==="string"||typeof value==="number"||typeof value==="boolean")&&String(value).toLocaleLowerCase("id-ID").includes(debouncedSearch);})),[rows,columns,hidden,debouncedSearch]);
  const sortedRows = useMemo(() => {
    if (!sort) return filteredRows;
    const column = columns.find(item => item.key === sort.key);
    if (!column?.sortValue) return filteredRows;
    return [...filteredRows].sort((left, right) => {
      const a = column.sortValue!(left), b = column.sortValue!(right);
      const result = typeof a === "number" && typeof b === "number" ? a - b : String(a ?? "").localeCompare(String(b ?? ""), "id-ID", { numeric: true, sensitivity: "base" });
      return sort.direction === "asc" ? result : -result;
    });
  }, [filteredRows, columns, sort]);
  const visibleColumns = columns.filter(column => !hidden.includes(column.key));
  const pageCount = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = sortedRows.slice(safePage * pageSize, (safePage + 1) * pageSize);
  const toggleSort = (key: string) => setSort(current => current?.key === key ? { key, direction: current.direction === "asc" ? "desc" : "asc" } : { key, direction: "asc" });
  const columnSettings = <details className="relative"><summary className="flex min-h-11 cursor-pointer list-none items-center rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700">Kolom <span className="ml-2 text-slate-400">▾</span></summary><div className="absolute right-0 z-20 mt-2 w-52 rounded-xl border border-slate-200 bg-white p-3 shadow-xl">{columns.filter(column => column.hideable).map(column => <label key={column.key} className="flex min-h-9 items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={!hidden.includes(column.key)} onChange={event => setHidden(current => event.target.checked ? current.filter(key => key !== column.key) : [...current, column.key])}/>{column.label}</label>)}</div></details>;
  return <section className="relative min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">{searchable&&<input type="search" value={searchText} onChange={event=>{setSearchText(event.target.value);setPage(0);}} placeholder={searchPlaceholder} aria-label={searchPlaceholder} className="min-h-11 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm sm:max-w-xs"/>}<p className="text-xs text-slate-500">{sortedRows.length.toLocaleString("id-ID")} baris</p><div className="flex items-center gap-2">{columns.some(column => column.hideable) && <div className="hidden sm:block">{columnSettings}</div>}<label className="flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-600">Baris<select aria-label="Jumlah baris per halaman" value={pageSize} onChange={event => { setPageSize(Number(event.target.value)); setPage(0); }} className="min-h-9 bg-transparent font-semibold text-slate-800">{pageSizeOptions.map(size => <option key={size} value={size}>{size}</option>)}</select></label></div></div>
    <div className="hidden overflow-x-auto rounded-2xl border border-slate-200 bg-white sm:block"><table className="w-full min-w-[640px] text-sm"><thead className="sticky top-0 z-10 bg-slate-50 text-xs font-semibold text-slate-500"><tr>{visibleColumns.map(column => <th key={column.key} scope="col" aria-sort={sort?.key === column.key ? sort.direction === "asc" ? "ascending" : "descending" : undefined} className={`px-3 py-3 tabular-nums ${column.align === "right" ? "text-right" : column.align === "center" ? "text-center" : "text-left"}`}>{column.sortValue ? <button type="button" onClick={() => toggleSort(column.key)} className="inline-flex min-h-8 items-center gap-1 font-semibold hover:text-slate-900">{column.label}<span aria-hidden="true">{sort?.key === column.key ? sort.direction === "asc" ? "↑" : "↓" : "↕"}</span></button> : column.label}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{pageRows.map(row => <tr key={rowKey(row)} className="align-top hover:bg-slate-50/70">{visibleColumns.map(column => <td key={column.key} className={`px-3 py-3 tabular-nums ${column.align === "right" ? "text-right" : column.align === "center" ? "text-center" : "text-left"}`}>{column.render(row)}</td>)}</tr>)}</tbody></table>{!pageRows.length && <div className="p-8 text-center text-sm text-slate-500">{empty}</div>}</div>
    <div className="space-y-3 sm:hidden">{renderMobileCard ? pageRows.map(row => <div key={rowKey(row)}>{renderMobileCard(row)}</div>) : pageRows.map(row => <article key={rowKey(row)} className="rounded-2xl border border-slate-200 bg-white p-4">{visibleColumns.map(column => <div key={column.key} className="flex items-start justify-between gap-3 border-b border-slate-100 py-2 last:border-0"><span className="text-xs text-slate-500">{column.label}</span><span className="min-w-0 text-right text-sm">{column.render(row)}</span></div>)}</article>)}{!pageRows.length && <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">{empty}</div>}</div>
    <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-slate-500">Halaman {safePage + 1} dari {pageCount}</p><div className="flex gap-2"><button type="button" disabled={safePage === 0} onClick={() => setPage(current => Math.max(0, current - 1))} className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-40">Sebelumnya</button><button type="button" disabled={safePage >= pageCount - 1} onClick={() => setPage(current => Math.min(pageCount - 1, current + 1))} className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-40">Berikutnya</button></div></div>
    {loading && <div className="pointer-events-none absolute inset-0 rounded-2xl bg-white/45" aria-label="Memperbarui data"><div className="h-1 animate-pulse rounded-full bg-teal-500"/></div>}
  </section>;
}

export type ToastVariant = "success" | "error" | "info" | "warning";
export interface ToastInput { title: string; message?: string; variant?: ToastVariant; duration?: number; }
interface ToastItem extends ToastInput { id: number; }
interface ToastContextValue { toast: (input: ToastInput) => void; dismissToast: (id: number) => void; }
const ToastContext = createContext<ToastContextValue | null>(null);
const toastStyles: Record<ToastVariant,string> = {success:"border-emerald-200 bg-white text-emerald-950",error:"border-rose-200 bg-white text-rose-950",info:"border-sky-200 bg-white text-sky-950",warning:"border-amber-200 bg-white text-amber-950"};
export function ToastProvider({children}:{children:ReactNode}) {
 const [items,setItems]=useState<ToastItem[]>([]);
 const dismissToast=useCallback((id:number)=>setItems(current=>current.filter(item=>item.id!==id)),[]);
 const toast=useCallback((input:ToastInput)=>{const id=Date.now()+Math.floor(Math.random()*1000);setItems(current=>[...current,{...input,id,variant:input.variant??"info"}].slice(-5));},[]);
 useEffect(()=>{const timers=items.filter(item=>item.duration!==0).map(item=>window.setTimeout(()=>dismissToast(item.id),item.variant==="error"?Math.max(item.duration??8000,8000):item.duration??4500));return()=>timers.forEach(window.clearTimeout);},[items,dismissToast]);
 return <ToastContext.Provider value={{toast,dismissToast}}>{children}<div className="pointer-events-none fixed right-3 top-3 z-[100] flex w-[min(24rem,calc(100vw-1.5rem))] flex-col gap-2">{items.map(item=><section key={item.id} role={item.variant==="error"?"alert":"status"} className={"pointer-events-auto flex items-start gap-3 rounded-xl border p-3 shadow-lg "+toastStyles[item.variant??"info"]}><div className="min-w-0 flex-1"><p className="text-sm font-bold">{item.title}</p>{item.message&&<p className="mt-1 text-xs leading-5 opacity-80">{item.message}</p>}</div><button type="button" aria-label="Tutup notifikasi" onClick={()=>dismissToast(item.id)} className="grid h-8 w-8 shrink-0 place-items-center rounded-lg hover:bg-black/5">×</button></section>)}</div></ToastContext.Provider>;
}
export function useToast():ToastContextValue {const context=useContext(ToastContext);if(!context)throw new Error("useToast harus digunakan di dalam ToastProvider.");return context;}
export function Drawer({open,onClose,title,children,className=""}:{open:boolean;onClose:()=>void;title:string;children:ReactNode;className?:string}) {
 const dialogRef = useRef<HTMLElement | null>(null);
 useDialogAccessibility(open,onClose,dialogRef);
 if(!open||typeof document==="undefined")return null;
 return createPortal(<div className="fixed inset-0 z-[75] bg-slate-950/45" onMouseDown={event=>{if(event.target===event.currentTarget)onClose();}}><section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={"absolute inset-x-0 bottom-0 max-h-[90dvh] overflow-y-auto rounded-t-2xl bg-white p-4 shadow-2xl sm:inset-y-0 sm:left-auto sm:right-0 sm:max-h-none sm:w-[min(32rem,92vw)] sm:rounded-none sm:rounded-l-2xl sm:p-6 "+className}><header className="mb-4 flex items-center justify-between gap-3"><h2 className="text-lg font-bold text-slate-900">{title}</h2><button type="button" aria-label="Tutup" onClick={onClose} className="grid min-h-11 min-w-11 place-items-center rounded-xl border border-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#102b5c]/30">×</button></header>{children}</section></div>,document.body);
}
