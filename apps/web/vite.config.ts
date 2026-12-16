import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: [
        "favicon.svg",
        "apple-touch-icon.svg",
        "logo/jalurstok-icon.svg",
        "logo/jalurstok-logo.svg",
        "logo/jalurstok-logo-tagline.svg",
        "icon-192.png",
        "icon-512.png"
      ],
      manifest: {
        name: "JalurStok — Satu Aplikasi untuk Usaha Anda",
        short_name: "JalurStok",
        description: "Aplikasi kasir, stok, dan penjualan untuk usaha Anda.",
        theme_color: "#102b5c",
        background_color: "#ffffff",
        display: "standalone",
        icons: [
          { src: "/logo/jalurstok-icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
          { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" }
        ]
      }
    })
  ]
});
