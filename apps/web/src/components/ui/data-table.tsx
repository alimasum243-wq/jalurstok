import { useEffect, useMemo, useState, type ReactNode } from "react";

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
    <div className="flex flex-wrap items-center justify-between gap-2">{searchable&&<input type="search" value={searchText} onChange={event=>{setSearchText(event.target.value);setPage(0);}} placeholder={searchPlaceholder} aria-label={searchPlaceholder} className="min-h-11 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm tabular-nums transition-colors hover:border-slate-400 focus:border-js-navy focus:outline-none focus:ring-2 focus:ring-js-navy/20 sm:max-w-xs"/>}<p className="text-xs text-slate-500">{sortedRows.length.toLocaleString("id-ID")} baris</p><div className="flex items-center gap-2">{columns.some(column => column.hideable) && <div className="hidden sm:block">{columnSettings}</div>}<label className="flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-600">Baris<select aria-label="Jumlah baris per halaman" value={pageSize} onChange={event => { setPageSize(Number(event.target.value)); setPage(0); }} className="min-h-9 bg-transparent font-semibold text-slate-800">{pageSizeOptions.map(size => <option key={size} value={size}>{size}</option>)}</select></label></div></div>
    <div className="hidden overflow-x-auto rounded-2xl border border-slate-200 bg-white sm:block"><table className="w-full min-w-[640px] text-sm"><thead className="sticky top-0 z-10 bg-slate-50/95 text-xs font-bold uppercase tracking-wide text-slate-500"><tr>{visibleColumns.map(column => <th key={column.key} scope="col" aria-sort={sort?.key === column.key ? sort.direction === "asc" ? "ascending" : "descending" : undefined} className={`px-3 py-3 tabular-nums ${column.align === "right" ? "text-right" : column.align === "center" ? "text-center" : "text-left"}`}>{column.sortValue ? <button type="button" onClick={() => toggleSort(column.key)} className="inline-flex min-h-8 items-center gap-1 font-semibold hover:text-slate-900">{column.label}<span aria-hidden="true">{sort?.key === column.key ? sort.direction === "asc" ? "↑" : "↓" : "↕"}</span></button> : column.label}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{pageRows.map(row => <tr key={rowKey(row)} className="align-top transition-colors hover:bg-slate-50">{visibleColumns.map(column => <td key={column.key} className={`px-3 py-3 tabular-nums ${column.align === "right" ? "text-right" : column.align === "center" ? "text-center" : "text-left"}`}>{column.render(row)}</td>)}</tr>)}</tbody></table>{!pageRows.length && <div className="p-8 text-center text-sm text-slate-500">{empty}</div>}</div>
    <div className="space-y-3 sm:hidden">{renderMobileCard ? pageRows.map(row => <div key={rowKey(row)}>{renderMobileCard(row)}</div>) : pageRows.map(row => <article key={rowKey(row)} className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[var(--shadow-js-card)]">{visibleColumns.map(column => <div key={column.key} className="flex items-start justify-between gap-3 border-b border-slate-100 py-2 last:border-0"><span className="text-xs text-slate-500">{column.label}</span><span className="min-w-0 text-right text-sm">{column.render(row)}</span></div>)}</article>)}{!pageRows.length && <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">{empty}</div>}</div>
    <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-slate-500">Halaman {safePage + 1} dari {pageCount}</p><div className="flex gap-2"><button type="button" disabled={safePage === 0} onClick={() => setPage(current => Math.max(0, current - 1))} className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-40">Sebelumnya</button><button type="button" disabled={safePage >= pageCount - 1} onClick={() => setPage(current => Math.min(pageCount - 1, current + 1))} className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-40">Berikutnya</button></div></div>
    {loading && <div className="pointer-events-none absolute inset-0 rounded-2xl bg-white/45" aria-label="Memperbarui data"><div className="h-1 animate-pulse rounded-full bg-teal-500"/></div>}
  </section>;
}
