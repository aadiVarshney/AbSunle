import { sb, state, usernameToEmail, normalizeUsername } from './supabase.js';

const PIN_RE = /^\d{6}$/;

function niceError(err) {
  const m = err?.message || String(err);
  if (/invalid login credentials/i.test(m)) return 'Wrong username or PIN';
  if (/rate limit|too many/i.test(m)) return 'Too many attempts. Wait a few minutes and try again.';
  if (/email address .* invalid|invalid email/i.test(m)) return 'Supabase rejected the login domain. See guide → Troubleshooting (EMAIL_DOMAIN).';
  if (/password should be at least/i.test(m)) return 'PIN must be 6 digits';
  return m;
}

/** First-time join: invite code + username + display name + 6-digit PIN. */
export async function join({ code, username, displayName, pin }) {
  username = normalizeUsername(username);
  if (!PIN_RE.test(pin)) throw new Error('PIN must be exactly 6 digits');

  // 1) Cheap pre-check so we don't create an auth user for a bad code / taken name
  const { data: verdict, error: e1 } = await sb.rpc('check_join', { p_code: code, p_username: username });
  if (e1) throw new Error(niceError(e1));
  if (verdict !== 'ok') throw new Error(verdict);

  // 2) Create the auth account (email confirmation must be OFF in Supabase)
  const email = usernameToEmail(username);
  const { data, error } = await sb.auth.signUp({ email, password: pin });
  if (error) {
    if (/already registered|already exists/i.test(error.message)) {
      // A previous join attempt created the auth user but didn't finish. Same PIN → continue.
      const r = await sb.auth.signInWithPassword({ email, password: pin });
      if (r.error) throw new Error('Username is taken');
    } else {
      throw new Error(niceError(error));
    }
  } else if (!data.session) {
    throw new Error('Turn OFF "Confirm email" in Supabase → Authentication → Sign In / Providers → Email.');
  }

  // 3) Use the invite code + create the profile (atomic, server-side)
  const { error: e2 } = await sb.rpc('redeem_invite_code', {
    p_code: code, p_username: username, p_display_name: displayName,
  });
  if (e2) {
    await sb.auth.signOut();
    throw new Error(niceError(e2));
  }
}

/** Returning user or new phone: username + PIN. */
export async function login({ username, pin }) {
  if (!PIN_RE.test(pin)) throw new Error('PIN must be exactly 6 digits');
  const { error } = await sb.auth.signInWithPassword({ email: usernameToEmail(username), password: pin });
  if (error) throw new Error(niceError(error));
}

export async function logout() {
  await sb.removeAllChannels();
  await sb.auth.signOut();
  state.profile = null;
}

/** Returns the signed-in user's profile row, or null if they never finished joining. */
export async function loadProfile() {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return null;
  const { data, error } = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (error) throw error;
  return data;
}
