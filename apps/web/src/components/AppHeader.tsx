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
      <img
        src="/logo/jalurstok-logo.svg"
        alt="JalurStok"
        className="h-6 w-auto max-w-[92px] shrink-0 object-contain sm:h-7 sm:max-w-[124px]"
      />
      {logoUrl && <>
        <span aria-hidden="true" className="h-7 shrink-0 border-l border-slate-200 pl-2" />
        <img
          src={logoUrl}
          alt={businessName ? `Logo ${businessName}` : "Logo usaha"}
          className="h-8 w-8 shrink-0 rounded-lg border border-slate-200 bg-white object-contain p-0.5"
        />
      </>}
      <div className="flex min-w-0 items-center gap-1.5">
        <p className="min-w-0 truncate text-sm font-bold text-slate-950">{businessName}</p>
        <span aria-hidden="true" className="shrink-0 text-slate-300">·</span>
        <MapPin size={12} className="shrink-0 text-slate-500" />
        <p className="min-w-0 truncate text-xs text-slate-500">{locationName || "Semua Lokasi"}</p>
      </div>
    </div>
    {!isOnline && <span role="status" className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700"><WifiOff size={14}/>Koneksi terputus</span>}
  </div>;
}
