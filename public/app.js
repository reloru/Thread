import { healStreaming, renderMarkdown } from "./markdown.js";
import { blockView } from "./render.js";
import * as db from "./db.js";
import { createSettings } from "./settings.js";
import { createVoice } from "./voice.js";
import { createUsage } from "./usage.js";
import { createNotify } from "./notify.js";
import { createInstall } from "./install.js";
import { createGeneral } from "./general.js";
import { createWords } from "./words.js";
import { makeTitle, matchesTerms, searchTerms, snippet } from "./chats.js";
import { createBackup, deliver } from "./backup.js";
import { createViewer } from "./viewer.js";
import { checkPage } from "./page.js";

// Stops here, before anything uses the page, when the page and the scripts are from different versions.
if (!checkPage()) throw new Error("Page and scripts are from different versions.");

const $ = (id) => document.getElementById(id);
const els = {
	scroller: $("scroller"),
	messages: $("messages"),
	topbar: document.querySelector(".topbar"),
	input: $("input"),
	form: $("form"),
	sendBtn: $("sendBtn"),
	attachBtn: $("attachBtn"),
	voiceBtn: $("voiceBtn"),
	voice: $("voice"),
	file: $("file"),
	attachments: $("attachments"),
	toolChips: $("toolChips"),
	usage: $("usage"),
	notice: $("notice"),
	editing: $("editing"),
	editCancel: $("editCancel"),
	toBottom: $("toBottom"),
	menuBtn: $("menuBtn"),
	newBtn: $("newBtn"),
	drawerNew: $("drawerNew"),
	drawer: $("drawer"),
	scrim: $("scrim"),
	chatList: $("chatList"),
	chatSearch: $("chatSearch"),
	chatSheet: $("chatSheet"),
	chatSheetTitle: $("chatSheetTitle"),
	chatRename: $("chatRename"),
	chatShare: $("chatShare"),
	chatDelete: $("chatDelete"),
	backupFile: $("backupFile"),
	viewer: $("viewer"),
	viewerImg: $("viewerImg"),
	viewerClose: $("viewerClose"),
	viewerShare: $("viewerShare"),
	prefsBtn: $("prefsBtn"),
	notifyCard: $("notifyCard"),
	installCard: $("installCard"),
	installAllow: $("installAllow"),
	installLater: $("installLater"),
	notifyAllow: $("notifyAllow"),
	notifyLater: $("notifyLater"),
	modelBtn: $("modelBtn"),
	modelName: $("modelName"),
	sheet: $("sheet"),
	modelList: $("modelList"),
	settingsBtn: $("settingsBtn"),
	settings: $("settings"),
	settingsBack: $("settingsBack"),
	settingsReset: $("settingsReset"),
	settingsTitle: $("settingsTitle"),
	settingsBody: $("settingsBody"),
	prefs: $("prefs"),
	prefsBack: $("prefsBack"),
	prefsBody: $("prefsBody"),
	lock: $("lock"),
	lockForm: $("lockForm"),
	passInput: $("passInput"),
	passToggle: $("passToggle"),
	unlockBtn: $("unlockBtn"),
	lockError: $("lockError"),
	toast: $("toast"),
	announce: $("announce"),
	app: $("app"),
};

const KEY_TOKEN = "thread.token";
// Earlier versions stored the passcode itself; it is swapped for a sign-in token once, then removed.
const KEY_PASS = "thread.passcode";
const KEY_MODEL = "thread.model";
// What is typed and not yet sent. iPhone can close the app while it is in the background; the text comes back.
const KEY_DRAFT = "thread.draft";
const MAX_ATTACH = 4;
const MAX_DOCS = 5;
const MAX_IMAGE_EDGE = 1536;
// Must stay within the Worker's 24-image cap and 20 MB body limit.
const MAX_SEND_IMAGES = 24;
const IMAGE_BYTE_BUDGET = 15 * 1024 * 1024;
const IMAGE_DROPPED = "[An earlier image was omitted to stay within the per-request image limit.]";
const IMAGE_UNSEEN = "[An image was attached here, but the current model cannot view images.]";
const COARSE = matchMedia("(pointer: coarse)").matches;
const REDUCED_MOTION = matchMedia("(prefers-reduced-motion: reduce)");

const storage = {
	get(k) {
		try {
			return localStorage.getItem(k);
		} catch {
			return null;
		}
	},
	/** Returns false when the device refused to store it. */
	set(k, v) {
		try {
			localStorage.setItem(k, v);
			return true;
		} catch {
			return false;
		}
	},
	del(k) {
		try {
			localStorage.removeItem(k);
		} catch {}
	},
};

const state = {
	token: storage.get(KEY_TOKEN),
	models: [],
	defaultModel: null,
	model: storage.get(KEY_MODEL),
	chat: null,
	pending: [],
	docs: [],
	processing: 0,
	busy: false,
	controller: null,
	replyId: null,
	stick: true,
	// Set while a sent message is being edited: { id, draft }, draft being what the composer held before.
	editing: null,
};

class AuthError extends Error {}

const words = createWords({ storage });

const settings = createSettings({ storage, el, icon, words });

const voice = createVoice({
	storage,
	el,
	icon,
	toast,
	api,
	isAuthError: (err) => err instanceof AuthError,
	turn: voiceTurn,
	stopReply: abortStream,
	cutReply,
	modelName: () => currentModel()?.name || "",
	syncModal,
});

const usage = createUsage({ storage, el, api, canFetch: () => Boolean(state.token), button: els.usage });

const notify = createNotify({
	storage,
	api,
	toast,
	card: els.notifyCard,
	allow: els.notifyAllow,
	later: els.notifyLater,
	onCardDone: () => install.offerCard(),
});

const install = createInstall({
	storage,
	toast,
	card: els.installCard,
	allow: els.installAllow,
	later: els.installLater,
	canShowCard: () => els.notifyCard.hidden,
});

const backup = createBackup({ db, storage });

const viewer = createViewer({
	root: els.viewer,
	img: els.viewerImg,
	close: els.viewerClose,
	share: els.viewerShare,
	onOpen: syncModal,
	onClose: syncModal,
	deliver,
	toast,
});

const general = createGeneral({
	storage,
	el,
	icon,
	notify,
	install,
	words,
	backup,
	picker: els.backupFile,
	onImport: chatsImported,
	currentModel: () => currentModel(),
});

function init() {
	// Chrome offers to install the app only once this worker controls the page (sw.js).
	navigator.serviceWorker?.register("/sw.js").catch(() => {});
	fitViewport();
	bindEvents();
	els.input.enterKeyHint = COARSE ? "enter" : "send";
	newChat();
	els.input.value = storage.get(KEY_DRAFT) || "";
	autosize();
	if (state.token) {
		start();
		return;
	}
	const saved = storage.get(KEY_PASS);
	if (!saved) {
		showLock();
		return;
	}
	signIn(saved)
		.then((result) => {
			if (!result.status) start();
			else showLock(result.status === 401 ? "Passcode is no longer valid." : result.error);
		})
		.catch(() => showLock("Network error. Enter the passcode to try again."));
}

// Runs once this device is signed in.
function start() {
	loadModels().catch(() => {});
	renderChatList();
	openUnfinished();
	usage.start();
	notify.start();
	// Asks the browser not to clear this app's storage (and so its sign-in) when the device runs low on space.
	navigator.storage?.persist?.().catch(() => {});
}

// Reopens the latest chat when its reply was still coming in when the app last closed.
async function openUnfinished() {
	try {
		const [latest] = await db.listChats();
		const chat = latest && (await db.getChat(latest.id));
		if (chat && canResume(chat) && !state.chat.messages.length) openChat(chat.id);
	} catch {}
}

/* ---------- API ---------- */

async function api(path, options = {}) {
	const res = await fetch(path, {
		...options,
		headers: { ...(options.headers || {}), authorization: `Bearer ${state.token || ""}` },
	});
	if (res.status === 401) {
		state.token = null;
		storage.del(KEY_TOKEN);
		showLock("Signed out. Enter the passcode again.");
		throw new AuthError("Locked");
	}
	return res;
}

