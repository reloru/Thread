// Service worker: page loads and notifications. app.js registers it on every load, because Chrome offers to install
// the app only when a service worker handles page loads (for any install before Chrome 108, and still for its
// automatic prompt). The app has no offline mode: a page load that fails gets the offline page instead of the
// browser's error. A push carries JSON { title, body, until? }; "{until}" in the body becomes the local time of `until`.

// Rename when a file in OFFLINE changes, so installing the new worker caches the new copies.
const CACHE = "thread-offline-1";
const OFFLINE_PAGE = "/offline/";
const OFFLINE = [OFFLINE_PAGE, "/offline/offline.css", "/icons/icon-192.png"];

self.addEventListener("install", (event) => {
	// A failed download leaves the worker without the offline page, not uninstalled: notifications still need it.
	event.waitUntil(
		caches
			.open(CACHE)
			.then((cache) => cache.addAll(OFFLINE))
			.catch(() => {})
			.then(() => self.skipWaiting()),
	);
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		(async () => {
			for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
			await self.registration.navigationPreload?.enable();
			await self.clients.claim();
		})(),
	);
});

self.addEventListener("fetch", (event) => {
	const { request } = event;
	if (request.mode === "navigate") {
		event.respondWith(
			(async () => {
				try {
					return (await event.preloadResponse) || (await fetch(request));
				} catch {
					return (await caches.match(OFFLINE_PAGE)) || Response.error();
				}
			})(),
		);
		return;
	}
	// The offline page's stylesheet and icon: from the network while it answers, then from the cache.
	const url = new URL(request.url);
	if (request.method === "GET" && url.origin === location.origin && OFFLINE.includes(url.pathname)) {
		event.respondWith(fetch(request).catch(async () => (await caches.match(url.pathname)) || Response.error()));
	}
});

self.addEventListener("push", (event) => {
	let data = {};
	try {
		data = event.data ? event.data.json() : {};
	} catch {}
	const until = data.until ? new Date(data.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
	const body = String(data.body || "").replace("{until}", until);
	event.waitUntil(self.registration.showNotification(data.title || "Thread", { body, icon: "/icons/icon-192.png", tag: data.tag }));
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	event.waitUntil(
		self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
			const open = windows[0];
			return open ? open.focus() : self.clients.openWindow("/");
		}),
	);
});
