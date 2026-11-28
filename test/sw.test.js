import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const src = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");

// The worker's globals: self (events, registration, clients), caches and fetch. online=false makes every download fail.
function loadWorker({ online = true, caches: start = {} } = {}) {
	const handlers = {};
	const stores = new Map(Object.entries(start).map(([name, entries]) => [name, new Map(Object.entries(entries))]));
	const state = { fetched: [], preloadEnabled: false, claimed: false };
	const caches = {
		open: async (name) => {
			if (!stores.has(name)) stores.set(name, new Map());
			const store = stores.get(name);
			return {
				addAll: async (urls) => {
					if (!online) throw new TypeError("Failed to fetch");
					for (const url of urls) store.set(url, `cached ${url}`);
				},
			};
		},
		keys: async () => [...stores.keys()],
		delete: async (name) => stores.delete(name),
		match: async (url) => {
			for (const store of stores.values()) if (store.has(url)) return new Response(store.get(url));
		},
	};
	const self = {
		addEventListener: (type, fn) => (handlers[type] = fn),
		skipWaiting: async () => {},
		registration: { navigationPreload: { enable: async () => void (state.preloadEnabled = true) } },
		clients: { claim: async () => void (state.claimed = true) },
	};
	const fetch = async (request) => {
		state.fetched.push(request.url);
		if (!online) throw new TypeError("Failed to fetch");
		return new Response(`network ${request.url}`);
	};
	runInNewContext(src, { self, caches, fetch, Response, URL, String, Date, location: new URL("https://thread.test/sw.js") });
	const lifecycle = async (type) => {
		let done;
		handlers[type]({ waitUntil: (p) => (done = p) });
		await done;
	};
	const navigate = async (url, { mode = "navigate", method = "GET", preload } = {}) => {
		let responded = null;
		handlers.fetch({ request: { url, mode, method }, preloadResponse: preload ?? Promise.resolve(undefined), respondWith: (p) => (responded = p) });
		return responded && (await responded);
	};
	return { stores, state, lifecycle, navigate };
}

test("sw: installing caches the offline page; activating drops old caches and turns on navigation preload", async () => {
	const w = loadWorker({ caches: { "thread-offline-0": { "/offline/": "old" } } });
	await w.lifecycle("install");
	assert.deepEqual([...w.stores.get("thread-offline-1").keys()], ["/offline/", "/offline/offline.css", "/icons/icon-192.png"]);
	await w.lifecycle("activate");
	assert.deepEqual([...w.stores.keys()], ["thread-offline-1"]);
	assert.equal(w.state.preloadEnabled, true);
	assert.equal(w.state.claimed, true);
});

test("sw: a failed download still installs the worker", async () => {
	const w = loadWorker({ online: false });
	await w.lifecycle("install");
	assert.equal(w.stores.get("thread-offline-1").size, 0);
});

test("sw: page loads go to the network, using the preloaded response when there is one", async () => {
	const w = loadWorker();
	assert.equal(await (await w.navigate("https://thread.test/")).text(), "network https://thread.test/");
	const preloaded = await w.navigate("https://thread.test/", { preload: Promise.resolve(new Response("preloaded")) });
	assert.equal(await preloaded.text(), "preloaded");
	assert.deepEqual(w.state.fetched, ["https://thread.test/"], "no second request when the preload answered");
});

test("sw: API calls and the app's files go straight to the network, untouched", async () => {
	const w = loadWorker();
	assert.equal(await w.navigate("https://thread.test/api/chat", { mode: "cors", method: "POST" }), null);
	assert.equal(await w.navigate("https://thread.test/app.js", { mode: "no-cors" }), null);
	assert.equal(await w.navigate("https://elsewhere.test/offline/offline.css", { mode: "no-cors" }), null);
	assert.deepEqual(w.state.fetched, []);
});

test("sw: the offline page's stylesheet and icon come from the network, or from the cache offline", async () => {
	const online = loadWorker();
	const css = await online.navigate("https://thread.test/offline/offline.css", { mode: "no-cors" });
	assert.equal(await css.text(), "network https://thread.test/offline/offline.css");

	const w = loadWorker({ online: false, caches: { "thread-offline-1": { "/offline/offline.css": "css", "/icons/icon-192.png": "png" } } });
	assert.equal(await (await w.navigate("https://thread.test/offline/offline.css", { mode: "no-cors" })).text(), "css");
	assert.equal(await (await w.navigate("https://thread.test/icons/icon-192.png", { mode: "no-cors" })).text(), "png");
	assert.equal((await loadWorker({ online: false }).navigate("https://thread.test/icons/icon-192.png", { mode: "no-cors" })).type, "error");
});

test("sw: offline, a page load gets the cached offline page, or the browser's error without one", async () => {
	const w = loadWorker({ online: false, caches: { "thread-offline-1": { "/offline/": "offline page" } } });
	const failed = Promise.reject(new TypeError("Failed to fetch"));
	failed.catch(() => {});
	assert.equal(await (await w.navigate("https://thread.test/", { preload: failed })).text(), "offline page");

	const empty = loadWorker({ online: false });
	assert.equal((await empty.navigate("https://thread.test/")).type, "error");
});
