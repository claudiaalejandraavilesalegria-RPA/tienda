// =====================================================================
//  Service worker: guarda la app en el dispositivo para que abra sin internet.
//  IMPORTANTE: cada vez que cambies un archivo de la app, sube el número
//  de VERSION (ej. "tienda-v2") para que los dispositivos se actualicen.
// =====================================================================
const VERSION = "tienda-v11";
const ARCHIVOS = [
  "./", "./index.html", "./styles.css", "./config.js", "./db.js", "./audio.js",
  "./sync.js", "./app.js", "./manifest.json",
  "./icon-192.png", "./icon-512.png", "./apple-touch-icon.png", "./logo.png", "./toro.webp",
];

// Se descarga cada archivo con "?v=VERSION" para saltarse cualquier caché intermedia (GitHub Pages
// puede seguir sirviendo la versión anterior unos minutos). Si index.html todavía no trae esta
// VERSION, la instalación falla y el navegador lo reintenta más tarde: así nunca se guarda una
// mezcla de archivos viejos con un número de versión nuevo.
self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const respuestas = await Promise.all(ARCHIVOS.map(async (f) => {
      const r = await fetch(`${f}${f.includes("?") ? "&" : "?"}v=${VERSION}`, { cache: "reload" });
      if (!r.ok) throw new Error(`No se pudo descargar ${f}`);
      return [f, r];
    }));
    const indice = await respuestas.find(([f]) => f === "./index.html")[1].clone().text();
    if (!indice.includes(VERSION)) throw new Error("GitHub todavía sirve la versión anterior");
    const c = await caches.open(VERSION);
    await Promise.all(respuestas.map(([f, r]) => c.put(f, r)));
    await self.skipWaiting();
  })());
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
