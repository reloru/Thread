import { test } from "node:test";
import assert from "node:assert/strict";
import { createInstall } from "../public/install.js";

const FIRE_HD = "Mozilla/5.0 (Linux; Android 9; KFTRWI) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/101.0.0.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3 Mobile/15E148 Safari/604.1";
const tick = () => new Promise((resolve) => setImmediate(resolve));

function setup({ standalone = false, ua = FIRE_HD, otherCard = false, store = new Map() } = {}) {
	const win = new EventTarget();
	win.matchMedia = (query) => ({ matches: standalone && query === "(display-mode: standalone)" });
	win.navigator = { userAgent: ua, platform: "Linux armv8l", maxTouchPoints: 5 };
	const storage = { get: (k) => store.get(k) ?? null, set: (k, v) => store.set(k, v) };
	const toasts = [];
	const card = { hidden: true };
	const allow = new EventTarget();
	const later = new EventTarget();
	const install = createInstall({ storage, toast: (t) => toasts.push(t), card, allow, later, canShowCard: () => !(otherCard && otherCard.showing !== false) }, win);
	let changes = 0;
	install.onChange(() => changes++);
	// Chrome's BeforeInstallPromptEvent: prompt() opens the dialog, userChoice settles with the answer.
	const offer = (outcome = "accepted") => {
		const event = new Event("beforeinstallprompt", { cancelable: true });
		event.prompts = 0;
		event.prompt = async () => void event.prompts++;
		event.userChoice = Promise.resolve({ outcome, platform: "web" });
		win.dispatchEvent(event);
		return event;
	};
	return { win, install, card, allow, later, store, toasts, offer, changes: () => changes };
}

test("install: Chrome's prompt is held for the card, and Install opens it once", async () => {
	const t = setup();
	assert.equal(t.install.status(), "manual");
	const event = t.offer();
	assert.equal(event.defaultPrevented, true, "Chrome's own banner is not shown");
	assert.equal(t.card.hidden, false);
	assert.equal(t.install.status(), "ready");
	assert.equal(t.changes(), 1);
	t.allow.dispatchEvent(new Event("click"));
	await tick();
	assert.equal(event.prompts, 1);
	assert.equal(t.card.hidden, true);
	assert.equal(t.install.status(), "manual", "a held prompt opens once");
	await t.install.prompt();
	assert.equal(event.prompts, 1);
	assert.equal(t.store.get("thread.install.later"), undefined, "accepting does not snooze the card");
});

test("install: Not now and a dismissed dialog hide the card for 30 days; Settings can still install", async () => {
	const t = setup();
	t.offer();
	t.later.dispatchEvent(new Event("click"));
	assert.equal(t.card.hidden, true);
	const until = Number(t.store.get("thread.install.later"));
	assert.ok(Math.abs(until - (Date.now() + 30 * 864e5)) < 5000);
	const again = t.offer();
	assert.equal(t.card.hidden, true, "no card while snoozed");
	assert.equal(t.install.status(), "ready", "the Settings button still works");
	await t.install.prompt();
	assert.equal(again.prompts, 1);

	const d = setup();
	d.offer("dismissed");
	await d.install.prompt();
	assert.ok(Number(d.store.get("thread.install.later")) > Date.now());
});

test("install: no card while another card is showing; it comes once that card is answered", () => {
	const other = { showing: true };
	const t = setup({ otherCard: other });
	t.offer();
	assert.equal(t.card.hidden, true);
	assert.equal(t.install.status(), "ready");
	other.showing = false;
	t.install.offerCard();
	assert.equal(t.card.hidden, false);
});

test("install: running as the app, or once installed, reports installed and shows no card", () => {
	const app = setup({ standalone: true });
	assert.equal(app.install.status(), "installed");

	const t = setup();
	t.offer();
	t.win.dispatchEvent(new Event("appinstalled"));
	assert.equal(t.install.status(), "installed");
	assert.equal(t.card.hidden, true);
	assert.deepEqual(t.toasts, ["Thread is installed. Open it from your home screen."]);
});

test("install: Safari on iPhone gets the Share menu steps", () => {
	assert.equal(setup({ ua: IPHONE }).install.status(), "ios");
	assert.equal(setup({ ua: IPHONE, standalone: true }).install.status(), "installed");
});

test("install: a prompt that fails says to use the browser menu", async () => {
	const t = setup();
	const event = t.offer();
	event.prompt = async () => {
		throw new DOMException("not allowed", "NotAllowedError");
	};
	await t.install.prompt();
	assert.deepEqual(t.toasts, ["Couldn't open the install dialog. Use the browser menu instead."]);
});
