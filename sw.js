/* BCG GIS — PWA Service Worker (v140) + Background Web Push */
const CACHE_NAME = "bcg-gis-pwa-v219";

self.addEventListener("install", event => {
    self.skipWaiting();
});

self.addEventListener("activate", event => {
    event.waitUntil(
        caches.keys().then(keys =>
            Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
        ).then(() => self.clients.claim())
    );
});

self.addEventListener("fetch", event => {
    const url = new URL(event.request.url);
    if (url.origin !== self.location.origin) return;
    if (event.request.method !== "GET") return;
    event.respondWith(
        fetch(event.request, { cache: "no-cache" }).catch(() => caches.match(event.request))
    );
});

/* ARXA PLAN WEB PUSH BİLDİRİŞİ (Sayt bağlı və telefon kilidli olanda belə ekrana düşür!) */
self.addEventListener("push", event => {
    let data = {
        title: "🚨 BCG GIS Bildirişi",
        body: "Yeni əməliyyat daxil oldu.",
        kind: "fault",
        url: "./?homeTab=daily"
    };
    if (event.data) {
        try {
            const parsed = event.data.json();
            if (parsed && typeof parsed === "object") data = { ...data, ...parsed };
        } catch (_) {
            const txt = event.data.text?.();
            if (txt) data.body = txt;
        }
    }
    const isFault = data.kind === "fault" || data.kind === "weather"; // hava xəbərdarlığı da ekranda qalır
    const options = {
        body: data.body || "",
        silent: false,
        tag: data.tag || `bcg_${data.kind || "alert"}_${Date.now()}`,
        renotify: true,
        requireInteraction: isFault,
        vibrate: isFault ? [300, 120, 300, 120, 450] : [180, 100, 180],
        data: { url: data.url || "./", kind: data.kind || "fault" }
    };
    event.waitUntil(self.registration.showNotification(data.title || "BCG GIS", options));
});

self.addEventListener("notificationclick", event => {
    event.notification.close();
    // v184: bildirişdən YALNIZ öz saytımız açılır (kənar link → ana səhifə) — fişinq qadağası
    let targetUrl = self.location.origin + "/";
    try {
        const u = new URL(event.notification.data?.url || "./", self.location.origin);
        if (u.origin === self.location.origin) targetUrl = u.href;
    } catch (_) {}
    event.waitUntil(
        clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
            for (const client of list) {
                // v214: ayrıca Status linki (/status) HOME bildirişini qəbul etmir → HOME tabı və ya yeni pəncərə
                if (/\/status\/?(\?|#|$)/.test(new URL(client.url).pathname + "?")) continue;
                if (client.url.startsWith(self.location.origin) && "focus" in client) {
                    client.postMessage({ type: "BCG_OPEN_HOME_TAB", url: targetUrl });
                    return client.focus();
                }
            }
            if (clients.openWindow) return clients.openWindow(targetUrl);
        })
    );
});
