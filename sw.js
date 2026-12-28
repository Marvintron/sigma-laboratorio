// Zigma Laboratorios service worker: the app opens with no internet after the first visit.
// Own files: network first (always fresh when online), cache fallback.
// CDN files (Tailwind, fonts, icons, Firebase SDK): cache first, refreshed in background.
const VERSION = 'sigma-lab-v3.29.0';
const SHELL = ['./', './index.html', './core.js?v=3.29.0', './cloud.js?v=3.29.0', './features.js?v=3.29.0', './ask.js?v=3.29.0', './visit.js?v=3.29.0', './desk.js?v=3.29.0', './biz.js?v=3.29.0', './calendar.js?v=3.29.0', './manual.html', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png'];
const CDN = ['https://cdn.tailwindcss.com', 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css',
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(async c => {
    await c.addAll(SHELL);
    await Promise.all(CDN.map(u => fetch(u, { mode: 'no-cors' }).then(r => c.put(u, r)).catch(() => {})));
  }).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Never cache Firestore/Auth traffic
  if (/googleapis\.com$/.test(url.hostname) && !url.hostname.startsWith('fonts.')) return;
  if (url.hostname.includes('firebaseio') || url.hostname.includes('identitytoolkit')) return;
  // Live-only: the connection check, map tiles and place search. Never cached (and the check must really reach the network).
  if (url.searchParams.has('ping') || url.hostname.endsWith('tile.openstreetmap.org') || url.hostname === 'nominatim.openstreetmap.org') return;

  if (url.origin === location.origin) {
    // no-cache: always revalidate with the server so index.html and core.js never mix versions
    // Network first, but on weak data don't leave a blank screen: after 3 s use the saved copy of this exact
    // file (same ?v=, so versions never mix) and let the download finish in the background for next time.
    const net = fetch(req, { cache: 'no-cache' }).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return r;
    });
    net.catch(() => {});
    const offline = () => caches.match(req).then(r => r || caches.match(req, { ignoreSearch: true })).then(r => r || caches.match('./index.html'));
    e.respondWith((async () => {
      try {
        const first = await Promise.race([net, new Promise(res => setTimeout(res, 3000, null))]);
        if (first) return first;
        return (await caches.match(req)) || await net; // slow network: exact saved copy, or keep waiting
      } catch (err) { return offline(); }
    })());
    return;
  }
  e.respondWith(caches.match(req).then(hit => {
    const net = fetch(req).then(r => { if (r && (r.ok || r.type === 'opaque')) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(req, copy)); } return r; }).catch(() => hit);
    return hit || net;
  }));
});
