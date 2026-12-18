"use client";

import { createClient } from "@supabase/supabase-js";

let browserSupabase: ReturnType<typeof createClient> | null = null;

export function createBrowserSupabase() {
  if (browserSupabase) return browserSupabase;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error("Supabase environment variables are not configured.");
  }

  let tabId = crypto.randomUUID();
  if (typeof sessionStorage !== "undefined") {
    tabId = sessionStorage.getItem("hellostranger_tab_id") || tabId;
    sessionStorage.setItem("hellostranger_tab_id", tabId);
  }

  browserSupabase = createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storage: typeof sessionStorage !== "undefined" ? sessionStorage : undefined,
      storageKey: `sb-${tabId}-auth-token`,
    },
  });
  return browserSupabase;
}
