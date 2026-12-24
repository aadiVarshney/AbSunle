import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_KEY, EMAIL_DOMAIN } from './config.js';

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});

export const normalizeUsername = (u) => (u || '').trim().toLowerCase();
export const usernameToEmail = (u) => `${normalizeUsername(u)}@${EMAIL_DOMAIN}`;
export const emailToUsername = (e) => (e || '').split('@')[0];

// Shared app state
export const state = {
  profile: null,          // row from public.profiles for the signed-in user
  online: new Set(),      // user ids currently online (Realtime Presence)
  settings: null,         // row from public.app_settings
};

// Supabase queries only run when awaited or .then()'d. Use fire() for
// "send and don't wait" calls (read receipts etc.) so they actually execute.
export const fire = (query) =>
  query.then(({ error }) => { if (error) console.warn('[supabase]', error.message); });
