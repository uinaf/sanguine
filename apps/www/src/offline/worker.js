const shared = Object.hasOwn(self.sanguineManifest, "/offline-shell.html");
const prefix = shared ? "sanguine-shared-home:" : "sanguine-private-home:";
const name = prefix + self.sanguineVersion;
const home = `${self.location.origin}/`;
const atHome = (url) => url?.split("#", 1)[0] === home;
const offlinePages = new Set();

const assets = new Map(
  Object.entries(self.sanguineManifest).map(([path, digest]) => [new URL(path, home).href, digest]),
);

async function populate() {
  const cache = await caches.open(name);
  await cache.addAll(
    Array.from(
      assets,
      ([url, digest]) =>
        new Request(url, {
          credentials: "omit",
          mode: "same-origin",
          redirect: "error",
          cache: "no-store",
          integrity: `sha256-${digest}`,
        }),
    ),
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(populate());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (
          (key.startsWith(prefix) && key !== name) ||
          (shared && key.startsWith("sanguine-private-home:"))
        ) {
          await caches.delete(key);
        }
      }
    })().catch(() => {}),
  );
});

async function verified(url) {
  const response = await caches.match(url, { cacheName: name });

  if (!response || response.status !== 200 || response.url !== url) {
    return Response.error();
  }

  const digest = await crypto.subtle.digest("SHA-256", await response.clone().arrayBuffer());

  return btoa(String.fromCharCode(...new Uint8Array(digest))) === assets.get(url)
    ? response
    : Response.error();
}

async function complete() {
  const responses = await Promise.all(Array.from(assets.keys(), verified));

  return responses.every((response) => response.ok) ? responses[0] : undefined;
}

self.addEventListener("message", (event) => {
  if (atHome(event.source?.url) && event.data === "check-private-cache") {
    event.waitUntil(
      complete()
        .then((page) => (page ? undefined : populate()))
        .catch(() => {}),
    );
  }
});

async function navigate(event) {
  try {
    if (shared) {
      const headers = new Headers(event.request.headers);
      headers.set("X-Canvas-Visit", "document");

      return await fetch(event.request, { cache: "no-store", headers });
    }

    return await fetch(event.request, { cache: "no-store" });
  } catch (error) {
    if (!event.resultingClientId) {
      throw error;
    }

    const page = await complete();

    if (!page) {
      throw error;
    }

    offlinePages.add(event.resultingClientId);

    return page;
  }
}

async function lazyAsset(event) {
  const { request } = event;

  try {
    return await fetch(request);
  } catch (error) {
    const client = await self.clients.get(event.clientId);

    if (!atHome(client?.url) || client.frameType !== "top-level") {
      throw error;
    }

    return verified(request.url);
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (
    request.method !== "GET" ||
    request.headers.has("authorization") ||
    request.headers.has("range")
  ) {
    return;
  }

  if (atHome(request.url) && request.mode === "navigate" && request.destination === "document") {
    event.respondWith(navigate(event));
  } else if (event.clientId && request.url !== home && assets.has(request.url)) {
    const { destination, referrer, url } = request;

    if (
      offlinePages.has(event.clientId) &&
      (["script", "style", "image", "font"].includes(destination) ||
        (shared && destination === "" && url.endsWith(".wasm")))
    ) {
      event.respondWith(verified(url));
    } else if (
      (destination === "image" && referrer === home && url.endsWith(".png")) ||
      (destination === "font" &&
        url.endsWith(".woff2") &&
        (referrer === home || (referrer.endsWith(".css") && assets.has(referrer))))
    ) {
      event.respondWith(lazyAsset(event));
    }
  }
});
