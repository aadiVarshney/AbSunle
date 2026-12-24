// ============================================================
// The ONLY file you need to edit before deploying.
// Supabase → Project Settings → API (or "API Keys")
// ============================================================


// Project URL, e.g. https://abcdefghijklmno.supabase.co
export const SUPABASE_URL = 'https://vxnbefthnextyfasczqr.supabase.co';

// The PUBLIC key: "anon public" (starts with eyJ...) or "publishable" (starts with sb_publishable_...).
// NEVER put the service_role / secret key here — this file is public on GitHub Pages.
export const SUPABASE_KEY = 'sb_publishable_Dfs6WqKSaVlrsVqEJYdprA_rg7Ak990';

// Usernames are turned into fake emails like rahul@minichat.local for Supabase Auth.
// No email is ever sent. Change only if Supabase rejects this domain (see guide → Troubleshooting),
// and never change it after people have joined (their logins would stop matching).
export const EMAIL_DOMAIN = 'minichat.local';

// Shown in Settings. Bump together with CACHE in sw.js when you release.
export const APP_VERSION = 'v5';
