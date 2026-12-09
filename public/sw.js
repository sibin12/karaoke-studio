/*
 * Karaoke Studio service worker — makes the app installable and keeps the
 * app itself available offline. Media never passes through here except as
 * same-site static files; user songs are never cached.
 *
 * - Page loads: network first, falling back to the cached page offline.
 * - /assets/* (content-hashed): cache first.
 * - /ffmpeg/* and /icons/*: cache first (the FFmpeg engine, ~31 MB, is
 *   cached the first time it is used).
 * - /models/*: left alone — the AI worker keeps its own verified cache.
 */
const APP_CACHE = 'karaoke-studio-app-v1';
const SCOPE = self.registration.scope;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(APP_CACHE)
      .then((cache) => cache.addAll([SCOPE, `${SCOPE}manifest.webmanifest`, `${SCOPE}icons/icon-192.png`]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith('karaoke-studio-app-') && k !== APP_CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

async function cacheFirst(request) {
  const cache = await caches.open(APP_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && res.type === 'basic') cache.put(request, res.clone());
  return res;
}

async function networkFirstPage(request) {
  const cache = await caches.open(APP_CACHE);
  try {
    const res = await fetch(request);
    if (res.ok) cache.put(SCOPE, res.clone());
    return res;
  } catch {
    return (await cache.match(SCOPE)) || Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(SCOPE)) return;
  const path = url.href.slice(SCOPE.length);

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstPage(request));
  } else if (path.startsWith('assets/') || path.startsWith('ffmpeg/') || path.startsWith('icons/')) {
    event.respondWith(cacheFirst(request));
  }
  // Everything else (models, manifests, test files) goes straight to the network.
});
