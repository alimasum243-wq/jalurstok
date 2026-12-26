import { useEffect, useState } from "react";
import { Download, X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

function isStandaloneDisplay(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const displayModeStandalone = window.matchMedia?.("(display-mode: standalone)").matches ?? false;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return displayModeStandalone || iosStandalone;
}

export default function InstallAppGuide() {
  const [isInstalled, setIsInstalled] = useState(isStandaloneDisplay);
  const [isOpen, setIsOpen] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(display-mode: standalone)");
    const updateInstalledState = () => {
      const standalone = mediaQuery.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
      setIsInstalled(standalone);
      if (standalone) setIsOpen(false);
    };
    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
      setIsOpen(false);
    };

    updateInstalledState();
    mediaQuery.addEventListener("change", updateInstalledState);
    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);

    return () => {
      mediaQuery.removeEventListener("change", updateInstalledState);
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  const handleInstall = async () => {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      await installPrompt.userChoice;
    } finally {
      setInstallPrompt(null);
      setIsOpen(false);
    }
  };

  if (isInstalled) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-lg px-1 py-1 text-xs font-semibold text-[#0D9488] underline decoration-[#0D9488]/50 underline-offset-4 transition hover:text-[#0f766e]"
      >
        <Download size={14} />
        Pasang di layar utama HP
      </button>

      {isOpen && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/50 p-3 sm:items-center sm:p-5" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setIsOpen(false);
        }}>
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-guide-title"
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl sm:p-6"
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 id="install-guide-title" className="text-lg font-extrabold text-[#102b5c]">Pasang JalurStok di HP</h2>
                <p className="mt-1 text-sm leading-6 text-slate-600">Buka JalurStok lebih cepat dari layar utama.</p>
              </div>
              <button type="button" onClick={() => setIsOpen(false)} aria-label="Tutup panduan pemasangan" className="grid min-h-10 min-w-10 place-items-center rounded-xl text-slate-500 transition hover:bg-slate-100">
                <X size={19} />
              </button>
            </div>

            {installPrompt ? (
              <div className="space-y-4">
                <p className="text-sm leading-6 text-slate-600">Perangkat ini mendukung pemasangan otomatis. Pilih tombol berikut untuk melanjutkan.</p>
                <button type="button" onClick={() => void handleInstall()} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0D9488] px-4 py-3 text-sm font-bold text-white transition hover:bg-[#0f766e]">
                  <Download size={17} />
                  Pasang Sekarang
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-xl bg-slate-50 p-4">
                  <h3 className="text-sm font-bold text-[#102b5c]">Android (Chrome)</h3>
                  <ol className="mt-2 list-inside list-decimal space-y-1.5 text-sm leading-6 text-slate-600">
                    <li>Ketuk menu ⋮ → "Instal dan buat pintasan".</li>
                    <li>Pilih "Instal".</li>
                  </ol>
                </div>
                <div className="rounded-xl bg-slate-50 p-4">
                  <h3 className="text-sm font-bold text-[#102b5c]">iPhone/iPad (Safari)</h3>
                  <ol className="mt-2 list-inside list-decimal space-y-1.5 text-sm leading-6 text-slate-600">
                    <li>Ketuk ikon Bagikan → "Tambah ke Layar Utama".</li>
                    <li>Ketuk "Tambah".</li>
                  </ol>
                </div>
                <button type="button" onClick={() => setIsOpen(false)} className="min-h-11 w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-[#102b5c] transition hover:bg-slate-50">
                  Mengerti
                </button>
              </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}
