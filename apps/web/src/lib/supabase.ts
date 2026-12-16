import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL?.trim() ?? "";
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() ?? "";

export const supabaseConfigError = !url || !anon
  ? "Konfigurasi Supabase belum lengkap. Isi VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY pada environment aplikasi."
  : null;

// Keep module initialization safe so the app can render the configuration message.
export const supabase = createClient(
  url || "http://127.0.0.1:54321",
  anon || "missing-supabase-anon-key"
);
