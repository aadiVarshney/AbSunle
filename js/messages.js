import { sb, state, fire } from './supabase.js';
import { el, avatar, fmtTime, fmtDay, fmtLastSeen, show, toast, onLongPress } from './ui.js';

const PAGE = 30;
let room = null; // the open chat

const $ = (id) => document.getElementById(id);
export const currentRoomId = () => room?.id ?? null;

// ------------------------------------------------------------------ open / close
export async function openRoom(chat, { replace = false } = {}) {
  await closeRoom();
  const r = {
    id: chat.conversation_id,
    title: chat.title || 'Chat',
    isGroup: chat.is_group,
    otherId: chat.other_user_id || null,
    members: new Map(),   // user_id -> { user_id, role, last_read_at, last_delivered_at, profiles: {...} }
    list: [],             // messages sorted by id ascending
    oldestId: null,
    hasMore: true,
    loading: false,
    typingName: null,
    typingTimer: null,
    lastTypingSent: 0,
    channel: null,
  };
  room = r;

  $('room-name').textContent = r.title;
  const av = avatar(r.title, chat.avatar_url);
  av.id = 'room-avatar';
  $('room-avatar').replaceWith(av);
  $('room-status').textContent = '';
  $('messages').replaceChildren();
  show('screen-room', { replace });

  await loadMembers(r);
  await loadPage(r);
  if (room !== r) return;
  render();
  scrollToBottom();
  subscribe(r);
  updateStatus();
  fire(sb.rpc('mark_read', { p_conv: r.id }));
}

export async function closeRoom() {
  if (!room) return;
  const r = room;
  room = null;
  clearTimeout(r.typingTimer);
  if (r.channel) await sb.removeChannel(r.channel);
}

// ------------------------------------------------------------------ data
async function loadMembers(r) {
  const { data, error } = await sb
    .from('conversation_members')
    .select('user_id, role, last_read_at, last_delivered_at, profiles(display_name, username, avatar_url, last_seen)')
    .eq('conversation_id', r.id);
  if (error) return toast(error.message);
  r.members = new Map(data.map((m) => [m.user_id, m]));
}

async function loadPage(r) {
  if (r.loading || !r.hasMore) return;
  r.loading = true;
  let q = sb.from('messages').select('*').eq('conversation_id', r.id).order('id', { ascending: false }).limit(PAGE);
  if (r.oldestId) q = q.lt('id', r.oldestId);
  const { data, error } = await q;
  r.loading = false;
  if (error) return toast(error.message);
  data.reverse();
  r.list = data.concat(r.list);
  r.oldestId = r.list[0]?.id ?? null;
  r.hasMore = data.length === PAGE;
}

