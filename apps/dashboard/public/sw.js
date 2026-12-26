// M66: the only thing kept on the device is the "no connection" page below. Never add a page, an answer from the API or
// a receipt to this cache: a shared phone would show them after signing out, and old balances would look current.
const CACHE = "rinmukti-offline-1", OFFLINE = "/offline.html";

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.add(new Request(OFFLINE, { cache: "reload" }))));
});
self.addEventListener("activate", (e) => e.waitUntil(
  caches.keys().then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  // Everything else goes to the network as if this file did not exist.
  if (e.request.mode === "navigate" && e.request.method === "GET") e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE)));
});

// An alert arrives empty. These words are all a locked phone can show.
const WORDS = { en: "Something needs your attention. Open to see it.", hi: "कुछ आपका ध्यान माँगता है। देखने के लिए खोलें।", gu: "કંઈક તમારું ધ્યાન માગે છે. જોવા માટે ખોલો." };
self.addEventListener("push", (e) => {
  const lang = new URL(self.location.href).searchParams.get("lang");
  e.waitUntil(self.registration.showNotification("Rinmukti", { body: WORDS[lang] || WORDS.en, lang: WORDS[lang] ? lang : "en", icon: "/icons/192.png", tag: "rinmukti", data: "/notifications/open" }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.openWindow(e.notification.data || "/notifications/open"));
});
