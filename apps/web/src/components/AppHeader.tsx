import { LogOut, MapPin, Search, WifiOff } from "lucide-react";
import BugReportButton from "./BugReportButton";

type AppHeaderProps = {
  businessName: string;
  logoUrl: string | null;
  locationName?: string | null;
  userName?: string | null;
  roleLabel?: string | null;
  isOnline: boolean;
  onSignOut?: () => void;
  signOutLoading?: boolean;
  showSignOut?: boolean;
  onSearchMenu?: () => void;
};

export default function AppHeader({ businessName, logoUrl, locationName, userName, roleLabel, isOnline, onSignOut, signOutLoading = false, showSignOut = false, onSearchMenu }: AppHeaderProps) {
  return <div className="mx-auto flex min-h-16 max-w-7xl items-center justify-between gap-2 border-b border-slate-100/80 px-3 py-2 sm:gap-3 sm:px-4">
    <div className="flex min-w-0 items-center gap-1.5 sm:gap-3">
      <img
        src="/logo/jalurstok-logo.svg"
        alt="JalurStok"
        className={`h-7 w-auto shrink-0 object-contain sm:h-8 sm:max-w-[155px] ${logoUrl ? "hidden sm:block" : "max-w-[108px]"}`}
      />
      {logoUrl && <>
        <span aria-hidden="true" className="hidden h-8 w-px shrink-0 bg-slate-200 sm:block" />
        <img
          src={logoUrl}
          alt={businessName ? `Logo ${businessName}` : "Logo usaha"}
          className="h-9 w-9 shrink-0 rounded-lg border border-slate-200 bg-white object-contain p-0.5 sm:h-10 sm:w-10"
        />
      </>}
      <div className="flex min-w-0 flex-1 flex-col leading-tight">
        <p title={businessName} className="min-w-0 line-clamp-2 break-words text-sm font-bold leading-5 text-slate-950 sm:text-base">{businessName}</p>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
          <span className="flex min-w-0 items-center gap-1"><MapPin size={12} className="shrink-0" /><span title={locationName || "Semua Lokasi"} className="truncate">{locationName || "Semua Lokasi"}</span></span>
          {userName && <span title={`${userName}${roleLabel ? ` · ${roleLabel}` : ""}`} className="hidden min-w-0 truncate font-medium text-slate-600 sm:inline">{userName}{roleLabel ? ` · ${roleLabel}` : ""}</span>}
        </div>
      </div>
    </div>
    <div className="flex shrink-0 items-center gap-1.5">
      {!isOnline && <span role="status" className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-50 px-2 py-1.5 text-xs font-semibold text-rose-700 sm:gap-1.5 sm:px-3"><WifiOff size={14}/>Koneksi terputus</span>}
      {onSearchMenu && <button type="button" onClick={onSearchMenu} aria-label="Cari menu" title="Cari menu" className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 md:hidden"><Search size={18}/></button>}
      <BugReportButton compact iconOnly />
      {showSignOut && onSignOut && <button type="button" onClick={onSignOut} disabled={signOutLoading} aria-label="Keluar dari JalurStok" title="Keluar" className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-200 px-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-wait disabled:opacity-50 sm:px-3"><LogOut size={18}/><span className="hidden sm:inline">Keluar</span></button>}
    </div>
  </div>;
}
