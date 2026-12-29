// At shared cutover keep serving this worker at the original /offline.js URL.
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

async function retire() {
  try {
    for (const key of await caches.keys()) {
      if (key.startsWith("sanguine-private-home:")) {
        await caches.delete(key);
      }
    }
  } finally {
    await self.registration.unregister();
  }
}

self.addEventListener("activate", (event) => {
  event.waitUntil(retire());
});
