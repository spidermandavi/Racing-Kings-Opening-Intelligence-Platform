import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL?.trim() || 'https://fxjkrrybzhriytyoxdfn.supabase.co');
const publishableKey = (
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
  import.meta.env.VITE_SUPABASE_ANON_KEY ??
  'sb_publishable_7_PfRa5Ednj67yMmRSbplg_jiKckw7i'
).trim();

const looksConfigured =
  /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(supabaseUrl) &&
  publishableKey.length > 20 &&
  !publishableKey.toLowerCase().includes('replace_me');

export const supabase: SupabaseClient | null = looksConfigured
  ? createClient(supabaseUrl, publishableKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export const isSupabaseConfigured = Boolean(supabase);
