import { sb, state, emailToUsername, fire } from './supabase.js';
import { show, toast, registerSW, applyTheme, setTheme } from './ui.js';
import { join, login, logout, loadProfile } from './auth.js';
import { initChats, refreshChatList, startInbox } from './chats.js';
import { initMessages, closeRoom } from './messages.js';
import { APP_VERSION } from './config.js';

const $ = (id) => document.getElementById(id);

// ------------------------------------------------------------------ auth screen
function setAuthTab(tab) {
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $('form-join').hidden = tab !== 'join';
  $('form-login').hidden = tab !== 'login';
  $('auth-error').textContent = '';
}

function busy(form, on) {
  form.querySelectorAll('button, input').forEach((n) => { n.disabled = on; });
}

function wireAuth() {
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => setAuthTab(b.dataset.tab)));

  $('form-join').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const v = Object.fromEntries(new FormData(f));
    if (v.pin !== v.pin2) { $('auth-error').textContent = 'PINs do not match'; return; }
    busy(f, true);
    try {
      await join(v);
      await enter();
    } catch (err) {
      $('auth-error').textContent = err.message;
    } finally { busy(f, false); }
  });

  $('form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const v = Object.fromEntries(new FormData(f)); // read BEFORE disabling the inputs
    busy(f, true);
    try {
      await login(v);
      await enter();
    } catch (err) {
      $('auth-error').textContent = err.message;
    } finally { busy(f, false); }
  });
}

// ------------------------------------------------------------------ after sign-in
let heartbeat = null;
let started = false;

async function enter() {
  const profile = await loadProfile();
  if (!profile) {
    // Auth account exists but the invite was never redeemed: finish joining.
    const { data: { user } } = await sb.auth.getUser();
    await sb.auth.signOut();
    setAuthTab('join');
    $('form-join').username.value = emailToUsername(user?.email);
    $('auth-error').textContent = 'Finish joining: enter your invite code and the same PIN.';
    show('screen-auth');
    return;
  }
  if (profile.is_banned) {
    await sb.auth.signOut();
    $('auth-error').textContent = 'This account has been blocked by the admin.';
    show('screen-auth');
    return;
  }

  state.profile = profile;
  await loadAppSettings();
  if (!started) {
    started = true;
    startPresence();
    startInbox();
    startHeartbeat();
  }
  fire(sb.rpc('mark_delivered'));
  await refreshChatList();
  fillSettings();
  show('screen-chats');
}

async function loadAppSettings() {
  const { data } = await sb.from('app_settings').select('*').eq('id', 1).maybeSingle();
  state.settings = data;
  const a = $('announcement');
  const text = data?.maintenance_mode
    ? 'The app is under maintenance. Sending is paused for a little while.'
    : data?.announcement;
  a.hidden = !text;
  a.textContent = text || '';
}

function startPresence() {
  const ch = sb.channel('online', { config: { presence: { key: state.profile.id } } });
  ch.on('presence', { event: 'sync' }, () => {
    state.online = new Set(Object.keys(ch.presenceState()));
    document.dispatchEvent(new Event('presence'));
  }).subscribe(async (status) => {
    if (status === 'SUBSCRIBED') await ch.track({ at: Date.now() });
  });
}

function startHeartbeat() {
  const ping = () => {
    if (state.profile) sb.from('profiles').update({ last_seen: new Date().toISOString() }).eq('id', state.profile.id).then(() => {});
  };
  ping();
  heartbeat = setInterval(ping, 60_000);
  document.addEventListener('visibilitychange', () => {
    ping();
    if (document.visibilityState === 'visible' && state.profile) {
      fire(sb.rpc('mark_delivered'));
      refreshChatList();
      loadAppSettings();
    }
  });
}

// ------------------------------------------------------------------ settings
function fillSettings() {
  const p = state.profile;
  $('set-display').value = p.display_name;
  $('set-about').value = p.about || '';
  $('set-username').textContent = `@${p.username}`;
  $('set-version').textContent = APP_VERSION;
  $('set-dark').checked = document.documentElement.dataset.theme === 'dark';
}

function wireSettings() {
  $('btn-settings').addEventListener('click', () => { fillSettings(); show('screen-settings'); });
  $('form-settings').addEventListener('submit', async (e) => {
    e.preventDefault();
    const display_name = $('set-display').value.trim();
    const about = $('set-about').value.trim();
    const { error } = await sb.from('profiles').update({ display_name, about }).eq('id', state.profile.id);
    if (error) return toast(error.message);
    Object.assign(state.profile, { display_name, about });
    toast('Profile saved');
  });
  $('set-dark').addEventListener('change', (e) => setTheme(e.target.checked ? 'dark' : 'light'));
  $('btn-logout').addEventListener('click', async () => {
    if (!confirm('Log out? You can log back in with your username and PIN.')) return;
    clearInterval(heartbeat);
    await closeRoom();
    await logout();
    location.reload();
  });
}

// ------------------------------------------------------------------ navigation
function wireNavigation() {
  document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', () => history.back()));
  window.addEventListener('popstate', async () => {
    if (!state.profile) return show('screen-auth', { push: false });
    await closeRoom();
    show('screen-chats', { push: false });
    refreshChatList();
  });
}

// ------------------------------------------------------------------ boot
async function boot() {
  applyTheme();
  registerSW().catch(() => {});
  wireAuth();
  wireSettings();
  wireNavigation();
  initChats();
  initMessages();

  const { data: { session } } = await sb.auth.getSession();
  if (session) {
    try { await enter(); } catch (err) { toast(err.message); show('screen-auth'); }
  } else {
    show('screen-auth');
  }
  document.body.classList.remove('loading');
}

boot();
