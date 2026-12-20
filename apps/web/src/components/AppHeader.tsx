import { MapPin, WifiOff } from "lucide-react";

type AppHeaderProps = {
  businessName: string;
  logoUrl: string | null;
  locationName?: string | null;
  isOnline: boolean;
};

export default function AppHeader({ businessName, logoUrl, locationName, isOnline }: AppHeaderProps) {
  return <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-3 sm:px-4">
    <div className="flex min-w-0 items-center gap-2 sm:gap-3">
      {logoUrl ? <img src={logoUrl} alt={businessName ? `Logo ${businessName}` : "Logo usaha"} className="h-9 w-9 shrink-0 rounded-lg border border-slate-200 bg-white object-contain p-0.5"/> : <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#102b5c] text-sm font-bold text-white">JS</span>}
      <div className="min-w-0">
        <p className="truncate text-sm font-bold text-slate-950">{businessName}</p>
        <p className="flex min-w-0 items-center gap-1 truncate text-xs text-slate-500"><span className="shrink-0 font-semibold text-[#102b5c]">JalurStok</span><span aria-hidden="true" className="shrink-0">·</span><MapPin size={12} className="shrink-0"/><span className="truncate">{locationName || "Semua Lokasi"}</span></p>
      </div>
    </div>
    {!isOnline && <span role="status" className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700"><WifiOff size={14}/>Koneksi terputus</span>}
  </div>;
}
