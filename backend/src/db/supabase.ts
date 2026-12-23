import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { ENV } from "../config/env";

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

export function createSupabaseUserClient(accessToken?: string): SupabaseClient {
  return createClient(ENV.SUPABASE_URL, ENV.SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    ...(accessToken
      ? {
          global: {
            headers: {
              Authorization: `Bearer ${accessToken}`,
            },
          },
        }
      : {}),
  });
}

// Temporary alias so legacy unmounted files still compile until M3 removes them.
export const supabase = supabaseAdmin;
