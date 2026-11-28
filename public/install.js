// Installing Thread as an app. Chrome fires beforeinstallprompt once the page qualifies (https, the manifest, a
// service worker that handles page loads, and a little use); the prompt is held for the card above the chips and
// the Install row in Settings, instead of Chrome's own banner. Safari and Silk have no prompt, so Settings gives
// the menu steps there.

const KEY_LATER = "thread.install.later";
const LATER_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * deps: { storage, toast, card, allow, later, canShowCard }. canShowCard() is false while another card is showing;
 * call offerCard() when that card goes away.
 * win stands in for window in tests.
 */
export function createInstall(deps, win = window) {
	const { storage, toast, card } = deps;
	let deferred = null;
	let installed = false;
	const listeners = new Set();
	const changed = () => listeners.forEach((fn) => fn());
	const standalone = () => installed || win.matchMedia?.("(display-mode: standalone)").matches || win.navigator?.standalone === true;
	const snoozed = () => Number(storage.get(KEY_LATER)) > Date.now();
	const nav = win.navigator || {};
	const ios = /iP(hone|ad|od)/.test(nav.userAgent || "") || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);

	/** Shows the card when a prompt is held, it isn't snoozed, and no other card is showing. */
	function offerCard() {
		if (deferred && !snoozed() && deps.canShowCard()) card.hidden = false;
	}

	win.addEventListener("beforeinstallprompt", (event) => {
		event.preventDefault();
		deferred = event;
		offerCard();
		changed();
	});
	win.addEventListener("appinstalled", () => {
		deferred = null;
		installed = true;
		card.hidden = true;
		toast("Thread is installed. Open it from your home screen.");
		changed();
	});

	/** Shows the browser's install dialog. A held prompt can be shown once; Chrome offers a new one on a later load. */
	async function prompt() {
		const event = deferred;
		if (!event) return;
		deferred = null;
		card.hidden = true;
		changed();
		try {
			await event.prompt();
			const { outcome } = await event.userChoice;
			if (outcome !== "accepted") storage.set(KEY_LATER, String(Date.now() + LATER_MS));
		} catch {
			toast("Couldn't open the install dialog. Use the browser menu instead.");
		}
	}

	deps.allow.addEventListener("click", () => prompt());
	deps.later.addEventListener("click", () => {
		card.hidden = true;
		storage.set(KEY_LATER, String(Date.now() + LATER_MS));
	});

	return {
		/**
		 * "installed" (running as the app), "ready" (the browser's dialog can open), "ios" (Safari's Share menu) or
		 * "manual" (the browser's own menu).
		 */
		status() {
			if (standalone()) return "installed";
			if (deferred) return "ready";
			return ios ? "ios" : "manual";
		},
		prompt,
		offerCard,
		/** Calls fn whenever status() may have changed. Returns a function that stops it. */
		onChange(fn) {
			listeners.add(fn);
			return () => listeners.delete(fn);
		},
	};
}
