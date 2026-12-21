import { LogOut, MapPin, WifiOff } from "lucide-react";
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
};

export default function AppHeader({ businessName, logoUrl, locationName, userName, roleLabel, isOnline, onSignOut, signOutLoading = false, showSignOut = false }: AppHeaderProps) {
  return <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-3 sm:px-4">
    <div className="flex min-w-0 items-center gap-2 sm:gap-3">
      <img
        src="/logo/jalurstok-logo.svg"
        alt="JalurStok"
        className="h-7 w-auto max-w-[135px] shrink-0 object-contain sm:h-8 sm:max-w-[155px]"
      />
      {logoUrl && <>
        <span aria-hidden="true" className="h-8 w-px shrink-0 bg-slate-200" />
        <img
          src={logoUrl}
          alt={businessName ? `Logo ${businessName}` : "Logo usaha"}
          className="h-10 w-10 shrink-0 rounded-lg border border-slate-200 bg-white object-contain p-0.5"
        />
      </>}
      <div className="flex min-w-0 flex-col leading-tight">
        <p className="min-w-0 truncate text-sm font-bold text-slate-950">{businessName}</p>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
          <span className="flex min-w-0 items-center gap-1"><MapPin size={12} className="shrink-0" /><span className="truncate">{locationName || "Semua Lokasi"}</span></span>
          {userName && <span className="min-w-0 truncate font-medium text-slate-600">{userName}{roleLabel ? ` · ${roleLabel}` : ""}</span>}
        </div>
      </div>
    </div>
    <div className="flex shrink-0 items-center gap-2">
      {!isOnline && <span role="status" className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700"><WifiOff size={14}/>Koneksi terputus</span>}
      <BugReportButton compact iconOnly />
      {showSignOut && onSignOut && <button type="button" onClick={onSignOut} disabled={signOutLoading} aria-label="Keluar dari JalurStok" title="Keluar" className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-200 px-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-wait disabled:opacity-50 sm:px-3"><LogOut size={18}/><span className="hidden sm:inline">Keluar</span></button>}
    </div>
  </div>;
}