// Exchanges the passcode for this device's sign-in token. Returns {} or { status, error }.
async function signIn(pass) {
	const res = await fetch("/api/auth", { method: "POST", headers: { authorization: bearer(pass) } });
	if (!res.ok) {
		const error = await errorText(res);
		if (res.status === 401) storage.del(KEY_PASS);
		return { status: res.status, error };
	}
	const { token } = await res.json();
	state.token = token;
	storage.set(KEY_TOKEN, token);
	storage.del(KEY_PASS);
	return {};
}

// Header values must be ISO-8859-1, so the passcode is percent-encoded; the Worker decodes it.
function bearer(pass) {
	return `Bearer ${encodeURIComponent(pass)}`;
}

async function errorText(res) {
	try {
		const data = await res.json();
		if (data?.error) return data.error;
	} catch {}
	return `Request failed (${res.status})`;
}

async function loadModels() {
	try {
		const res = await api("/api/models");
		if (!res.ok) throw new Error(await errorText(res));
		const data = await res.json();
		state.models = data.models;
		state.defaultModel = data.default;
		if (!state.models.some((m) => m.id === state.model)) state.model = data.default;
		updateModelUI();
	} catch (err) {
		if (!(err instanceof AuthError)) toast(err.message || "Couldn't load models");
		throw err;
	}
}

function currentModel() {
	return state.models.find((m) => m.id === state.model) || null;
}

function modelLabel(id) {
	return state.models.find((m) => m.id === id)?.name || id?.split("/").pop() || "";
}

/* ---------- Lock ---------- */

function showLock(message = "") {
	abortStream();
	closeOverlays();
	els.lock.hidden = false;
	syncModal();
	els.lockError.textContent = message;
	els.passInput.value = "";
	setTimeout(() => els.passInput.focus(), 60);
}

async function unlock(event) {
	event.preventDefault();
	const pass = els.passInput.value.trim();
	if (!pass) return;
	els.unlockBtn.disabled = true;
	els.lockError.textContent = "";
	try {
		const result = await signIn(pass);
		if (result.status) {
			// A 401 carries a warning on the last try before a lockout; otherwise it is a plain wrong passcode.
			els.lockError.textContent = result.status === 401 && result.error === "Unauthorized" ? "Incorrect passcode." : result.error;
			if (result.status === 401) els.passInput.select();
			return;
		}
		els.lock.hidden = true;
		syncModal();
		els.passInput.blur();
		start();
	} catch {
		els.lockError.textContent = "Network error. Try again.";
	} finally {
		els.unlockBtn.disabled = false;
	}
}

/* ---------- Chats ---------- */

function uid() {
	return crypto.randomUUID();
}

function newChat() {
	abortStream();
	cancelEdit();
	const now = Date.now();
	state.chat = { id: uid(), title: "New chat", created: now, updated: now, messages: [], tools: [] };
	renderConversation();
	renderToolChips();
}

async function openChat(id) {
	if (id === state.chat?.id) {
		closeOverlays({ keepSearch: true });
		return;
	}
	abortStream();
	let chat = null;
	try {
		chat = await db.getChat(id);
	} catch {}
	if (!chat) {
		toast("Chat not found");
		renderChatList();
		return;
	}
	cancelEdit();
	state.chat = chat;
	renderConversation();
	renderToolChips();
	closeOverlays({ keepSearch: true });
	resumeReply(chat);
}

function renderToolChips() {
	const on = state.chat?.tools || [];
	for (const chip of els.toolChips.querySelectorAll(".chip")) {
		chip.setAttribute("aria-pressed", String(on.includes(chip.dataset.tool)));
	}
}

function toggleTool(tool) {
	const chat = state.chat;
	const on = new Set(chat.tools || []);
	if (on.has(tool)) on.delete(tool);
	else on.add(tool);
	chat.tools = [...on];
	renderToolChips();
	persist(chat);
}

async function persist(chat) {
	if (!chat.messages.length || chat.deleted) return;
	try {
		await db.saveChat(chat);
	} catch {
		toast("Couldn't save chat on this device");
	}
}

// The chat list, or, while the search box has text, the chats that have every word of it (title or messages).
const search = { index: null, seq: 0, timer: 0 };

async function renderChatList() {
	const seq = ++search.seq;
	const terms = searchTerms(els.chatSearch.value);
	const list = els.chatList;
	if (terms.length) {
		// The searchable text is read once per look at the list; the list being opened or changed drops it.
		search.index ??= db.searchIndex().then((rows) => rows.map((r) => ({ ...r, lowerTitle: r.title.toLowerCase(), lower: r.text.toLowerCase() })));
		let rows = [];
		try {
			rows = await search.index;
		} catch {
			search.index = null;
		}
		if (seq !== search.seq) return;
		const hits = rows.filter((r) => matchesTerms(terms, r.lowerTitle, r.lower));
		list.replaceChildren(...hits.map((r) => chatRow(r, snippet(r.text, r.lower, terms))));
		if (!hits.length) list.append(el("div", "chat-empty", "No chats match"));
		return;
	}
	let chats = [];
	try {
		chats = await db.listChats();
	} catch {}
	if (seq !== search.seq) return;
	list.replaceChildren();
	if (!chats.length) {
		list.append(el("div", "chat-empty", "No chats yet"));
		return;
	}
	const startOfDay = new Date().setHours(0, 0, 0, 0);
	const day = 86400000;
	const groupOf = (t) =>
		t >= startOfDay ? "Today" : t >= startOfDay - day ? "Yesterday" : t >= startOfDay - 7 * day ? "Previous 7 days" : "Older";
	let current = null;
	for (const c of chats) {
		const g = groupOf(c.updated);
		if (g !== current) {
			current = g;
			list.append(el("div", "chat-group", g));
		}
		list.append(chatRow(c));
	}
}

// One row of the chat list. parts: the snippet of a search hit, as [{ text, hit }].
function chatRow(c, parts = []) {
	const row = el("div", `chat-item${state.chat?.id === c.id ? " active" : ""}`);
	row.dataset.id = c.id;
	row.dataset.title = c.title;
	const open = el("button", "open");
	open.type = "button";
	open.append(el("span", "chat-title", c.title));
	if (parts.length) {
		const line = el("span", "chat-snippet");
		line.append(...parts.map((p) => (p.hit ? el("mark", "", p.text) : p.text)));
		open.append(line);
	}
	const more = iconButton("i-more", `Options for ${c.title}`);
	more.classList.add("more");
	row.append(open, more);
	return row;
}

function chatsChanged() {
	search.index = null;
	return renderChatList();
}

/* ---------- Chat options (the sheet behind a row's ⋯) ---------- */

let sheetChat = null;

function openChatSheet(id, title) {
	sheetChat = { id, title };
	els.chatSheetTitle.textContent = title;
	els.chatSearch.blur();
	els.drawer.inert = true;
	els.chatSheet.inert = false;
	els.chatSheet.classList.add("open");
	els.scrim.classList.add("raised");
	syncModal();
}

function closeChatSheet() {
	if (!els.chatSheet.classList.contains("open")) return;
	sheetChat = null;
	document.activeElement?.blur();
	els.chatSheet.classList.remove("open");
	els.chatSheet.inert = true;
	els.scrim.classList.remove("raised");
	els.drawer.inert = !els.drawer.classList.contains("open");
	syncModal();
}

async function renameChat() {
	const target = sheetChat;
	if (!target) return;
	const typed = prompt("Rename chat", target.title);
	closeChatSheet();
	const title = (typed || "").replace(/\s+/g, " ").trim().slice(0, 200);
	if (!title || title === target.title) return;
	try {
		await db.renameChat(target.id, title);
	} catch {
		toast("Couldn't rename the chat");
		return;
	}
	if (state.chat.id === target.id) Object.assign(state.chat, { title, renamed: true });
	chatsChanged();
}

async function shareChat() {
	const target = sheetChat;
	if (!target) return;
	closeChatSheet();
	let chat = null;
	try {
		chat = target.id === state.chat.id ? state.chat : await db.getChat(target.id);
	} catch {}
	if (!chat) {
		toast("Chat not found");
		return;
	}
	const file = backup.chatFile(chat, modelLabel);
	const result = await deliver(file);
	if (result === "saved") toast(`Saved ${file.name}`);
	else if (result === "blocked") toast("Couldn't open the share sheet. Try again.");
}

