/* PesoPath — service worker (offline app shell) */
const VERSION = '1.2.8';
const CACHE = `pesopath-${VERSION}`;
const root = new URL('./', self.location.href).href;
const index = new URL('./index.html', root).href;
const SHELL = [
  './index.html',
  `./css/styles.css?v=${VERSION}`,
  ...['platform', 'installments', 'store', 'debt', 'ui', 'views', 'guide', 'app', 'mobile-download', 'sync-config',
    'sync-data', 'sync-cache', 'sync-engine', 'sync-transport', 'sync-lock', 'account-sync', 'sync-auth', 'sync-bootstrap']
    .map((name) => `./js/${name}.js?v=${VERSION}`),
  // Configured builds add the local SDK here.
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon-180.png',
];
const assets = new Set(SHELL.map((path) => new URL(path, root).href));

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL.map((path) => new Request(new URL(path, root), {
        credentials: 'omit', redirect: 'error', cache: 'reload',
      }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('pesopath-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers?.has('Authorization') || request.headers?.has('apikey')) return;
  const url = request.url.split('#', 1)[0];
  if (request.mode === 'navigate') {
    if (url !== root && url !== index) return;
    event.respondWith(fetch(request).catch(async (error) => {
      const cached = await (await caches.open(CACHE)).match(index);
      if (cached) return cached;
      throw error;
    }));
    return;
  }
  if (!assets.has(url)) return;
  event.respondWith(caches.open(CACHE).then(async (cache) => (await cache.match(request)) || fetch(request)));
});
