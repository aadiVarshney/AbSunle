import { sb } from './supabase.js';
import { el, show, toast, registerSW, applyTheme, fmtDay, fmtTime } from './ui.js';
import { login, logout, loadProfile } from './auth.js';

const $ = (id) => document.getElementById(id);
let users = [];

// Invite codes like CHAT-7KQ2M9XA (no 0/O/1/I to avoid confusion). 32^8 ≈ 10^12 combinations.
function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return 'CHAT-' + [...bytes].map((b) => A[b % A.length]).join('');
}
const mb = (b) => `${(b / 1048576).toFixed(1)} MB`;
const when = (ts) => (ts ? `${fmtDay(ts)} ${fmtTime(ts)}` : '—');

// ------------------------------------------------------------------ stats
async function loadStats() {
  const { data, error } = await sb.rpc('admin_stats');
  if (error) return toast(error.message);
  const items = [
    [data.users, 'users'],
    [data.active_24h, 'active last 24 h'],
    [data.messages, 'messages'],
    [data.messages_24h, 'messages last 24 h'],
    [`${mb(data.db_bytes)} / 500`, 'database'],
    [`${mb(data.storage_bytes)} / 1024`, 'file storage'],
  ];
  $('stats').replaceChildren(...items.map(([v, label]) => {
    const s = el('div', 'stat');
    s.append(el('b', '', String(v)), el('span', '', label));
    return s;
  }));
}

// ------------------------------------------------------------------ invite codes
async function loadGroups() {
  const { data } = await sb.from('conversations').select('id, name').eq('is_group', true).order('name');
  const sel = $('inv-group');
  sel.replaceChildren(el('option', '', 'No auto-join group'));
  sel.firstChild.value = '';
  (data || []).forEach((g) => { const o = el('option', '', `Auto-join: ${g.name}`); o.value = g.id; sel.append(o); });
}

async function loadCodes() {
  const { data, error } = await sb.from('invite_codes').select('*').order('created_at', { ascending: false }).limit(50);
  if (error) return toast(error.message);
  const { data: reds } = await sb.from('invite_redemptions').select('code, redeemed_at, profiles(username)');
  const byCode = new Map();
  (reds || []).forEach((r) => { if (!byCode.has(r.code)) byCode.set(r.code, []); byCode.get(r.code).push(r); });

  $('codes').replaceChildren(...data.map((c) => {
    const expired = c.expires_at && Date.parse(c.expires_at) < Date.now();
    const usedUp = c.uses_count >= c.max_uses;
    const status = c.revoked ? ['revoked', 'bad'] : expired ? ['expired', 'bad'] : usedUp ? ['used up', ''] : ['active', 'good'];
    const item = el('div', 'item');
    const top = el('div', 'top');
    top.append(el('code', '', c.code), el('span', `tag ${status[1]}`, status[0]));
    item.append(top);
    item.append(el('div', 'muted small',
      `${c.uses_count}/${c.max_uses} used · expires ${c.expires_at ? when(c.expires_at) : 'never'}`));
    const who = (byCode.get(c.code) || []).map((r) => `@${r.profiles?.username ?? '?'}`).join(', ');
    if (who) item.append(el('div', 'muted small', `Joined: ${who}`));
    const actions = el('div', 'actions');
    const share = el('button', '', 'Share');
    share.onclick = () => shareCode(c.code);
    actions.append(share);
    if (!c.revoked && !usedUp) {
      const rv = el('button', '', 'Revoke');
      rv.onclick = async () => {
        const { error: e } = await sb.from('invite_codes').update({ revoked: true }).eq('code', c.code);
        e ? toast(e.message) : loadCodes();
      };
      actions.append(rv);
    }
    item.append(actions);
    return item;
  }));
  if (!data.length) $('codes').replaceChildren(el('p', 'muted small', 'No codes yet.'));
}

async function shareCode(code) {
  const url = new URL('./', location.href).href;
  const text = `Join me on Mini WhatsApp!\n1. Open ${url}\n2. Install it (Add to Home Screen)\n3. Join with invite code: ${code}`;
  try {
    if (navigator.share) await navigator.share({ text });
    else { await navigator.clipboard.writeText(text); toast('Invite copied'); }
  } catch { /* user cancelled */ }
}

async function createCode() {
  const me = await loadProfile();
  const days = Number($('inv-days').value) || 0;
  const row = {
    code: newCode(),
    created_by: me.id,
    max_uses: Math.max(1, Number($('inv-uses').value) || 1),
    expires_at: days > 0 ? new Date(Date.now() + days * 864e5).toISOString() : null,
    auto_join_conversation_id: $('inv-group').value || null,
  };
  const { error } = await sb.from('invite_codes').insert(row);
  if (error) return toast(error.message);
  await loadCodes();
  shareCode(row.code);
}

