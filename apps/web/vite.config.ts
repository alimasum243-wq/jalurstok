import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss()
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
