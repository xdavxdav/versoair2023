/**
 * Verso Air — Service Worker
 * Caches app shell for offline-capable PWA + keeps audio alive in background
 */

const CACHE_NAME = "versoair-v6";
const APP_SHELL = ["/", "/index.html"];

function isCacheableAsset(response, destination) {
  if (!response.ok || response.type !== "basic") return false;

  const contentType = response.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (!contentType || contentType === "text/html") return false;

  if (destination === "script") {
    return /^(application|text)\/(javascript|ecmascript)$/.test(contentType);
  }
  if (destination === "style") return contentType === "text/css";
  return true;
}

// Install: pre-cache a fallback shell, but always prefer the deployed version.
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)),
  );
  self.skipWaiting();
});

// Activate: clean old caches
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      ),
  );
  self.clients.claim();
});

// Fetch: network-first with cache fallback for navigation.
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET and API/stream requests — never cache those
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.pathname.includes("/stream") ||
    url.pathname.startsWith("/src/") ||
    url.pathname.startsWith("/@")
  ) {
    return;
  }

  const isNavigation = request.mode === "navigate";
  const isStaticAsset = ["script", "style", "image", "font"].includes(
    request.destination,
  );
  if (!isNavigation && !isStaticAsset) return;

  event.respondWith(
    (isNavigation
      ? fetch(new Request(request, { cache: "no-store" })).then((response) => {
          if (response.ok && response.type === "basic") {
            const clone = response.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put("/index.html", clone));
          }
          return response;
        })
      : caches.match(request).then(
          (cached) =>
            cached ||
            fetch(new Request(request, { cache: "no-store" })).then((response) => {
              if (isCacheableAsset(response, request.destination)) {
                const clone = response.clone();
                caches
                  .open(CACHE_NAME)
                  .then((cache) => cache.put(request, clone));
              }
              return response;
            }),
        )
    ).catch(() => caches.match(isNavigation ? "/index.html" : request)),
  );
});

// Push: show a system notification for messages sent via the Web Push API.
self.addEventListener("push", (event) => {
  let payload = {
    title: "VersoAir",
    body: "You have a new notification.",
    url: "/",
  };
  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch {
    // Non-JSON payload — fall back to defaults above.
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/Logo-page-v2.png",
      badge: "/Logo-page-v2.png",
      data: { url: payload.url || "/" },
    }),
  );
});

// Notification click: focus an existing tab if open, otherwise open a new one.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "/";

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if (client.url.includes(targetUrl) && "focus" in client) {
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
      }),
  );
});
