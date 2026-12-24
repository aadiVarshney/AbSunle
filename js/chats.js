import { sb, state, fire } from './supabase.js';
import { el, avatar, fmtListTime, show, toast } from './ui.js';
import { openRoom, currentRoomId } from './messages.js';

let chats = [];
let filter = '';
const selected = new Set(); // user ids ticked for a new group
const $ = (id) => document.getElementById(id);

// ------------------------------------------------------------------ chat list
export async function refreshChatList() {
  const { data, error } = await sb.rpc('get_chat_list');
  if (error) return toast(error.message);
  chats = data || [];
  renderList();
}

function preview(c) {
  if (!c.last_message && !c.last_media_type) return c.is_group ? 'Group created' : 'Tap to start chatting';
  const you = c.last_sender_id === state.profile.id ? 'You: ' : '';
  const body = c.last_media_type === 'image' ? '📷 Photo'
    : c.last_media_type === 'audio' ? '🎤 Voice note'
    : c.last_message;
  return you + body;
}

function chatRow(c) {
  const li = el('li', 'row');
  li.append(avatar(c.title, c.avatar_url, !!c.other_user_id && state.online.has(c.other_user_id)));
  const mid = el('div', 'mid');
  mid.append(el('div', 'title', c.title || 'Unnamed'), el('div', 'preview', preview(c)));
  const right = el('div', 'right');
  right.append(el('div', `time${c.unread_count > 0 ? ' unread' : ''}`, fmtListTime(c.last_message_at)));
  if (c.unread_count > 0) right.append(el('span', 'badge', String(c.unread_count)));
  li.append(mid, right);
  li.addEventListener('click', () => {
    c.unread_count = 0;
    openRoom(c);
  });
  return li;
}

export function renderList() {
  const ul = $('chat-list');
  const f = filter.toLowerCase();
  const items = chats.filter((c) => !f || (c.title || '').toLowerCase().includes(f));
  if (!items.length) {
    ul.replaceChildren(el('li', 'empty', chats.length ? 'No matching chats' : 'No chats yet. Tap + to start one.'));
  } else {
    ul.replaceChildren(...items.map(chatRow));
  }
}

// Listen to every new message you are allowed to see (RLS filters the stream).
let inbox = null;
let refreshTimer = null;
export function startInbox() {
  inbox = sb
    .channel('inbox')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (p) => {
      if (p.new.sender_id !== state.profile.id) fire(sb.rpc('mark_delivered'));
      if (p.new.conversation_id !== currentRoomId() || document.visibilityState !== 'visible') {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(refreshChatList, 300);
      }
    })
    .subscribe();
}

// ------------------------------------------------------------------ new chat / new group
export function openNewChat() {
  selected.clear();
  $('group-name').value = '';
  $('user-search').value = '';
  updateGroupButton();
  show('screen-new');
  searchUsers('');
}

async function searchUsers(raw) {
  const q = (raw || '').toLowerCase().replace(/[^a-z0-9_]/g, '');
  let query = sb.from('profiles')
    .select('id, username, display_name, avatar_url')
    .neq('id', state.profile.id)
    .eq('is_banned', false)
    .order('display_name')
    .limit(50);
  if (q) query = query.or(`username.ilike.%${q}%,display_name.ilike.%${q}%`);
  const { data, error } = await query;
  if (error) return toast(error.message);

  const ul = $('user-list');
  if (!data.length) return ul.replaceChildren(el('li', 'empty', 'No users found'));
  ul.replaceChildren(...data.map((u) => {
    const li = el('li', 'row');
    li.append(avatar(u.display_name, u.avatar_url, state.online.has(u.id)));
    const mid = el('div', 'mid');
    mid.append(el('div', 'title', u.display_name), el('div', 'preview', `@${u.username}`));
    const box = el('input');
    box.type = 'checkbox';
    box.className = 'pick';
    box.checked = selected.has(u.id);
    box.title = 'Add to new group';
    box.addEventListener('click', (e) => {
      e.stopPropagation();
      box.checked ? selected.add(u.id) : selected.delete(u.id);
      updateGroupButton();
    });
    li.append(mid, box);
    li.addEventListener('click', () => startDm(u));
    return li;
  }));
}

async function startDm(u) {
  const { data: convId, error } = await sb.rpc('get_or_create_dm', { p_other: u.id });
  if (error) return toast(error.message);
  openRoom({ conversation_id: convId, title: u.display_name, avatar_url: u.avatar_url, is_group: false, other_user_id: u.id }, { replace: true });
}

function updateGroupButton() {
  $('btn-create-group').disabled = selected.size === 0 || !$('group-name').value.trim();
  $('btn-create-group').textContent = selected.size ? `Create group (${selected.size + 1})` : 'Create group';
}

async function createGroup() {
  const name = $('group-name').value.trim();
  const { data: convId, error } = await sb.rpc('create_group', { p_name: name, p_members: [...selected] });
  if (error) return toast(error.message);
  openRoom({ conversation_id: convId, title: name, is_group: true }, { replace: true });
}

// ------------------------------------------------------------------ one-time wiring
export function initChats() {
  $('chat-search').addEventListener('input', (e) => { filter = e.target.value; renderList(); });
  $('btn-new').addEventListener('click', openNewChat);
  let t;
  $('user-search').addEventListener('input', (e) => {
    clearTimeout(t);
    t = setTimeout(() => searchUsers(e.target.value), 250);
  });
  $('group-name').addEventListener('input', updateGroupButton);
  $('btn-create-group').addEventListener('click', createGroup);
  document.addEventListener('presence', renderList);
}
