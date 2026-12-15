// Doom try-on service worker: keeps the engine, models and app files on the phone after the
// first visit (cache-first: their names change when their content does, or the version below
// is bumped), and fetches the page itself fresh when online.
const VERSION = 'v1';
const CACHE = `doom-${VERSION}`;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.status === 200) cache.put(req, res.clone());
  return res;
}

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    return (await cache.match(req)) ?? Response.error();
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (/\/(assets|models|wasm|icons)\//.test(url.pathname) || url.pathname.endsWith('.webmanifest')) e.respondWith(cacheFirst(req));
  else if (req.mode === 'navigate') e.respondWith(networkFirst(req));
});
