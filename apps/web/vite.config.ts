import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
\nexport default defineConfig({\n  plugins: [react(), tailwindcss()]\n});\n