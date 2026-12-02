// Service Worker（T9）。キャッシュ優先でアプリを返す。
// 注意：キャッシュ優先なので、ファイルを変更したら必ず下の CACHE の版番号を上げること。
// 上げないと、利用者の端末には古いファイルが表示され続ける。
const CACHE = 'smoke-log-v17';
const FILES = [
  './',
  './index.html',
  './app.js',
  './calc.js',
  './scene.js',
  './hand3d.js',
  './vendor/three/three.module.min.js',
  './vendor/three/RoundedBoxGeometry.js',
  './vendor/three/RoomEnvironment.js',
  './style.css',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/shortcut-96.png',
  './sounds/zippo-open.mp3',
  './sounds/zippo-strike.mp3',
  './sounds/pull.mp3',
  './sounds/burn-light.mp3',
  './sounds/zippo-close.mp3',
  './sounds/burn-inhale.mp3',
  './sounds/exhale.mp3',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    // cache: 'reload' でブラウザの HTTP キャッシュを飛ばし、版を上げたときに古いファイルを取り込まないようにする
    caches.open(CACHE)
      .then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith('smoke-log-') && k !== CACHE).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (new URL(req.url).origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    // クエリ付きでもキャッシュ済みの index.html を返す（ネットワークは使わない）
    event.respondWith(
      caches.match('./index.html').then((res) => res || fetch(req))
    );
    return;
  }
  event.respondWith(
    caches.match(req, { ignoreSearch: false }).then((res) => res || fetch(req))
  );
});