// ------------------------------------------------------------------ realtime
function subscribe(r) {
  const filter = `conversation_id=eq.${r.id}`;
  r.channel = sb
    .channel(`room:${r.id}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter }, (p) => {
      if (room === r) onNewMessage(p.new);
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter }, (p) => {
      if (room !== r) return;
      const i = r.list.findIndex((m) => m.id === p.new.id);
      if (i >= 0) { r.list[i] = { ...r.list[i], ...p.new }; render(); }
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'conversation_members', filter }, (p) => {
      if (room !== r) return;
      const m = r.members.get(p.new.user_id);
      if (m) { Object.assign(m, p.new); render(); } // ticks change
    })
    .on('broadcast', { event: 'typing' }, ({ payload }) => {
      if (room !== r || payload.user_id === state.profile.id) return;
      r.typingName = payload.name;
      updateStatus();
      clearTimeout(r.typingTimer);
      r.typingTimer = setTimeout(() => { r.typingName = null; updateStatus(); }, 3000);
    })
    .subscribe();
}

function onNewMessage(m) {
  const r = room;
  if (r.list.some((x) => x.id === m.id)) return;
  const nearBottom = isNearBottom();
  r.list.push(m);
  if (m.sender_id !== state.profile.id) {
    r.typingName = null;
    updateStatus();
    if (document.visibilityState === 'visible') fire(sb.rpc('mark_read', { p_conv: r.id }));
  }
  render();
  if (nearBottom || m.sender_id === state.profile.id) scrollToBottom();
}

// ------------------------------------------------------------------ rendering
function tick(m) {
  const others = [...room.members.values()].filter((x) => x.user_id !== state.profile.id);
  const t = Date.parse(m.created_at);
  if (!others.length) return { cls: '', txt: '✓' };
  if (others.every((o) => Date.parse(o.last_read_at) >= t)) return { cls: 'read', txt: '✓✓' };
  if (others.every((o) => Date.parse(o.last_delivered_at) >= t)) return { cls: '', txt: '✓✓' };
  return { cls: '', txt: '✓' };
}

function bubble(m) {
  const mine = m.sender_id === state.profile.id;
  const b = el('div', `bubble ${mine ? 'out' : 'in'}`);
  if (room.isGroup && !mine) {
    b.append(el('div', 'sender', room.members.get(m.sender_id)?.profiles?.display_name ?? 'Former member'));
  }
  if (m.is_deleted) {
    b.append(el('div', 'text deleted', 'This message was deleted'));
  } else {
    if (m.media_type === 'image') b.append(el('div', 'text', '📷 Photo'));
    if (m.media_type === 'audio') b.append(el('div', 'text', '🎤 Voice note'));
    if (m.content) b.append(el('div', 'text', m.content));
  }
  const meta = el('span', 'meta', fmtTime(m.created_at) + (m.edited_at && !m.is_deleted ? ' · edited' : ''));
  if (mine && !m.is_deleted) {
    const t = tick(m);
    meta.append(el('span', `tick ${t.cls}`, t.txt));
    onLongPress(b, () => deleteForEveryone(m));
  }
  b.append(meta);
  return b;
}

function render() {
  const box = $('messages');
  const frag = document.createDocumentFragment();
  if (room.hasMore) frag.append(el('div', 'older', room.loading ? 'Loading…' : 'Scroll up for older messages'));
  if (!room.list.length) frag.append(el('div', 'day', 'No messages yet. Say hi!'));
  let lastDay = null;
  for (const m of room.list) {
    const day = fmtDay(m.created_at);
    if (day !== lastDay) { frag.append(el('div', 'day', day)); lastDay = day; }
    frag.append(bubble(m));
  }
  box.replaceChildren(frag);
}

function isNearBottom() {
  const box = $('messages');
  return box.scrollHeight - box.scrollTop - box.clientHeight < 120;
}
function scrollToBottom() {
  const box = $('messages');
  box.scrollTop = box.scrollHeight;
}

function updateStatus() {
  if (!room) return;
  const s = $('room-status');
  if (room.typingName) {
    s.textContent = room.isGroup ? `${room.typingName} is typing…` : 'typing…';
    s.classList.add('typing');
    return;
  }
  s.classList.remove('typing');
  if (room.isGroup) {
    const names = [...room.members.values()].map((m) =>
      m.user_id === state.profile.id ? 'You' : m.profiles?.display_name || '?');
    s.textContent = names.join(', ');
  } else if (room.otherId && state.online.has(room.otherId)) {
    s.textContent = 'online';
  } else {
    s.textContent = fmtLastSeen(room.members.get(room.otherId)?.profiles?.last_seen);
  }
}

// ------------------------------------------------------------------ actions
async function send(text) {
  const r = room;
  const { data, error } = await sb
    .from('messages')
    .insert({ conversation_id: r.id, content: text })
    .select()
    .single();
  if (error) {
    toast(/row-level security/i.test(error.message)
      ? 'Message not sent: you may be muted, or the app is in maintenance.'
      : `Message not sent: ${error.message}`);
    return false;
  }
  if (room === r) onNewMessage(data);
  return true;
}

async function deleteForEveryone(m) {
  if (!confirm('Delete this message for everyone?')) return;
  const { error } = await sb.from('messages').update({ is_deleted: true, content: null }).eq('id', m.id);
  if (error) return toast(error.message);
  Object.assign(m, { is_deleted: true, content: null });
  render();
}

function sendTyping() {
  if (!room?.channel) return;
  const now = Date.now();
  if (now - room.lastTypingSent < 2000) return;
  room.lastTypingSent = now;
  room.channel.send({
    type: 'broadcast', event: 'typing',
    payload: { user_id: state.profile.id, name: state.profile.display_name },
  });
}

// ------------------------------------------------------------------ one-time wiring
export function initMessages() {
  const input = $('msg-input');
  const form = $('composer');

  const autoGrow = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 120)}px`; };
  input.addEventListener('input', () => { autoGrow(); sendTyping(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || !room) return;
    input.value = '';
    autoGrow();
    if (!(await send(text))) input.value = text;
    input.focus();
  });

  $('messages').addEventListener('scroll', async () => {
    const r = room;
    const box = $('messages');
    if (!r || r.loading || !r.hasMore || box.scrollTop > 60) return;
    const before = box.scrollHeight;
    await loadPage(r);
    if (room !== r) return;
    render();
    box.scrollTop = box.scrollHeight - before + box.scrollTop; // keep position
  });

  document.addEventListener('presence', updateStatus);
  document.addEventListener('visibilitychange', () => {
    if (room && document.visibilityState === 'visible') fire(sb.rpc('mark_read', { p_conv: room.id }));
  });
}
