const name = "ghi-am-hop-v19";
const files = [
  "./",
  "index.html",
  "app.mjs",
  "core.mjs",
  "model.mjs",
  "store.mjs",
  "api.mjs",
  "import.mjs",
  "duration.mjs",
  "compress.mjs",
  "mediabunny.min.mjs",
  "engine.mjs",
  "input.mjs",
  "sources.mjs",
  "app-audio.js",
  "native.mjs",
  "pcm.js",
  "demo.mjs",
  "fonts/literata-vietnamese-500-normal.woff2",
  "fonts/literata-latin-500-normal.woff2",
  "fonts/literata-vietnamese-700-normal.woff2",
  "fonts/literata-latin-700-normal.woff2",
  "fonts/source-sans-3-vietnamese-400-normal.woff2",
  "fonts/source-sans-3-latin-400-normal.woff2",
  "fonts/source-sans-3-vietnamese-600-normal.woff2",
  "fonts/source-sans-3-latin-600-normal.woff2",
  "fonts/source-sans-3-vietnamese-700-normal.woff2",
  "fonts/source-sans-3-latin-700-normal.woff2",
  "summary.mjs",
  "style.css",
  "favicon.svg",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
  "maskable-512.png",
  "manifest.webmanifest",
];
self.oninstall = (e) =>
  e.waitUntil(caches.open(name).then((c) => c.addAll(files)));
self.onactivate = (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("ghi-am-hop-") && k !== name)
            .map((k) => caches.delete(k)),
        ),
      ),
  );
self.onfetch = (e) => {
  const u = new URL(e.request.url);
  u.search = "";
  if (
    e.request.method !== "GET" ||
    !files.some((f) => new URL(f, self.registration.scope).href === u.href)
  )
    return;
  e.respondWith(
    fetch(e.request).catch(() =>
      caches.open(name).then((c) => c.match(u.href)),
    ),
  );
};