async function deleteChat() {
	const target = sheetChat;
	if (!target || !confirm(`Delete “${target.title}”?`)) return;
	closeChatSheet();
	if (state.chat.id === target.id) state.chat.deleted = true;
	try {
		await db.deleteChat(target.id);
	} catch {}
	if (state.chat.id === target.id) newChat();
	chatsChanged();
}

// Chats a backup import stored (general.js). The open chat is shown again if it was one of them.
async function chatsImported(ids) {
	chatsChanged();
	if (!ids.includes(state.chat.id) || state.controller || state.busy) return;
	try {
		const chat = await db.getChat(state.chat.id);
		if (!chat) return;
		cancelEdit();
		state.chat = chat;
		renderConversation();
		renderToolChips();
	} catch {}
}

/* ---------- Rendering ---------- */

function el(tag, className, text) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

function icon(id) {
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
	use.setAttribute("href", `#${id}`);
	svg.append(use);
	return svg;
}

function iconButton(id, label) {
	const b = el("button", "icon-btn");
	b.type = "button";
	b.setAttribute("aria-label", label);
	b.append(icon(id));
	return b;
}

function renderConversation() {
	els.messages.replaceChildren();
	for (const msg of state.chat.messages) appendMessage(msg, false);
	updateEmpty();
	updateRegen();
	syncEditing();
	state.stick = true;
	scrollToBottom();
}

function updateEmpty() {
	els.scroller.classList.toggle("has-messages", state.chat.messages.length > 0);
}

function appendMessage(msg, live) {
	let view;
	if (msg.role === "user") {
		const node = el("div", "msg user");
		if (msg.images?.length) {
			const imgs = el("div", "user-images");
			for (const src of msg.images) {
				const img = el("img");
				img.src = src;
				img.alt = "Attached image";
				img.loading = "lazy";
				imgs.append(img);
			}
			node.append(imgs);
		}
		if (msg.files?.length) {
			const files = el("div", "user-files");
			for (const f of msg.files) {
				const chip = el("div", "file-chip");
				chip.append(icon("i-file"), el("span", "", f.name));
				files.append(chip);
			}
			node.append(files);
		}
		if (msg.content) node.append(el("div", "bubble", msg.content));
		node.dataset.id = msg.id;
		const actions = el("div", "actions user-actions");
		const copy = iconButton("i-copy", "Copy message");
		copy.hidden = !msg.content;
		copy.addEventListener("click", () => copyText(msg.content, copy));
		const edit = iconButton("i-edit", "Edit message");
		edit.addEventListener("click", () => startEdit(msg));
		actions.append(copy, edit);
		node.append(actions);
		view = { node };
	} else {
		const node = el("div", "msg assistant");
		const thinking = el("details", "thinking");
		const summary = el("summary");
		const thinkLabel = el("span", "think-label", "Thinking");
		summary.append(thinkLabel, icon("i-chev"));
		const thinkBody = el("div", "thinking-body md");
		thinking.append(summary, thinkBody);
		thinking.hidden = true;
		const toolsBox = el("div", "tool-runs");
		const answer = el("div", "md answer");
		const error = el("div", "error-box");
		error.hidden = true;
		const actions = el("div", "actions");
		const copy = iconButton("i-copy", "Copy response");
		copy.classList.add("copy");
		const regen = iconButton("i-redo", "Regenerate");
		regen.classList.add("regen");
		const meta = el("span", "meta");
		actions.append(copy, regen, meta);
		node.append(thinking, toolsBox, answer, error, actions);
		view = { node, thinking, thinkLabel, thinkBody, toolsBox, answer, error, actions, meta, msg, toolsVersion: -1 };
		view.thinkView = blockView(thinkBody);
		view.answerView = blockView(answer);
		thinking.addEventListener("toggle", () => {
			if (thinking.open) view.thinkView.render(view.msg.reasoning || "");
		});
		copy.addEventListener("click", () => copyText(view.msg.content, copy));
		regen.addEventListener("click", regenerate);
		renderAssistant(view, msg, live);
	}
	els.messages.append(view.node);
	return view;
}

