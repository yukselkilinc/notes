const CACHE = 'horizon-v29';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-512.png'];

// Safari refuses to open a page from a response that was redirected.
const plain = res => res.redirected ? new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers }) : res;

async function download(cache, key, url, mode) {
  const res = plain(await fetch(url, { cache: mode }));
  if (res.ok) await cache.put(key, res.clone());
  return res;
}

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE)
  .then(cache => Promise.all(FILES.map(f => download(cache, f, f, 'reload').then(res => { if (!res.ok) throw new Error(`${f}: ${res.status}`); }))))
  .then(() => self.skipWaiting())));

self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(keys => Promise.all(keys.filter(k => k.startsWith('horizon-') && k !== CACHE).map(k => caches.delete(k))))
  .then(() => self.clients.claim())));

// Answer from the saved copy at once, so a missing or weak connection never leaves a blank screen.
// The copy is refreshed in the background and used the next time the app opens.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const scope = new URL(self.registration.scope).pathname;
  const isApp = e.request.mode === 'navigate' && (url.pathname === scope || url.pathname === scope + 'index.html');
  const key = isApp ? 'index.html' : e.request;
  const cache = caches.open(CACHE);
  const saved = cache.then(c => c.match(key, { ignoreSearch: true }));
  const fresh = saved.then(async () => download(await cache, key, url.href, 'no-cache'));
  e.waitUntil(fresh.catch(() => {}));
  e.respondWith(saved.then(hit => hit || fresh));
});
