// Cache offline do Financeiro. Suba a versão a cada atualização dos arquivos.
const CACHE = 'financeiro-v3';
const ARQUIVOS = ['./', 'index.html', 'style.css', 'config.js', 'vendor/firebase.js', 'financas.js', 'app.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  // Um arquivo que falhar (ex.: ícone ainda não gerado) não impede o resto de ir para o cache.
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(ARQUIVOS.map((a) => c.add(a).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Rede primeiro (pega atualizações), cache quando estiver sem internet. Firebase (outro domínio) passa direto.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  e.respondWith(
    fetch(e.request).then((r) => {
      if (r && r.ok) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
  );
});