function formatDuration(ms) {
	const s = Math.max(1, Math.round(ms / 1000));
	return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

function renderAssistant(view, msg, live) {
	const hasReasoning = Boolean(msg.reasoning);
	const thinkingLive = live && hasReasoning && !msg.content;
	view.thinking.hidden = !hasReasoning;
	view.thinking.classList.toggle("live", thinkingLive);
	view.thinkLabel.textContent = thinkingLive
		? "Thinking"
		: msg.thinkMs
			? `Thought for ${formatDuration(msg.thinkMs)}`
			: "Thoughts";
	if (hasReasoning && view.thinking.open) view.thinkView.render(thinkingLive ? healStreaming(msg.reasoning) : msg.reasoning);

	const tools = msg.tools || [];
	if (view.toolsVersion !== (msg.toolsVersion || 0)) {
		view.toolsVersion = msg.toolsVersion || 0;
		renderToolRuns(view.toolsBox, tools);
	}
	view.toolsBox.hidden = !tools.length;

	if (live && !msg.content && !hasReasoning && !tools.length) {
		if (!view.answer.querySelector(".dots")) {
			view.answer.replaceChildren(el("div", "dots"));
			view.answer.firstChild.append(el("i"), el("i"), el("i"));
			view.answerView.reset();
		}
	} else {
		view.answerView.render(live ? healStreaming(msg.content) : msg.content);
	}
	view.answer.classList.toggle("streaming", live && Boolean(msg.content));

	const notes = [];
	if (msg.stopped) notes.push("Stopped");
	if ((msg.pending && !live) || msg.lost) notes.push("Interrupted");
	if (msg.truncated) notes.push("Hit length limit");
	if (msg.toolCall) notes.push("Tool call requested (not run)");
	view.error.hidden = !msg.error;
	view.error.textContent = msg.error || "";
	view.actions.hidden = live;
	view.actions.querySelector(".copy").hidden = !msg.content;
	view.meta.textContent = [modelLabel(msg.model), ...notes].filter(Boolean).join(" · ");
}

// Links to pages named by tool results (search results come from third-party pages): http(s) only, text only.
function pageLink(url, text) {
	if (!/^https?:\/\//i.test(url || "")) return el("span", "", text);
	const a = el("a", "", text);
	a.href = url;
	a.target = "_blank";
	a.rel = "noopener noreferrer";
	return a;
}

function hostOf(url) {
	try {
		return new URL(url).host;
	} catch {
		return "";
	}
}

function renderSearch(run, t) {
	const r = t.result || {};
	const query = typeof t.args?.query === "string" ? t.args.query : "";
	const label = t.preparing ? "Writing a search" : `${t.running ? "Searching" : r.error ? "Couldn't search" : "Searched"} “${query}”`;
	const results = Array.isArray(r.results) ? r.results : [];
	if (!results.length) {
		const line = el("div", "tool-line");
		line.append(icon("i-search"), el("span", "tool-label", label));
		if (t.running) line.append(el("span", "tool-spin"));
		run.append(line);
		if (r.error) run.append(el("div", "error-box", r.error));
		return run;
	}
	// The result links fold away so a reply with a few searches stays short on a phone.
	const details = el("details", "tool-details");
	const summary = el("summary");
	summary.append(icon("i-search"), el("span", "tool-label", label), el("span", "tool-count", `${results.length}`), icon("i-chev"));
	const list = el("ol", "tool-results");
	for (const item of results) {
		const li = el("li");
		li.append(pageLink(item.url, String(item.title || item.url || "")), el("span", "tool-host", hostOf(item.url)));
		list.append(li);
	}
	details.append(summary, list);
	run.append(details);
	return run;
}

function renderToolRuns(box, tools) {
	box.replaceChildren(
		...tools.map((t) => {
			const run = el("div", "tool-run");
			const r = t.result || {};
			if (t.name === "web_search") return renderSearch(run, t);
			if (t.name !== "fetch_url" && t.name !== "run_python") {
				// A tool that doesn't exist (gpt-oss calls the find tool of its own browser): the call and its error.
				const line = el("div", "tool-line");
				const name = String(t.name || "").replace(/<\|[\s\S]*$/, "").slice(0, 40) || "a tool";
				line.append(icon("i-x"), el("span", "tool-label", `${t.preparing || t.running ? "Calling" : "Called"} ${name}`));
				if (t.running) line.append(el("span", "tool-spin"));
				run.append(line);
				if (r.error) run.append(el("div", "error-box", r.error));
				return run;
			}
			if (t.name === "fetch_url") {
				const line = el("div", "tool-line");
				line.append(icon("i-globe"));
				if (t.preparing) {
					line.append(el("span", "", "Writing a page request"), el("span", "tool-spin"));
					run.append(line);
					return run;
				}
				const url = typeof t.args?.url === "string" ? t.args.url : "";
				line.append(el("span", "", t.running ? "Reading " : r.error ? "Couldn't read " : "Read "));
				line.append(pageLink(url, hostOf(url) || url || "a page"));
				// A later part of a long page (fetch_url's start).
				const from = Number(t.args?.start);
				if (Number.isSafeInteger(from) && from > 0) line.append(el("span", "", `from ${from.toLocaleString()}`));
				if (t.running) line.append(el("span", "tool-spin"));
				run.append(line);
				if (r.error) run.append(el("div", "error-box", r.error));
				if (typeof r.screenshot === "string" && r.screenshot) {
					const imgs = el("div", "tool-images");
					const img = el("img");
					img.src = `data:image/jpeg;base64,${r.screenshot}`;
					img.alt = `Screenshot of ${hostOf(url) || "the page"}`;
					imgs.append(img);
					run.append(imgs);
				}
				return run;
			}
			const details = el("details", "tool-details");
			const summary = el("summary");
			summary.append(
				icon("i-code"),
				el("span", "", t.preparing ? "Writing Python" : t.running ? "Running Python" : r.error ? "Ran Python · error" : "Ran Python"),
			);
			if (t.running) summary.append(el("span", "tool-spin"));
			summary.append(icon("i-chev"));
			const body = el("div", "tool-body");
			const code = el("div", "md");
			code.innerHTML = renderMarkdown("```python\n" + String(t.args?.code ?? t.args?.raw ?? "") + "\n```");
			body.append(code);
			const out = [r.stdout, r.stderr].filter(Boolean).join("\n");
			if (out) body.append(el("pre", "tool-out", out));
			if (r.error) body.append(el("div", "error-box", r.error));
			details.append(summary, body);
			run.append(details);
			if (r.images?.length) {
				const imgs = el("div", "tool-images");
				for (const b64 of r.images) {
					const img = el("img");
					img.src = `data:image/png;base64,${b64}`;
					img.alt = "Figure from Python";
					imgs.append(img);
				}
				run.append(imgs);
			}
			return run;
		}),
	);
}

// tool_prepare: the model is writing a call (shown so a long or runaway call isn't silent); tool_start: it runs.
function handleToolEvent(msg, ev) {
	msg.tools ??= [];
	if (ev.type === "tool_prepare" || ev.type === "tool_start") {
		let t = msg.tools.find((x) => x.id === ev.id && x.running);
		if (!t) {
			t = { id: ev.id, name: ev.name, args: {}, running: true };
			msg.tools.push(t);
			// Each round of tool use starts a new paragraph, in the answer and in the thoughts.
			if (msg.content && !msg.content.endsWith("\n\n")) msg.content += "\n\n";
			if (msg.reasoning && !msg.reasoning.endsWith("\n\n")) msg.reasoning += "\n\n";
		}
		t.preparing = ev.type === "tool_prepare";
		if (ev.type === "tool_start") t.args = ev.args || {};
	} else if (ev.type === "tool_result") {
		const t = msg.tools.find((x) => x.id === ev.id && x.running);
		if (t) {
			t.running = false;
			t.preparing = false;
			t.result = ev.result || {};
		}
	}
	msg.toolsVersion = (msg.toolsVersion || 0) + 1;
}

function updateRegen() {
	const last = els.messages.lastElementChild;
	for (const b of els.messages.querySelectorAll(".regen")) b.hidden = b.closest(".msg") !== last;
}

function scrollToBottom() {
	const s = els.scroller;
	s.scrollTop = s.scrollHeight;
}

// While a reply streams, the page glides toward the bottom a little every frame. Setting the position on each
// update instead moved the whole text up a line at a time, at irregular intervals, which is hard to read.
// The glide holds off while a finger is down or the page is still coasting from a swipe.
const FOLLOW_TAU_MS = 100;
const FOLLOW_YIELD_MS = 180;
const follow = { raf: 0, last: 0, pos: 0, sent: [], held: false, yielded: 0 };

// Scroll-dependent chrome: the scroll-to-latest button and the top bar's divider. Returns the distance from the bottom.
function updateScrollUi() {
	const s = els.scroller;
	const distance = s.scrollHeight - s.scrollTop - s.clientHeight;
	els.toBottom.classList.toggle("show", distance > 240);
	els.topbar.classList.toggle("scrolled", s.scrollTop > 4);
	return distance;
}

function followBottom() {
	if (REDUCED_MOTION.matches) {
		scrollToBottom();
		return;
	}
	if (follow.raf) return;
	follow.last = 0;
	follow.pos = els.scroller.scrollTop;
	follow.raf = requestAnimationFrame(followStep);
}

function followStep(now) {
	follow.raf = 0;
	if (!state.stick) return;
	const s = els.scroller;
	const dt = follow.last ? Math.min(64, now - follow.last) : 16;
	follow.last = now;
	if (follow.held || now - follow.yielded < FOLLOW_YIELD_MS) {
		follow.pos = s.scrollTop;
		follow.raf = requestAnimationFrame(followStep);
		return;
	}
	if (Math.abs(s.scrollTop - follow.pos) > 1.5) follow.pos = s.scrollTop;
	const gap = s.scrollHeight - s.clientHeight - follow.pos;
	if (gap > 0.3) {
		// Exponential approach, never slower than half a pixel a frame so the last stretch still arrives.
		follow.pos += Math.min(gap, Math.max(0.5, gap * (1 - Math.exp(-dt / FOLLOW_TAU_MS))));
		s.scrollTop = follow.pos;
		follow.sent.push(s.scrollTop);
		if (follow.sent.length > 6) follow.sent.shift();
	}
	if (state.controller || gap > 0.3) follow.raf = requestAnimationFrame(followStep);
	else follow.sent.length = 0;
}

/* ---------- Sending ---------- */

function toApiMessages(messages, vision) {
	// Keep the newest images that fit; older ones become a text note so the request stays sendable.
	let count = 0;
	let bytes = 0;
	const kept = new Map();
	for (let i = messages.length - 1; i >= 0; i--) {
		const images = messages[i].images;
		if (!images?.length) continue;
		kept.set(
			i,
			images.map((url) => {
				const ok = vision && count < MAX_SEND_IMAGES && bytes + url.length <= IMAGE_BYTE_BUDGET;
				if (ok) {
					count++;
					bytes += url.length;
				}
				return ok;
			}),
		);
	}
	const out = [];
	messages.forEach((m, i) => {
		if (m.role === "assistant") {
			const content = [toolSummary(m.tools), m.content].filter(Boolean).join("\n\n");
			if (content) out.push({ role: "assistant", content });
			return;
		}
		const text = [fileText(m.files), m.content].filter(Boolean).join("\n\n");
		if (!m.images?.length) {
			out.push({ role: "user", content: text });
			return;
		}
		const flags = kept.get(i);
		out.push({
			role: "user",
			content: [
				...(text ? [{ type: "text", text }] : []),
				...m.images.map((url, k) =>
					flags[k]
						? { type: "image_url", image_url: { url } }
						: { type: "text", text: vision ? IMAGE_DROPPED : IMAGE_UNSEEN },
				),
			],
		});
	});
	return out;
}

function fileText(files) {
	if (!files?.length) return "";
	return files.map((f) => `[File: ${f.name}${f.truncated ? " (truncated)" : ""}]\n${f.text}`).join("\n\n");
}

function localDate(d = new Date()) {
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Earlier tool use is replayed as text so stored chats stay valid for any model.
function toolSummary(tools) {
	if (!tools?.length) return "";
	return tools
		.map((t) => {
			const r = t.result || {};
			if (t.name === "fetch_url") return `(Earlier tool use: read ${t.args?.url || "a page"}${r.error ? `, which failed: ${r.error}` : ""}.)`;
			if (t.name === "web_search") return `(Earlier tool use: searched the web for “${t.args?.query || ""}”${r.error ? `, which failed: ${r.error}` : ""}.)`;
			if (t.name !== "run_python") return "";
			const output = [r.stdout, r.stderr, r.error].filter(Boolean).join("\n").slice(0, 2000) || "(no output)";
			const figs = r.images?.length ? `\n(${r.images.length} figure(s) were shown to the user.)` : "";
			return `(Earlier tool use: ran Python.)\n\`\`\`python\n${t.args?.code ?? ""}\n\`\`\`\nOutput:\n${output}${figs}`;
		})
		.filter(Boolean)
		.join("\n\n");
}

async function send() {
	if (state.controller || state.busy || state.processing) return;
	state.busy = true;
	try {
		await sendNow();
	} catch (err) {
		console.error(err);
		toast(`Couldn't send: ${err.message || err}`);
	} finally {
		state.busy = false;
	}
}

async function sendNow() {
	if (!state.models.length) {
		if (!els.input.value.trim() && !state.pending.length && !state.docs.length) return;
		await loadModels().catch(() => {});
		if (!state.models.length || state.processing) return;
	}
	const text = els.input.value.trim();
	const images = state.pending.slice();
	const docs = state.docs.slice();
	if (!text && !images.length && !docs.length) return;
	const model = currentModel();
	if (images.length && !model.vision) {
		toast(`${model.name} can't read images. Pick a model marked Vision.`);
		return;
	}
	const params = await paramsFor(model);
	if (!params) return;

	const chat = state.chat;
	// An edited message takes the place of the original and of everything that came after it.
	const editing = state.editing;
	if (editing) {
		state.editing = null;
		const at = chat.messages.findIndex((m) => m.id === editing.id);
		if (at !== -1) chat.messages.length = at;
		renderConversation();
	}
	const userMsg = { id: uid(), role: "user", content: text, time: Date.now() };
	if (images.length) userMsg.images = images;
	if (docs.length) userMsg.files = docs;
	chat.messages.push(userMsg);
	if (chat.messages.length === 1 && !chat.renamed) chat.title = makeTitle(text || docs[0]?.name || "Image");

	// What the composer held before the edit began comes back; otherwise it empties.
	els.input.value = editing?.draft.text ?? "";
	state.pending = editing?.draft.pending ?? [];
	state.docs = editing?.draft.docs ?? [];
	autosize();
	saveDraft();
	renderAttachments();
	appendMessage(userMsg, false);
	updateEmpty();
	await respond(chat, params);
}

// Editing a sent message: the composer takes its text and attachments, and what it held is put aside.
function startEdit(msg) {
	if (state.controller || state.busy) {
		toast("Wait for the reply to finish");
		return;
	}
	if (state.processing) return;
	const draft = state.editing?.draft ?? { text: els.input.value, pending: state.pending, docs: state.docs };
	state.editing = { id: msg.id, draft };
	els.input.value = msg.content;
	state.pending = [...(msg.images || [])];
	state.docs = [...(msg.files || [])];
	renderAttachments();
	autosize();
	syncEditing();
	els.input.focus();
}

function cancelEdit() {
	if (!state.editing) return;
	const { draft } = state.editing;
	state.editing = null;
	els.input.value = draft.text;
	state.pending = draft.pending;
	state.docs = draft.docs;
	renderAttachments();
	autosize();
	syncEditing();
}

function syncEditing() {
	els.editing.hidden = !state.editing;
	for (const node of els.messages.querySelectorAll(".msg.user")) node.classList.toggle("editing", node.dataset.id === state.editing?.id);
}

// The stored draft is the text waiting to be sent; while a message is edited, that is the text put aside.
let draftTimer = 0;

function saveDraft() {
	clearTimeout(draftTimer);
	draftTimer = 0;
	if (state.editing) return;
	if (els.input.value.trim()) storage.set(KEY_DRAFT, els.input.value);
	else storage.del(KEY_DRAFT);
}

function queueDraft() {
	clearTimeout(draftTimer);
	draftTimer = setTimeout(saveDraft, 400);
}

// Voice mode: the user cut a finished reply off, so keep only the part that was spoken.
function cutReply(msg, keep) {
	msg.content = msg.content.slice(0, keep);
	msg.stopped = true;
	const chat = state.chat;
	if (!chat.messages.includes(msg)) return;
	renderConversation();
	persist(chat);
}

// A turn spoken in voice mode: same path as a typed message, with the voice request fields and hooks.
async function voiceTurn(text, voiceInfo, hooks) {
	if (state.controller || state.busy) return null;
	state.busy = true;
	try {
		if (!state.models.length) await loadModels().catch(() => {});
		const model = currentModel();
		if (!model) return null;
		const params = await paramsFor(model);
		if (!params) return null;
		const chat = state.chat;
		const userMsg = { id: uid(), role: "user", content: text, time: Date.now() };
		chat.messages.push(userMsg);
		if (chat.messages.length === 1 && !chat.renamed) chat.title = makeTitle(text);
		appendMessage(userMsg, false);
		updateEmpty();
		return await respond(chat, params, { ...hooks, voice: voiceInfo });
	} finally {
		state.busy = false;
	}
}

// The model's settings plus the banned words from Settings (as logit_bias). Null, with a message, when it can't be built.
async function paramsFor(model) {
	let params;
	try {
		params = settings.params(model);
	} catch (err) {
		toast(`${model.name} settings: ${err.message}`);
		return null;
	}
	try {
		const banned = await words.biasFor(model);
		if (Object.keys(banned).length) params = { ...params, logit_bias: { ...params.logit_bias, ...banned } };
	} catch {
		toast("Couldn't load the banned words list. Check your connection and try again.");
		return null;
	}
	return params;
}

async function regenerate() {
	if (state.controller || state.busy) return;
	state.busy = true;
	try {
		await regenerateNow();
	} catch (err) {
		console.error(err);
		toast(`Couldn't regenerate: ${err.message || err}`);
	} finally {
		state.busy = false;
	}
}

async function regenerateNow() {
	const chat = state.chat;
	const lastUser = chat.messages.at(-1)?.role === "assistant" ? chat.messages.at(-2) : chat.messages.at(-1);
	if (lastUser?.role !== "user") return;
	if (!state.models.length) await loadModels().catch(() => {});
	if (state.chat !== chat) return;
	const model = currentModel();
	if (!model) return;
	const params = await paramsFor(model);
	if (!params) return;
	const prev = chat.messages.at(-1)?.role === "assistant" ? chat.messages.pop() : null;
	renderConversation();
	const msg = await respond(chat, params);
	if (prev && !msg.content && (msg.error || msg.stopped) && chat.messages.at(-1) === msg) {
		chat.messages[chat.messages.length - 1] = prev;
		await persist(chat);
		if (state.chat === chat) renderConversation();
		if (msg.error) toast(msg.error);
	}
}

// hooks (voice mode): voice = { lang } for the request, onContent(delta, msg) per text chunk, onEnd(msg) before the final render.
async function respond(chat, params, hooks = {}) {
	const model = currentModel();
	const history = toApiMessages(chat.messages, model.vision);
	const msg = { id: uid(), role: "assistant", content: "", reasoning: "", model: model.id, time: Date.now(), pending: true };
	chat.messages.push(msg);
	chat.updated = Date.now();
	persist(chat).then(renderChatList);
	const body = JSON.stringify({
		model: model.id,
		messages: history,
		params,
		instructions: general.instructions(),
		developer: general.developer() || undefined,
		tools: chat.tools?.length ? chat.tools : undefined,
		chatId: chat.id,
		voice: hooks.voice,
		// The device's date, for the note the Worker adds when tools are on.
		today: localDate(),
		// The reply runs on the server under this id, so it can be picked back up after a lost connection.
		replyId: msg.id,
	});
	state.replying = runReply(chat, msg, appendMessage(msg, true), { body, hooks });
	return state.replying;
}

// A reply the app lost (closed or killed while it streamed, or the connection gave out) and the server may still
// have: shown again from its first event. Replies are kept on the server for an hour after they end.
const RESUMABLE_MS = 60 * 60 * 1000;

function canResume(chat) {
	const msg = chat.messages.at(-1);
	return Boolean(msg?.role === "assistant" && (msg.pending || msg.resumable) && !msg.lost && Date.now() - msg.time < RESUMABLE_MS);
}

async function resumeReply(chat) {
	// A reply that was just stopped (opening this chat stops the one in progress) finishes its cleanup first.
	await state.replying?.catch(() => {});
	if (state.controller || state.busy || state.chat !== chat || !canResume(chat)) return;
	const msg = chat.messages.at(-1);
	const saved = structuredClone(msg);
	for (const key of ["error", "stopped", "truncated", "toolCall", "thinkMs", "resumable"]) delete msg[key];
	Object.assign(msg, { content: "", reasoning: "", tools: [], toolsVersion: (msg.toolsVersion || 0) + 1, pending: true });
	els.messages.lastElementChild?.remove();
	state.replying = runReply(chat, msg, appendMessage(msg, true), { replay: true, saved });
}

class ReplyError extends Error {}

const IDLE_MS = 45000;
const MAX_RETRIES = 8;

// Streams a reply into msg: a new one (body: the request) or, with replay, one already on the server. A dropped
// connection reconnects and asks for the events after the ones it has; Stop cancels the reply on the server.
async function runReply(chat, msg, view, { body = null, hooks = {}, replay = false, saved = null }) {
	els.announce.textContent = "";
	updateRegen();
	state.stick = true;
	scrollToBottom();

	const controller = new AbortController();
	state.controller = controller;
	state.replyId = msg.id;
	setStreaming(true);

	let thinkStart = null;
	// Neurons this reply cost, from the usage total each model request reports in its last event.
	let neurons = 0;
	let started = Date.now();
	let frame = 0;
	let timer = 0;
	let lastRender = 0;
	let renderCost = 0;
	let lastSave = performance.now();
	// Long replies make each full re-render expensive; space renders out in proportion to their cost.
	const schedule = () => {
		if (frame || timer) return;
		const run = () => {
			timer = 0;
			frame = requestAnimationFrame(() => {
				frame = 0;
				const t0 = performance.now();
				renderAssistant(view, msg, true);
				if (state.stick) followBottom();
				else updateScrollUi();
				lastRender = performance.now();
				renderCost = lastRender - t0;
				if (lastRender - lastSave > 3000) {
					lastSave = lastRender;
					persist(chat);
				}
			});
		};
		const wait = lastRender + renderCost * 3 - performance.now();
		if (wait > 0) timer = setTimeout(run, wait);
		else run();
	};

	let finished = false;
	let ended = false;
	const onEvent = (evt) => {
		if (evt.thread) {
			if (evt.thread.type === "end") ended = true;
			else handleToolEvent(msg, evt.thread);
			schedule();
			return;
		}
		// Each model request ends with an event that has the request's usage and no choices.
		if (!evt.choices && typeof evt.usage?.neurons === "number") neurons += evt.usage.neurons;
		if (evt.error || evt.errors?.length) {
			const e = evt.error ?? evt.errors[0];
			throw new ReplyError(typeof e === "string" ? e : e.message || "Model error");
		}
		const choice = evt.choices?.find((c) => (c.index ?? 0) === 0);
		const delta = choice?.delta || {};
		if (delta.tool_calls || choice?.finish_reason === "tool_calls") msg.toolCall = true;
		const reasoning = delta.reasoning_content ?? delta.reasoning;
		if (reasoning) {
			// A replay arrives all at once, so it says nothing about how long the model thought.
			if (!replay) thinkStart ??= performance.now();
			msg.reasoning += reasoning;
		}
		const content = delta.content ?? (typeof evt.response === "string" ? evt.response : "");
		if (content) {
			if (thinkStart !== null && !msg.thinkMs) msg.thinkMs = Math.round(performance.now() - thinkStart);
			msg.content += content;
			hooks.onContent?.(content, msg);
		}
		if (choice?.finish_reason) finished = true;
		if (choice?.finish_reason === "length") msg.truncated = true;
		schedule();
	};

	try {
		// Events received so far, counted the way the server numbers them (every data line).
		const cursor = { n: 0 };
		let failures = 0;
		for (;;) {
			const conn = new AbortController();
			const stop = () => conn.abort();
			// Back from the background, a suspended connection can look open and never deliver: start a fresh one.
			const wake = () => document.visibilityState === "visible" && conn.abort();
			controller.signal.addEventListener("abort", stop);
			document.addEventListener("visibilitychange", wake);
			const before = cursor.n;
			try {
				// The start is safe to repeat: the server keeps the first one and streams that reply from its start.
				const res =
					body && cursor.n === 0
						? await api("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body, signal: conn.signal })
						: await api(`/api/chat/follow?id=${msg.id}&after=${cursor.n}`, { signal: conn.signal });
				if (res.status === 404 && !body) throw new ReplyError("gone");
				if (!res.ok) throw new ReplyError(await errorText(res));
				started = Number(res.headers.get("x-thread-started")) || started;
				const sawDone = await readSSE(res.body, onEvent, { cursor, idleMs: IDLE_MS });
				if (sawDone || ended) {
					if (!sawDone && !finished && !msg.stopped) msg.error = "The reply ended early and may be incomplete. Regenerate to try again.";
					break;
				}
				throw new TypeError("The connection closed before the reply ended.");
			} catch (err) {
				if (controller.signal.aborted || err instanceof AuthError || err instanceof ReplyError) throw err;
				failures = cursor.n > before ? 0 : failures + 1;
				if (failures > MAX_RETRIES) {
					msg.resumable = true;
					throw new ReplyError("Lost the connection to the server. Open this chat again to pick the reply back up.");
				}
				await reconnectDelay(failures, controller.signal);
				if (controller.signal.aborted) throw new DOMException("Stopped", "AbortError");
			} finally {
				controller.signal.removeEventListener("abort", stop);
				document.removeEventListener("visibilitychange", wake);
			}
		}
	} catch (err) {
		if (controller.signal.aborted) msg.stopped = true;
		else if (err instanceof AuthError) msg.error = "Locked. Unlock and regenerate.";
		else if (err instanceof ReplyError && err.message === "gone") {
			// Nothing left on the server: the reply stays as far as this device had saved it, marked Interrupted.
			for (const key of Object.keys(msg)) delete msg[key];
			Object.assign(msg, saved, { lost: true, toolsVersion: (saved?.toolsVersion || 0) + 1 });
		} else msg.error = err.message || String(err);
	} finally {
		if (frame) cancelAnimationFrame(frame);
		clearTimeout(timer);
		delete msg.pending;
		// A call the model was still writing never ran, so it is dropped rather than kept as a stopped run.
		if (msg.tools?.some((t) => t.running && t.preparing)) {
			msg.tools = msg.tools.filter((t) => !(t.running && t.preparing));
			msg.toolsVersion = (msg.toolsVersion || 0) + 1;
		}
		for (const t of msg.tools || []) {
			if (t.running) {
				t.running = false;
				t.result = { error: "Stopped before the tool finished." };
				msg.toolsVersion = (msg.toolsVersion || 0) + 1;
			}
		}
		if (thinkStart !== null && !msg.thinkMs) msg.thinkMs = Math.round(performance.now() - thinkStart);
		usage.record(neurons, started);
		hooks.onEnd?.(msg);
		if (state.controller === controller) {
			state.controller = null;
			state.replyId = null;
			setStreaming(false);
		}
		chat.updated = Date.now();
		renderAssistant(view, msg, false);
		if (state.stick) followBottom();
		else updateScrollUi();
		if (state.chat === chat) els.announce.textContent = msg.error || view.answer.textContent + (msg.stopped ? " Stopped." : "");
		await persist(chat);
		renderChatList();
	}
	return msg;
}

// Waits before reconnecting: until the app is in view again, then 1 s, 2 s, 4 s… up to 15 s. Ends early on Stop.
function reconnectDelay(failures, signal) {
	return new Promise((resolve) => {
		let t = 0;
		const done = () => {
			clearTimeout(t);
			document.removeEventListener("visibilitychange", onVisible);
			signal.removeEventListener("abort", done);
			resolve();
		};
		const wait = () => (t = setTimeout(done, Math.min(15000, 1000 * 2 ** Math.max(0, failures - 1))));
		const onVisible = () => {
			if (document.visibilityState !== "visible") return;
			document.removeEventListener("visibilitychange", onVisible);
			wait();
		};
		signal.addEventListener("abort", done);
		if (document.visibilityState === "visible") wait();
		else document.addEventListener("visibilitychange", onVisible);
	});
}

// Reads SSE data events. cursor.n counts every data line, the way the server numbers events. With idleMs, a
// connection that delivers nothing (not even the server's pings) for that long is treated as dropped.
async function readSSE(body, onEvent, { cursor = { n: 0 }, idleMs = 0 } = {}) {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	let idle = 0;
	let stalled = false;
	const arm = () => {
		if (!idleMs) return;
		clearTimeout(idle);
		idle = setTimeout(() => {
			stalled = true;
			reader.cancel().catch(() => {});
		}, idleMs);
	};
	try {
		arm();
		for (;;) {
			const { value, done } = await reader.read();
			if (stalled) throw new TypeError("The connection stopped delivering.");
			arm();
			buffer += done ? decoder.decode() + "\n" : decoder.decode(value, { stream: true });
			let nl;
			while ((nl = buffer.indexOf("\n")) !== -1) {
				const line = buffer.slice(0, nl).replace(/\r$/, "");
				buffer = buffer.slice(nl + 1);
				if (!line.startsWith("data:")) continue;
				cursor.n++;
				const data = line.slice(5).trim();
				if (data === "[DONE]") return true;
				let evt;
				try {
					evt = JSON.parse(data);
				} catch {
					continue;
				}
				onEvent(evt);
			}
			if (done) return false;
		}
	} catch (err) {
		reader.cancel().catch(() => {});
		throw err;
	} finally {
		clearTimeout(idle);
	}
}

// Stops the reply in progress, on the server too.
function abortStream() {
	const id = state.replyId;
	state.replyId = null;
	state.controller?.abort();
	if (id && state.token) api(`/api/chat/cancel?id=${id}`, { method: "POST" }).catch(() => {});
}

function setStreaming(on) {
	els.sendBtn.classList.toggle("stop", on);
	els.sendBtn.querySelector("use").setAttribute("href", on ? "#i-stop" : "#i-up");
	els.sendBtn.setAttribute("aria-label", on ? "Stop" : "Send");
	updateSend();
}

function updateSend() {
	els.sendBtn.disabled =
		!state.controller && (state.processing > 0 || (!els.input.value.trim() && !state.pending.length && !state.docs.length));
}

function autosize() {
	const t = els.input;
	t.style.height = "auto";
	t.style.height = `${Math.min(t.scrollHeight, Math.round(window.innerHeight * 0.4))}px`;
	updateSend();
}

/* ---------- Images ---------- */

async function addFiles(files) {
	const model = currentModel();
	const docs = files.filter((f) => !f.type.startsWith("image/"));
	if (docs.length) addDocs(docs);
	const images = files.filter((f) => f.type.startsWith("image/"));
	if (!images.length) return;
	if (model && !model.vision) {
		toast(`${model.name} can't read images. Pick a model marked Vision.`);
		return;
	}
	const room = MAX_ATTACH - state.pending.length - state.processing;
	if (images.length > room) toast(`Up to ${MAX_ATTACH} images per message`);
	const accepted = images.slice(0, Math.max(0, room));
	state.processing += accepted.length;
	updateSend();
	for (const file of accepted) {
		try {
			state.pending.push(await downscale(file));
		} catch {
			toast("Couldn't read that image");
		} finally {
			state.processing--;
		}
	}
	renderAttachments();
}

async function addDocs(files) {
	const room = MAX_DOCS - state.docs.length;
	if (files.length > room) toast(`Up to ${MAX_DOCS} files per message`);
	const accepted = files.slice(0, Math.max(0, room));
	state.processing += accepted.length;
	renderAttachments();
	for (const file of accepted) {
		try {
			const res = await api("/api/convert", {
				method: "POST",
				headers: { "x-filename": encodeURIComponent(file.name) },
				body: file,
			});
			if (!res.ok) throw new Error(await errorText(res));
			const doc = await res.json();
			state.docs.push(doc);
			if (doc.truncated) toast(`${doc.name} was long; only the first part is included.`);
		} catch (err) {
			if (!(err instanceof AuthError)) toast(err.message || `Couldn't read ${file.name}`);
		} finally {
			state.processing--;
			renderAttachments();
		}
	}
}

async function downscale(file) {
	const url = URL.createObjectURL(file);
	try {
		const img = await new Promise((resolve, reject) => {
			const i = new Image();
			i.onload = () => resolve(i);
			i.onerror = reject;
			i.src = url;
		});
		const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
		const w = Math.max(1, Math.round(img.naturalWidth * scale));
		const h = Math.max(1, Math.round(img.naturalHeight * scale));
		const canvas = document.createElement("canvas");
		canvas.width = w;
		canvas.height = h;
		const ctx = canvas.getContext("2d");
		ctx.fillStyle = "#ffffff";
		ctx.fillRect(0, 0, w, h);
		ctx.drawImage(img, 0, 0, w, h);
		return canvas.toDataURL("image/jpeg", 0.85);
	} finally {
		URL.revokeObjectURL(url);
	}
}

function renderAttachments() {
	const docChips = state.docs.map((doc, index) => {
		const chip = el("div", "file-chip removable");
		chip.append(icon("i-file"), el("span", "", doc.name));
		const remove = el("button");
		remove.type = "button";
		remove.setAttribute("aria-label", `Remove ${doc.name}`);
		remove.append(icon("i-x"));
		remove.addEventListener("click", () => {
			state.docs.splice(index, 1);
			renderAttachments();
		});
		chip.append(remove);
		return chip;
	});
	if (state.processing) docChips.push(el("div", "file-chip pending", "Reading…"));
	els.attachments.replaceChildren(
		...docChips,
		...state.pending.map((src, index) => {
			const wrap = el("div", "thumb");
			const img = el("img");
			img.src = src;
			img.alt = "Attachment";
			img.addEventListener("click", () => viewer.open(src, "Attachment"));
			const remove = el("button");
			remove.type = "button";
			remove.setAttribute("aria-label", "Remove image");
			remove.append(icon("i-x"));
			remove.addEventListener("click", () => {
				state.pending.splice(index, 1);
				renderAttachments();
			});
			wrap.append(img, remove);
			return wrap;
		}),
	);
	updateComposerCaps();
	updateSend();
}

function updateComposerCaps() {
	const model = currentModel();
	const vision = Boolean(model?.vision);
	const blocked = state.pending.length > 0 && model && !vision;
	els.notice.hidden = !blocked;
	if (blocked) els.notice.textContent = `${model.name} can't read images. Remove them or switch models.`;
}

/* ---------- Overlays ---------- */

let scrimTimer = 0;

function showScrim() {
	clearTimeout(scrimTimer);
	els.scrim.hidden = false;
	requestAnimationFrame(() => els.scrim.classList.add("show"));
}

function syncModal() {
	const overlay = [els.drawer, els.sheet, els.chatSheet, els.settings, els.prefs, els.voice].some((o) => o.classList.contains("open"));
	els.app.inert = overlay || !els.lock.hidden || !els.viewer.hidden;
}

// keepSearch: a chat was opened from search results, which stay for the next look at the list.
function closeOverlays({ keepSearch = false } = {}) {
	if (!keepSearch) els.chatSearch.value = "";
	closeSettings();
	closePrefs();
	closeChatSheet();
	voice.close();
	els.drawer.classList.remove("open");
	els.sheet.classList.remove("open");
	els.drawer.inert = true;
	els.sheet.inert = true;
	syncModal();
	els.scrim.classList.remove("show");
	clearTimeout(scrimTimer);
	scrimTimer = setTimeout(() => (els.scrim.hidden = true), 260);
}

function openDrawer() {
	chatsChanged();
	els.input.blur();
	els.drawer.inert = false;
	els.drawer.classList.add("open");
	syncModal();
	showScrim();
}

function openSheet() {
	if (!state.models.length) {
		loadModels()
			.then(openSheet)
			.catch(() => {});
		return;
	}
	renderModelList();
	els.input.blur();
	els.sheet.inert = false;
	els.sheet.classList.add("open");
	syncModal();
	showScrim();
}

function renderModelList() {
	els.modelList.replaceChildren(
		...state.models.map((m) => {
			const row = el("button", `model-row${m.id === state.model ? " selected" : ""}`);
			row.type = "button";
			row.dataset.id = m.id;
			const info = el("div", "info");
			const name = el("div", "name", m.name);
			if (m.vision) name.append(el("span", "badge", "Vision"));
			if (settings.hasCustom(m.id)) name.append(el("span", "badge muted", "Custom"));
			const ctx = m.context >= 1000000 ? `${Math.round(m.context / 1048576)}M` : `${Math.round(m.context / 1000)}K`;
			const sub = el("div", "sub", `${m.vendor} · ${ctx} context · $${m.price[0]} / $${m.price[1]}`);
			info.append(name, sub);
			const tick = icon("i-check");
			tick.classList.add("tick");
			row.append(info, tick);
			return row;
		}),
	);
}

function openSettings() {
	const model = currentModel();
	if (!model) return;
	closeOverlays();
	els.settingsTitle.textContent = model.name;
	settings.render(els.settingsBody, model);
	els.settingsBody.scrollTop = 0;
	els.settings.inert = false;
	els.settings.classList.add("open");
	syncModal();
	els.settingsBack.focus();
}

function closeSettings() {
	if (!els.settings.classList.contains("open")) return;
	document.activeElement?.blur();
	els.settings.classList.remove("open");
	els.settings.inert = true;
	syncModal();
}

function openPrefs() {
	closeOverlays();
	general.render(els.prefsBody);
	els.prefsBody.scrollTop = 0;
	els.prefs.inert = false;
	els.prefs.classList.add("open");
	syncModal();
	els.prefsBack.focus();
}

function closePrefs() {
	if (!els.prefs.classList.contains("open")) return;
	document.activeElement?.blur();
	els.prefs.classList.remove("open");
	els.prefs.inert = true;
	syncModal();
}

function selectModel(id) {
	state.model = id;
	storage.set(KEY_MODEL, id);
	updateModelUI();
	closeOverlays();
}

function updateModelUI() {
	const model = currentModel();
	els.modelName.textContent = model ? model.name : "Model";
	updateComposerCaps();
}

/* ---------- Utilities ---------- */

let toastTimer = 0;

function toast(text) {
	els.toast.textContent = text;
	els.toast.hidden = false;
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => (els.toast.hidden = true), 2400);
}

async function copyText(text, button) {
	try {
		await navigator.clipboard.writeText(text);
	} catch {
		const ta = el("textarea");
		ta.value = text;
		ta.setAttribute("readonly", "");
		ta.className = "sprite";
		document.body.append(ta);
		ta.select();
		document.execCommand("copy");
		ta.remove();
	}
	if (button?.classList.contains("copy-code")) {
		button.textContent = "Copied";
		setTimeout(() => (button.textContent = "Copy"), 1500);
	} else if (button) {
		const use = button.querySelector("use");
		use.setAttribute("href", "#i-check");
		setTimeout(() => use.setAttribute("href", "#i-copy"), 1500);
	} else {
		toast("Copied");
	}
}

function fitViewport() {
	const vv = window.visualViewport;
	if (!vv) return;
	const root = document.documentElement;
	const apply = () => {
		root.style.setProperty("--vv-h", `${vv.height}px`);
		root.style.setProperty("--vv-top", `${vv.offsetTop}px`);
		document.body.classList.toggle("keyboard", window.innerHeight - vv.height > 120);
		if (state.stick) scrollToBottom();
	};
	vv.addEventListener("resize", apply);
	vv.addEventListener("scroll", apply);
	apply();
}

function bindEvents() {
	els.form.addEventListener("submit", (e) => {
		e.preventDefault();
		if (state.controller) abortStream();
		else send();
	});
	els.input.addEventListener("input", () => {
		autosize();
		queueDraft();
	});
	// Leaving the app can be the last thing it sees before iPhone closes it.
	document.addEventListener("visibilitychange", () => document.hidden && saveDraft());
	window.addEventListener("pagehide", saveDraft);
	els.editCancel.addEventListener("click", cancelEdit);
	els.input.addEventListener("keydown", (e) => {
		if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !COARSE) {
			e.preventDefault();
			if (state.controller) return;
			els.form.requestSubmit();
		}
	});
	els.input.addEventListener("paste", (e) => {
		const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
		if (files.length) {
			e.preventDefault();
			addFiles(files);
		}
	});

	els.attachBtn.addEventListener("click", () => els.file.click());
	els.voiceBtn.addEventListener("click", () => {
		if (state.controller || state.busy) {
			toast("Wait for the reply to finish");
			return;
		}
		if (!state.models.length) {
			toast("Models haven't loaded yet");
			loadModels().catch(() => {});
			return;
		}
		cancelEdit();
		voice.open();
	});
	els.toolChips.addEventListener("click", (e) => {
		const chip = e.target.closest(".chip");
		if (chip) toggleTool(chip.dataset.tool);
	});
	els.file.addEventListener("change", () => {
		const files = [...els.file.files];
		els.file.value = "";
		addFiles(files);
	});

	els.scroller.addEventListener(
		"scroll",
		() => {
			const s = els.scroller;
			const distance = updateScrollUi();
			// Scrolling that the glide did itself says nothing about whether the reader moved away.
			if (!follow.sent.some((v) => Math.abs(v - s.scrollTop) <= 1.5)) {
				follow.yielded = performance.now();
				state.stick = distance < 80;
			}
		},
		{ passive: true },
	);
	els.scroller.addEventListener("touchstart", () => (follow.held = true), { passive: true });
	for (const type of ["touchend", "touchcancel"]) {
		els.scroller.addEventListener(type, () => {
			follow.held = false;
			follow.yielded = performance.now();
		}, { passive: true });
	}
	els.scroller.addEventListener("wheel", () => (follow.yielded = performance.now()), { passive: true });
	els.toBottom.addEventListener("click", () => {
		state.stick = true;
		follow.yielded = 0;
		followBottom();
	});

	els.messages.addEventListener("click", (e) => {
		const pic = e.target.closest(".user-images img, .tool-images img");
		if (pic) {
			viewer.open(pic.src, pic.alt);
			return;
		}
		const btn = e.target.closest(".copy-code");
		if (btn) copyText(btn.closest(".code").querySelector("code").textContent, btn);
	});

	els.menuBtn.addEventListener("click", openDrawer);
	els.newBtn.addEventListener("click", () => {
		newChat();
		renderChatList();
	});
	els.drawerNew.addEventListener("click", () => {
		newChat();
		closeOverlays();
	});
	// With the chat options open over the chat list, a tap outside closes the options only.
	els.scrim.addEventListener("click", () => (els.chatSheet.classList.contains("open") ? closeChatSheet() : closeOverlays()));
	els.modelBtn.addEventListener("click", openSheet);
	els.settingsBtn.addEventListener("click", openSettings);
	els.settingsBack.addEventListener("click", () => {
		closeSettings();
		openSheet();
	});
	els.settingsReset.addEventListener("click", () => {
		const model = currentModel();
		if (!model || !confirm(`Reset all ${model.name} settings to their defaults?`)) return;
		settings.reset(model.id);
		settings.render(els.settingsBody, model);
	});
	els.modelList.addEventListener("click", (e) => {
		const row = e.target.closest(".model-row");
		if (row) selectModel(row.dataset.id);
	});
	els.chatList.addEventListener("click", (e) => {
		const row = e.target.closest(".chat-item");
		if (!row) return;
		if (e.target.closest(".more")) openChatSheet(row.dataset.id, row.dataset.title);
		else openChat(row.dataset.id);
	});
	els.chatSearch.addEventListener("input", () => {
		clearTimeout(search.timer);
		search.timer = setTimeout(renderChatList, 120);
	});
	els.chatRename.addEventListener("click", renameChat);
	els.chatShare.addEventListener("click", shareChat);
	els.chatDelete.addEventListener("click", deleteChat);
	els.prefsBtn.addEventListener("click", openPrefs);
	els.prefsBack.addEventListener("click", () => {
		closePrefs();
		openDrawer();
	});
	els.lockForm.addEventListener("submit", unlock);
	els.passToggle.addEventListener("click", () => {
		const show = els.passInput.type === "password";
		els.passInput.type = show ? "text" : "password";
		els.passToggle.setAttribute("aria-label", show ? "Hide passcode" : "Show passcode");
	});
	document.addEventListener("keydown", (e) => {
		if (e.key !== "Escape" || voice.isOpen) return;
		if (viewer.isOpen) return viewer.close();
		if (els.chatSheet.classList.contains("open")) closeChatSheet();
		else closeOverlays();
	});
}

init();