// ------------------------------------------------------------------ users
async function loadUsers() {
  const { data, error } = await sb.rpc('admin_list_users');
  if (error) return toast(error.message);
  users = data;
  renderUsers();
}

function renderUsers() {
  const f = $('user-filter').value.toLowerCase();
  const list = users.filter((u) => !f || u.username.includes(f) || u.display_name.toLowerCase().includes(f));
  $('users').replaceChildren(...list.map((u) => {
    const item = el('div', 'item');
    const top = el('div', 'top');
    const name = el('div');
    name.append(el('strong', '', u.display_name), el('span', 'muted small', ` @${u.username}`));
    const tags = el('div', 'inline');
    if (u.is_admin) tags.append(el('span', 'tag good', 'admin'));
    if (u.is_banned) tags.append(el('span', 'tag bad', 'banned'));
    if (u.is_muted) tags.append(el('span', 'tag bad', 'muted'));
    top.append(name, tags);
    item.append(top, el('div', 'muted small', `Joined ${when(u.created_at)} · last seen ${when(u.last_seen)}`));

    const actions = el('div', 'actions');
    const ban = el('button', '', u.is_banned ? 'Unban' : 'Ban');
    ban.onclick = () => setFlags(u, !u.is_banned, u.is_muted);
    const mute = el('button', '', u.is_muted ? 'Unmute' : 'Mute');
    mute.onclick = () => setFlags(u, u.is_banned, !u.is_muted);
    const reset = el('button', '', 'Reset PIN');
    reset.onclick = () => resetPin(u);
    if (!u.is_admin) actions.append(ban, mute);
    actions.append(reset);
    item.append(actions);
    return item;
  }));
}

async function setFlags(u, banned, muted) {
  if (banned && !u.is_banned && !confirm(`Ban @${u.username}? They lose access immediately.`)) return;
  const { error } = await sb.rpc('admin_set_user_flags', { p_user: u.id, p_banned: banned, p_muted: muted });
  if (error) return toast(error.message);
  loadUsers();
}

async function resetPin(u) {
  const pin = prompt(`New 6-digit PIN for @${u.username}:`);
  if (pin === null) return;
  if (!/^\d{6}$/.test(pin)) return toast('PIN must be exactly 6 digits');
  const { data, error } = await sb.functions.invoke('reset-pin', { body: { user_id: u.id, new_pin: pin } });
  if (error || data?.error) return toast(data?.error || error.message || 'Reset failed — is the reset-pin function deployed?');
  toast(`PIN reset. Tell @${u.username} their new PIN privately.`);
}

// ------------------------------------------------------------------ app switches
async function loadSwitches() {
  const { data } = await sb.from('app_settings').select('*').eq('id', 1).single();
  if (!data) return;
  $('sw-maint').checked = data.maintenance_mode;
  $('sw-signups').checked = data.signups_open;
  $('sw-media').checked = data.media_uploads_enabled;
  $('sw-announce').value = data.announcement || '';
}

async function saveSwitches() {
  const { error } = await sb.from('app_settings').update({
    maintenance_mode: $('sw-maint').checked,
    signups_open: $('sw-signups').checked,
    media_uploads_enabled: $('sw-media').checked,
    announcement: $('sw-announce').value.trim() || null,
  }).eq('id', 1);
  toast(error ? error.message : 'Switches saved');
}

// ------------------------------------------------------------------ boot
async function enterAdmin() {
  const p = await loadProfile();
  if (!p?.is_admin) {
    await logout();
    $('auth-error').textContent = 'This account is not an admin.';
    show('screen-auth');
    return;
  }
  show('screen-admin');
  await Promise.all([loadStats(), loadGroups(), loadCodes(), loadUsers(), loadSwitches()]);
}

async function boot() {
  applyTheme();
  registerSW().catch(() => {});

  $('form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await login(Object.fromEntries(new FormData(e.target)));
      await enterAdmin();
    } catch (err) { $('auth-error').textContent = err.message; }
  });
  $('btn-logout').onclick = async () => { await logout(); location.reload(); };
  $('btn-refresh').onclick = enterAdmin;
  $('btn-new-code').onclick = createCode;
  $('btn-save-settings').onclick = saveSwitches;
  $('user-filter').oninput = renderUsers;

  const { data: { session } } = await sb.auth.getSession();
  if (session) await enterAdmin(); else show('screen-auth');
  document.body.classList.remove('loading');
}

boot();
