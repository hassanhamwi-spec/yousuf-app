// يخزّن ملفات التطبيق على الجهاز حتى يشتغل بدون إنترنت. الحسابات نفسها مش هون (هي بـIndexedDB).
const VERSION = 'yousuf-ios-1';
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/core.js', 'js/store.js', 'js/pdf.js', 'js/zip.js',
  'fonts/noto-sans-arabic-arabic-400-normal.woff2', 'fonts/noto-sans-arabic-arabic-700-normal.woff2',
  'fonts/noto-sans-arabic-latin-400-normal.woff2', 'fonts/noto-sans-arabic-latin-700-normal.woff2',
  'img/brand_logo_pdf.png', 'img/brand_stamp_pdf.png', 'img/brand_logo_ui.png', 'img/hamwi_logo.jpg',
  'img/apple-touch-icon.png', 'img/icon-192.png', 'img/icon-512.png', 'img/icon-maskable-512.png',
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then((c) => c.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request))));
});
