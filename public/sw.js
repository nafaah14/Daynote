/* Daybook service worker — notifications + offline app shell.
 *
 * Two jobs:
 *   1. Turn server pushes into notifications (unchanged).
 *   2. Keep the app openable with no connection, by caching the shell and
 *      assets as they're fetched and serving them back when offline.
 *
 * Note on data: your reminders/notes/etc. are already offline-safe without
 * the SW — the app keeps a local mirror in localStorage and syncs to the
 * cloud when a connection returns (see repo.jsx). This SW only makes the app
 * *itself* (the HTML/JS/CSS) load offline; it does not touch your data.
 */
const CACHE = 'daybook-shell-v4';

// The bare minimum to boot. Hashed asset filenames change every build, so we
// can't list them here — they're cached at runtime as they're requested.
const CORE = ['/manifest.webmanifest', '/icons/icon-192.png'];
/** The app page is kept under this one name, whichever address it was opened at. */
const PAGE = '/index.html';

/**
 * A page fit to answer a navigation with. The site redirects /index.html to /, and a browser
 * refuses a saved answer that came through a redirect (ERR_FAILED, right after an update), so the
 * page is asked for at / and one that was redirected all the same is kept as a plain copy.
 */
const plain = (res) => (res.redirected ? new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers }) : res);

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const page = await fetch('/', { cache: 'no-cache' });
    if (!page.ok) throw new Error(`The page answered ${page.status}`);
    await cache.put(PAGE, plain(page));
    await cache.addAll(CORE);
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // Drop older shell caches so a deploy doesn't serve last version's files.
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('daybook-shell-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

/* A new SW installs and sits in "waiting" instead of taking over right away —
 * see UpdatePrompt.jsx, which shows a toast and only sends this once the user
 * taps "Update". Without this, updates would swap in silently mid-session. */
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

/**
 * Fetch strategy:
 *   - Navigations (opening the app / any route): the saved page first so the app
 *     opens at once, refreshed in the background. SPA routes all resolve to
 *     index.html.
 *   - Same-origin GET assets (hashed JS/CSS/icons): cache first — they're
 *     immutable by hash, so once cached they're safe to serve instantly, and
 *     we still update the cache in the background.
 *   - Everything else (/api, the /drive-* functions, fonts, cross-origin):
 *     left to the network, untouched.
 */
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // don't touch fonts/etc.
  // The API and the server functions are always live — never cached, never served stale.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/drive-')) return;

  if (request.mode === 'navigate') {
    // The saved page at once; the network's copy is kept for next time (a new deploy also
    // installs a new worker, which shows the Update toast).
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const saved = await cache.match(PAGE);
      const fresh = fetch(request).then(async (res) => {
        if (res.ok) await cache.put(PAGE, plain(res.clone()));
        return res;
      });
      if (!saved) return fresh;
      event.waitUntil(fresh.catch(() => {}));
      return plain(saved);
    })());
    return;
  }

  // Static assets: cache-first, refresh in the background.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(request);
    const network = fetch(request).then((res) => {
      // A file gone after a deploy answers with the app page: never keep that as the file.
      const page = res.headers.get('content-type')?.includes('text/html');
      if (res.ok && !page) cache.put(request, res.clone());
      return res;
    }).catch(() => null);
    return hit || (await network) || Response.error();
  })());
});

/* A server POSTs a push here; we turn it into a notification. */
self.addEventListener('push', (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = { body: event.data?.text() }; }
  const title = payload.title || 'Daybook';
  const options = {
    body: payload.body || '',
    tag: payload.tag,
    data: { url: payload.url || '/' },
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    renotify: !!payload.tag,
  };
  // An alarm reminder: stays on screen until tapped or swiped, and buzzes
  // hard. Sound is the phone's notification sound — a closed web app can't
  // play its own; opening it shows the ringing alarm.
  if (payload.alarm) {
    options.requireInteraction = true;
    options.renotify = true;
    options.vibrate = [800, 300, 800, 300, 800, 300, 800, 300, 800];
  }
  event.waitUntil(self.registration.showNotification(title, options));
});

/* Tapping a notification focuses the app, or opens it at the right route. */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/';
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = all.find((c) => 'focus' in c);
    if (open) { await open.focus(); open.navigate?.(url); }
    else await self.clients.openWindow(url);
  })());
});
