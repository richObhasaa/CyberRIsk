import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { ENV } from "../config/env";
import { normalizeIp } from "../middleware/clientIp";

export const SUPABASE_URL = ENV.SUPABASE_URL;

export const supabaseAdmin: SupabaseClient = createClient(
  ENV.SUPABASE_URL,
  ENV.SUPABASE_SECRET_KEY,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  }
);

export function createSupabaseUserClient(
  accessToken?: string,
  options?: { clientIp?: string | null }
): SupabaseClient {
  const headers: Record<string, string> = {};
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const normalizedIp = normalizeIp(options?.clientIp);
  const useForwardedIp = Boolean(normalizedIp && !accessToken);
  if (useForwardedIp && normalizedIp) {
    headers["Sb-Forwarded-For"] = normalizedIp;
  }

  const apiKey = useForwardedIp
    ? ENV.SUPABASE_SECRET_KEY
    : ENV.SUPABASE_PUBLISHABLE_KEY;

  return createClient(ENV.SUPABASE_URL, apiKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    ...(Object.keys(headers).length > 0 ? { global: { headers } } : {}),
  });
}

// Temporary alias so legacy unmounted files still compile until M3 removes them.
export const supabase = supabaseAdmin;
