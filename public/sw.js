// Network first, so a new deploy shows up immediately; cache so it works offline.
const CACHE = 'mixpad-v1';
const SHELL = [
  '/', '/styles.css', '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-180.png',
  '/icons/icon-192.png', '/icons/icon-512.png',
  ...['app', 'audio-session', 'background', 'demo', 'dsp', 'engine', 'history', 'kits', 'midifile', 'project', 'render',
    'samples', 'storage', 'ticker.worker', 'timing', 'transport', 'wav',
    'ui/ask', 'ui/dom', 'ui/files', 'ui/fx', 'ui/instruments', 'ui/piano', 'ui/sequencer', 'ui/sound', 'ui/visuals'].map((f) => `/js/${f}.js`),
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  event.respondWith(fetch(request)
    .then((response) => {
      if (response.ok) {
        const copy = response.clone();
        event.waitUntil(caches.open(CACHE).then((c) => c.put(request, copy)));
      }
      return response;
    })
    .catch(async () => (await caches.match(request)) ?? (await caches.match('/')) ?? Response.error()));
});
