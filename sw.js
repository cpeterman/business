/* Service worker: lets the app open with no signal.
   App files come from the cache; the page itself is checked online first so updates arrive.
   GitHub API calls (your data) are never cached. Bump VERSION when files change. */
const VERSION = 'bk-30';
const FILES = ['./', './index.html', './store.js', './jspdf.umd.min.js', './manifest.webmanifest', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => /^(bk|pl)-/.test(k) && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // GitHub API and anything else: straight to the network
  const live = e.request.mode === 'navigate' || /\.(html|js)$/.test(u.pathname);
  const fresh = (live ? fetch(e.request.url, { cache: 'no-cache' }) : fetch(e.request)).then(r => { if (r.ok) { const c = r.clone(); caches.open(VERSION).then(x => x.put(e.request, c)); } return r; });
  if (e.request.mode === 'navigate' || /\.(html|js)$/.test(u.pathname)) {
    e.respondWith(fresh.catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./index.html'))));
  } else {
    e.respondWith(caches.match(e.request).then(r => r || fresh));
  }
});
