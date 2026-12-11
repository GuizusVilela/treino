// Service worker: guarda os arquivos do app para abrir rápido e funcionar sem internet.
// Ao mudar a lista de arquivos, troque a versão para forçar a atualização.
const CACHE = 'treino-v10';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'habits.js', 'books.js', 'sheets.js', 'config.js', 'manifest.webmanifest',
  'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Só cuida dos arquivos do próprio app; Google e outros passam direto
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(e.request, { ignoreSearch: true });
      const fresh = fetch(e.request)
        .then((res) => { if (res.ok) cache.put(e.request, res.clone()); return res; })
        .catch(() => cached);
      return cached || fresh; // mostra a cópia guardada na hora e atualiza por trás
    }),
  );
});
