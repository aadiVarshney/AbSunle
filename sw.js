// =====================================================================
// Service worker. RELEASE RULE: every time you push changes, bump CACHE
// (chat-cache-v1 -> chat-cache-v3). Never rename this file.
// =====================================================================
const CACHE = 'chat-cache-v3';

const ASSETS = [
  './',
  './index.html',
  './admin.html',
  './manifest.json',
  './admin.webmanifest',
  './css/style.css',
  './js/config.js',
  './js/supabase.js',
  './js/ui.js',
  './js/auth.js',
  './js/chats.js',
  './js/messages.js',
  './js/app.js',
  './js/admin.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './icons/admin-192.png',
  './icons/admin-512.png',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm',
];

// Download the whole new version in the background. It then WAITS
// (no skipWaiting here) until the user taps the "update" banner.
self.addEventListener('install', (event) => {
  // cache: 'reload' = always fetch fresh copies, never the browser's HTTP cache,
  // so a new version can't accidentally store old files.
  event.waitUntil(caches.open(CACHE).then((c) =>
    c.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' })))));
});

// Delete old versions, take control of open pages.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// The banner sends this when tapped.
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Never cache Supabase API / realtime / storage traffic.
  if (url.hostname.endsWith('supabase.co') || url.hostname.endsWith('supabase.in')) return;

  const isOwn = url.origin === self.location.origin;
  const isCdn = url.hostname === 'cdn.jsdelivr.net';
  if (!isOwn && !isCdn) return;

  // Page navigations: served from THIS version's cache so HTML and JS always match.
  // New HTML arrives with the next version (the "tap to update" banner).
  if (req.mode === 'navigate') {
    event.respondWith(
      caches.match(req, { ignoreSearch: true })
        .then((hit) => hit || fetch(req))
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // JS / CSS / icons: same rule — one version at a time, works offline.
  event.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    }))
  );
});

// ---- Stage 3: Web Push (uncomment when you add push notifications) ----
// self.addEventListener('push', (event) => {
//   const data = event.data ? event.data.json() : {};
//   event.waitUntil(self.registration.showNotification(data.title || 'New message', {
//     body: data.body || '', icon: './icons/icon-192.png', data: { url: data.url || './' },
//   }));
// });
// self.addEventListener('notificationclick', (event) => {
//   event.notification.close();
//   event.waitUntil(self.clients.openWindow(event.notification.data.url));
// });
