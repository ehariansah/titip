const CACHE_NAME = "dititip-pwa-v1";
const SHARE_CACHE_NAME = "dititip-share-temp";
const ASSETS_TO_CACHE = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./icon.png",
  "./icon-192.png",
  "./manifest.json"
];

// Instalasi Service Worker & simpan aset inti
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS_TO_CACHE))
  );
  self.skipWaiting();
});

// Bersihkan cache versi lama saat ada pembaruan
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME && key !== SHARE_CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

// Tangkap file/teks yang dibagikan dari menu Share HP & layani aset lokal
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Tangani khusus kiriman POST dari Web Share Target (/share-target)
  if (
    event.request.method === "POST" &&
    url.origin === self.location.origin &&
    url.pathname.endsWith("/share-target")
  ) {
    event.respondWith(
      (async () => {
        try {
          const formData = await event.request.formData();
          const files = formData.getAll("shared_files");
          const sharedText = [
            formData.get("title"),
            formData.get("text"),
            formData.get("url")
          ]
            .filter(Boolean)
            .join("\n")
            .trim();

          const shareCache = await caches.open(SHARE_CACHE_NAME);

          // Baca file ke ArrayBuffer & simpan sementara di Cache API
          if (files && files.length > 0) {
            const manifest = [];
            for (let i = 0; i < files.length; i++) {
              const file = files[i];
              if (file && file.size > 0) {
                const key = `./__shared_file_${i}`;
                const buffer = await file.arrayBuffer();
                await shareCache.put(
                  key,
                  new Response(buffer, {
                    headers: {
                      "Content-Type": file.type || "application/octet-stream"
                    }
                  })
                );
                manifest.push({
                  key,
                  name: file.name || `file-${i + 1}`,
                  type: file.type || "application/octet-stream"
                });
              }
            }
            if (manifest.length > 0) {
              await shareCache.put(
                "./__shared_manifest.json",
                new Response(JSON.stringify(manifest), {
                  headers: { "Content-Type": "application/json" }
                })
              );
            }
          }

          // Simpan teks/tautan jika pengguna membagikan teks dari browser/aplikasi lain
          if (sharedText) {
            await shareCache.put(
              "./__shared_text.txt",
              new Response(sharedText, {
                headers: { "Content-Type": "text/plain; charset=utf-8" }
              })
            );
          }

          return Response.redirect("./index.html?shared=1", 303);
        } catch (err) {
          console.error("Gagal memproses Web Share Target:", err);
          return Response.redirect("./index.html?share_err=1", 303);
        }
      })()
    );
    return;
  }

  if (event.request.method !== "GET") return;

  // Biarkan request ke Firebase & CDN berjalan normal tanpa dicegat cache
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const cloned = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, cloned));
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
