import { useEffect, useRef, useState } from "react";
import { API_URL } from "../lib/api";

type TurnstileApi = {
  render: (container: HTMLElement, options: {
    sitekey: string;
    callback: (token: string) => void;
    "expired-callback": () => void;
    "error-callback": () => void;
    theme: "light" | "dark" | "auto";
  }) => string;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY?.trim() ?? "";

const hostname = typeof window === "undefined" ? "" : window.location.hostname.toLowerCase();
const isProductionDeployment =
  hostname === "jalurstok.my.id" ||
  hostname === "api.jalurstok.my.id" ||
  API_URL === "https://api.jalurstok.my.id";
const isKnownNonProduction =
  API_URL === "https://jalurstok-api-staging.jalurstok.workers.dev" ||
  hostname.endsWith(".jalurstok-web.pages.dev") ||
  hostname === "localhost" ||
  hostname === "127.0.0.1";

// Missing CAPTCHA configuration is tolerated only on recognized non-production deployments.
// Production API/domain and unknown deployments always require Turnstile.
export const TURNSTILE_REQUIRED =
  Boolean(TURNSTILE_SITE_KEY) || isProductionDeployment || !isKnownNonProduction;

let scriptPromise: Promise<void> | null = null;

function loadTurnstile(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.onload = () => window.turnstile ? resolve() : reject(new Error("Turnstile tidak tersedia."));
    script.onerror = () => reject(new Error("Gagal memuat verifikasi keamanan."));
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    scriptPromise = null;
    throw error;
  });

  return scriptPromise;
}

interface TurnstileWidgetProps {
  onToken: (token: string) => void;
}

export function TurnstileWidget({ onToken }: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;
  const [error, setError] = useState("");

  useEffect(() => {
    if (!containerRef.current) return;
    if (!TURNSTILE_SITE_KEY) {
      setError("Verifikasi keamanan belum dikonfigurasi untuk deployment ini. Login sementara dinonaktifkan.");
      onTokenRef.current("");
      return;
    }
    let active = true;
    let widgetId: string | null = null;

    void loadTurnstile().then(() => {
      if (!active || !containerRef.current || !window.turnstile) return;
      widgetId = window.turnstile.render(containerRef.current, {
        sitekey: TURNSTILE_SITE_KEY,
        callback: (token) => {
          if (active) {
            setError("");
            onTokenRef.current(token);
          }
        },
        "expired-callback": () => {
          if (active) onTokenRef.current("");
        },
        "error-callback": () => {
          if (active) {
            onTokenRef.current("");
            setError("Verifikasi gagal dimuat. Muat ulang halaman lalu coba kembali.");
          }
        },
        theme: "light"
      });
    }).catch(() => {
      if (active) {
        onTokenRef.current("");
        setError("Verifikasi keamanan tidak dapat dimuat. Periksa koneksi lalu muat ulang halaman.");
      }
    });

    return () => {
      active = false;
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, []);

  return <div className="space-y-1">
    <div ref={containerRef} className="flex min-h-[66px] justify-center" />
    {error && <p role="alert" aria-live="polite" className="rounded-lg bg-rose-50 px-3 py-2 text-center text-xs text-rose-700">{error}</p>}
  </div>;
}
