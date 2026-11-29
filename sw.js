// =====================================================================
//  Service worker: guarda la app en el dispositivo para que abra sin internet.
//  IMPORTANTE: cada vez que cambies un archivo de la app, sube el número
//  de VERSION (ej. "tienda-v2") para que los dispositivos se actualicen.
// =====================================================================
const VERSION = "tienda-v4";
const ARCHIVOS = [
  "./", "./index.html", "./styles.css", "./config.js", "./db.js", "./audio.js",
  "./sync.js", "./app.js", "./manifest.json",
  "./icon-192.png", "./icon-512.png", "./apple-touch-icon.png", "./logo.png", "./toro.webp",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(claves.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // Supabase y Gemini van siempre por la red (nunca desde caché).
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((r) => r || fetch(e.request).catch(() => caches.match("./index.html")))
  );
});
