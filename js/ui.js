// Small DOM + formatting helpers shared by the chat app and the admin app.

export function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined && text !== null) n.textContent = text; // textContent = no XSS
  return n;
}

export function initials(name) {
  return (name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
}

const PALETTE = ['#25a18e', '#e76f51', '#457b9d', '#9b5de5', '#f4a261', '#2a9d8f', '#e63946', '#6d597a'];
function colorFor(name) {
  let h = 0;
  for (const ch of name || '') h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

export function avatar(name, url, online = false) {
  const a = el('div', 'avatar');
  if (url) {
    const img = el('img');
    img.src = url;
    img.alt = '';
    a.append(img);
  } else {
    a.textContent = initials(name);
    a.style.background = colorFor(name);
  }
  if (online) a.append(el('span', 'dot'));
  return a;
}

export function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function fmtDay(ts) {
  const d = new Date(ts), now = new Date();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (sameDay(d, now)) return 'Today';
  if (sameDay(d, y)) return 'Yesterday';
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
}

export function fmtListTime(ts) {
  const d = new Date(ts), now = new Date();
  if (sameDay(d, now)) return fmtTime(ts);
  const day = fmtDay(ts);
  return day === 'Yesterday' ? day : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export function fmtLastSeen(ts) {
  if (!ts) return '';
  const day = fmtDay(ts);
  return `last seen ${day === 'Today' ? 'today' : day === 'Yesterday' ? 'yesterday' : day} at ${fmtTime(ts)}`;
}

// ---- Screen switching (with Android back-button support via history) ----
const ROOT_SCREENS = new Set(['screen-auth', 'screen-chats']);
export function show(id, { push = true, replace = false } = {}) {
  document.querySelectorAll('.screen').forEach((s) => { s.hidden = s.id !== id; });
  if (ROOT_SCREENS.has(id)) history.replaceState({ screen: id }, '');
  else if (replace) history.replaceState({ screen: id }, '');
  else if (push) history.pushState({ screen: id }, '');
}

let toastTimer;
export function toast(msg) {
  let t = document.getElementById('toast');
  if (!t) { t = el('div', 'toast'); t.id = 'toast'; document.body.append(t); }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

// Long-press (works on iOS, where contextmenu does not fire on touch)
export function onLongPress(node, fn, ms = 550) {
  let timer;
  const start = () => { timer = setTimeout(fn, ms); };
  const cancel = () => clearTimeout(timer);
  node.addEventListener('pointerdown', start);
  ['pointerup', 'pointerleave', 'pointercancel', 'pointermove'].forEach((e) => node.addEventListener(e, cancel));
  node.addEventListener('contextmenu', (e) => { e.preventDefault(); cancel(); fn(); });
}

// ---- Service worker + "New version available" banner ----
export async function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  const reg = await navigator.serviceWorker.register('./sw.js');
  const banner = document.getElementById('update-banner');

  const offer = (worker) => {
    if (!banner) return;
    banner.hidden = false;
    banner.onclick = () => { banner.textContent = 'Updating…'; worker.postMessage('SKIP_WAITING'); };
  };

  if (reg.waiting && hadController) offer(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    w?.addEventListener('statechange', () => {
      if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w);
    });
  });

  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return; // first install: no reload needed
    reloading = true;
    location.reload();
  });

  // Check for a new version every time the app comes back to the foreground
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') reg.update().catch(() => {});
  });
}

export function applyTheme() {
  let t = 'light';
  try { t = localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); } catch {}
  document.documentElement.dataset.theme = t;
  return t;
}
export function setTheme(t) {
  try { localStorage.setItem('theme', t); } catch {}
  document.documentElement.dataset.theme = t;
}
